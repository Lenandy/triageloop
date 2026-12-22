/**
 * SSE 封装（原生 EventSource）。
 *
 * 关键约束：EventSource 在服务端关闭连接后会自动重连，而
 * `GET /tickets/:id/stream` 每次连接都会启动一次新的运行。
 * 因此收到 result / run_error / done 或出现连接错误时必须立即 close()。
 */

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

function parseJson<T>(raw: string): T | undefined {
  try {
    return JSON.parse(raw) as T;
  } catch {
    return undefined;
  }
}

function messageData(event: Event): string {
  return (event as MessageEvent<string>).data;
}

/** 订阅工单运行流；返回的函数用于主动关闭连接。 */
export function subscribeTicketRun(
  ticketId: string,
  handlers: TicketRunStreamHandlers,
): () => void {
  const source = new EventSource(
    `/tickets/${encodeURIComponent(ticketId)}/stream`,
  );
  let closed = false;

  const close = (): void => {
    if (closed) {
      return;
    }
    closed = true;
    source.close();
  };

  source.addEventListener('run_started', (event) => {
    const payload = parseJson<RunStartedPayload>(messageData(event));
    if (payload) {
      handlers.onRunStarted?.(payload);
    }
  });

  source.addEventListener('trace', (event) => {
    const notification = parseJson<TraceNotification>(messageData(event));
    if (notification) {
      handlers.onTrace?.(notification);
    }
  });

  source.addEventListener('result', (event) => {
    const result = parseJson<AgentRunResult>(messageData(event));
    close();
    if (result) {
      handlers.onResult?.(result);
    } else {
      handlers.onStreamError?.('运行结束，但无法解析最终结果');
    }
  });

  source.addEventListener('run_error', (event) => {
    const error = parseJson<RunErrorPayload>(messageData(event));
    close();
    if (error) {
      handlers.onRunError?.(error);
    } else {
      handlers.onStreamError?.('运行失败，且无法解析错误信息');
    }
  });

  source.onerror = () => {
    if (closed) {
      return;
    }
    // 必须关闭：否则浏览器会自动重连并再次触发运行。
    close();
    handlers.onStreamError?.(
      '运行流连接中断（工单不存在、后端未启动或连接被关闭）',
    );
  };

  return close;
}
