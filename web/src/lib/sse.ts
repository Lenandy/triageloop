/**
 * 核心运行 SSE 封装（fetch + ReadableStream，支持 Authorization Bearer 请求头）。
 *
 * 关键约束：绝不自动重连，而 `GET /tickets/:id/stream` 每次连接都会启动一次新的运行。
 * 因此收到 result / run_error 或出现连接错误/断线时必须立即中止请求；
 * 用户主动调用返回的 close 函数时不触发 onStreamError。
 */

import { readErrorMessage } from './api';
import { coreAuthHeaders, notifyUnauthorized } from './auth';
import type {
  AgentRunResult,
  RunErrorPayload,
  RunStartedPayload,
  TraceNotification,
} from './types';

export interface TicketRunStreamHandlers {
  onRunStarted?: (payload: RunStartedPayload) => void;
  onTrace?: (notification: TraceNotification) => void;
  onResult?: (result: AgentRunResult) => void;
  onRunError?: (error: RunErrorPayload) => void;
  onStreamError?: (message: string) => void;
}

const DISCONNECT_MESSAGE =
  '运行流连接中断（工单不存在、后端未启动或连接被关闭）';

function parseJson<T>(raw: string): T | undefined {
  try {
    return JSON.parse(raw) as T;
  } catch {
    return undefined;
  }
}

/** 订阅工单运行流；返回的函数用于主动关闭连接。 */
export function subscribeTicketRun(
  ticketId: string,
  handlers: TicketRunStreamHandlers,
): () => void {
  const controller = new AbortController();
  let closed = false;
  let terminalReceived = false;

  const close = (): void => {
    if (closed) {
      return;
    }
    closed = true;
    controller.abort();
  };

  const processBlock = (block: string): void => {
    if (closed || terminalReceived) {
      return;
    }
    let eventName = 'message';
    const dataLines: string[] = [];
    for (const line of block.split('\n')) {
      if (!line || line.startsWith(':')) {
        continue;
      }
      const separator = line.indexOf(':');
      const field = separator >= 0 ? line.slice(0, separator) : line;
      let value = separator >= 0 ? line.slice(separator + 1) : '';
      if (value.startsWith(' ')) {
        value = value.slice(1);
      }
      if (field === 'event') {
        eventName = value;
      } else if (field === 'data') {
        dataLines.push(value);
      }
    }
    if (dataLines.length === 0) {
      return;
    }

    const rawData = dataLines.join('\n');
    switch (eventName) {
      case 'run_started': {
        const payload = parseJson<RunStartedPayload>(rawData);
        if (payload) {
          handlers.onRunStarted?.(payload);
        }
        return;
      }
      case 'trace': {
        const notification = parseJson<TraceNotification>(rawData);
        if (notification) {
          handlers.onTrace?.(notification);
        }
        return;
      }
      case 'result': {
        terminalReceived = true;
        const result = parseJson<AgentRunResult>(rawData);
        close();
        if (result) {
          handlers.onResult?.(result);
        } else {
          handlers.onStreamError?.('运行结束，但无法解析最终结果');
        }
        return;
      }
      case 'run_error': {
        terminalReceived = true;
        const error = parseJson<RunErrorPayload>(rawData);
        close();
        if (error) {
          handlers.onRunError?.(error);
        } else {
          handlers.onStreamError?.('运行失败，且无法解析错误信息');
        }
        return;
      }
      default:
        return;
    }
  };

  const consume = async (): Promise<void> => {
    let reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
    try {
      const response = await fetch(
        `/tickets/${encodeURIComponent(ticketId)}/stream`,
        {
          method: 'GET',
          headers: {
            Accept: 'text/event-stream',
            ...coreAuthHeaders(),
          },
          signal: controller.signal,
        },
      );

      if (!response.ok) {
        const message = await readErrorMessage(response);
        if (response.status === 401) {
          notifyUnauthorized();
        }
        if (closed || terminalReceived) {
          return;
        }
        close();
        handlers.onStreamError?.(message);
        return;
      }
      if (!response.body) {
        close();
        handlers.onStreamError?.('当前环境不支持流式响应读取');
        return;
      }

      reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      for (;;) {
        const { done, value } = await reader.read();
        if (closed || terminalReceived) {
          return;
        }
        if (done) {
          break;
        }
        buffer += decoder.decode(value, { stream: true });
        buffer = buffer.replace(/\r\n/g, '\n');
        let boundary = buffer.indexOf('\n\n');
        while (boundary >= 0 && !closed && !terminalReceived) {
          const block = buffer.slice(0, boundary);
          buffer = buffer.slice(boundary + 2);
          processBlock(block);
          boundary = buffer.indexOf('\n\n');
        }
      }

      if (closed || terminalReceived) {
        return;
      }
      buffer += decoder.decode();
      buffer = buffer.replace(/\r\n/g, '\n');
      if (buffer.trim()) {
        processBlock(buffer);
      }
      if (closed || terminalReceived) {
        return;
      }

      // 服务端在 result / run_error 前关闭连接：按断线处理且不自动重连。
      close();
      handlers.onStreamError?.(DISCONNECT_MESSAGE);
    } catch {
      if (closed || terminalReceived || controller.signal.aborted) {
        return;
      }
      close();
      handlers.onStreamError?.(DISCONNECT_MESSAGE);
    } finally {
      if (reader) {
        try {
          reader.releaseLock();
        } catch {
          // 流已释放时忽略
        }
      }
    }
  };

  void consume();
  return close;
}
