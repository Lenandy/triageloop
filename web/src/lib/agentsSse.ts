import { agentsAuthHeaders } from './auth';

export class AgentsOfflineError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AgentsOfflineError';
  }
}

export interface AgentSessionEvent {
  sessionId: string;
}

export interface AgentTokenEvent {
  delta: string;
}

export interface AgentToolEvent {
  phase: 'called' | 'output';
  name: string;
  callId?: string;
}

export interface AgentHandoffEvent {
  phase: 'handoff_requested' | 'handoff_occurred';
}

export interface AgentApprovalRequiredEvent {
  approvalId: string;
  sessionId: string;
  turnId: string;
  toolName: string;
  arguments: string;
}

export interface AgentApprovalResolvedEvent {
  approvalId: string;
  approved: boolean;
}

export interface AgentDoneEvent {
  sessionId: string;
  turnId: string;
  finalOutput: unknown;
  approvals: unknown[];
}

export interface AgentErrorEvent {
  code: string;
  message: string;
}

export interface SupervisorStreamHandlers {
  onSession?: (payload: AgentSessionEvent) => void;
  onAgent?: (payload: { agent: string }) => void;
  onToken?: (payload: AgentTokenEvent) => void;
  onTool?: (payload: AgentToolEvent) => void;
  onHandoff?: (payload: AgentHandoffEvent) => void;
  onApprovalRequired?: (payload: AgentApprovalRequiredEvent) => void;
  onApprovalResolved?: (payload: AgentApprovalResolvedEvent) => void;
  onDone?: (payload: AgentDoneEvent) => void;
  onError?: (payload: AgentErrorEvent) => void;
}

export interface SupervisorStreamOptions {
  message: string;
  sessionId?: string;
  signal?: AbortSignal;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readString(
  record: Record<string, unknown>,
  key: string,
): string | undefined {
  const value = record[key];
  return typeof value === 'string' ? value : undefined;
}

function readOptionalString(
  record: Record<string, unknown>,
  key: string,
): string | undefined {
  return readString(record, key);
}

async function readErrorMessage(response: Response): Promise<string> {
  const fallback = `请求失败（HTTP ${response.status}）`;
  let text = '';
  try {
    text = await response.text();
  } catch {
    return fallback;
  }
  if (!text.trim()) {
    return fallback;
  }
  try {
    const parsed: unknown = JSON.parse(text);
    if (isRecord(parsed)) {
      const message = parsed.message;
      if (typeof message === 'string' && message.trim()) {
        return message;
      }
    }
  } catch {
    return text.slice(0, 300);
  }
  return text.slice(0, 300);
}

function dispatchEvent(
  eventName: string,
  payload: unknown,
  handlers: SupervisorStreamHandlers,
): void {
  const record = isRecord(payload) ? payload : {};
  switch (eventName) {
    case 'session': {
      const sessionId = readString(record, 'sessionId');
      if (sessionId) {
        handlers.onSession?.({ sessionId });
      }
      return;
    }
    case 'agent': {
      const agent = readString(record, 'agent');
      if (agent) {
        handlers.onAgent?.({ agent });
      }
      return;
    }
    case 'token': {
      const delta = readString(record, 'delta');
      if (delta) {
        handlers.onToken?.({ delta });
      }
      return;
    }
    case 'tool': {
      const phase = record.phase;
      const name = readString(record, 'name');
      if ((phase === 'called' || phase === 'output') && name) {
        const callId = readOptionalString(record, 'callId');
        handlers.onTool?.({
          phase,
          name,
          ...(callId ? { callId } : {}),
        });
      }
      return;
    }
    case 'handoff': {
      const phase = record.phase;
      if (phase === 'handoff_requested' || phase === 'handoff_occurred') {
        handlers.onHandoff?.({ phase });
      }
      return;
    }
    case 'approval_required': {
      const approvalId = readString(record, 'approvalId');
      const sessionId = readString(record, 'sessionId');
      const turnId = readString(record, 'turnId');
      const toolName = readString(record, 'toolName');
      if (approvalId && sessionId && turnId && toolName) {
        handlers.onApprovalRequired?.({
          approvalId,
          sessionId,
          turnId,
          toolName,
          arguments: readString(record, 'arguments') ?? '',
        });
      }
      return;
    }
    case 'approval_resolved': {
      const approvalId = readString(record, 'approvalId');
      const approved = record.approved;
      if (approvalId && typeof approved === 'boolean') {
        handlers.onApprovalResolved?.({ approvalId, approved });
      }
      return;
    }
    case 'done': {
      const sessionId = readString(record, 'sessionId') ?? '';
      const turnId = readString(record, 'turnId') ?? '';
      const finalOutput = record.finalOutput ?? null;
      const approvals = Array.isArray(record.approvals)
        ? record.approvals
        : [];
      handlers.onDone?.({ sessionId, turnId, finalOutput, approvals });
      return;
    }
    case 'error': {
      const code = readString(record, 'code') ?? 'run_failed';
      const message =
        readString(record, 'message') ?? '运行失败，请稍后重试。';
      handlers.onError?.({ code, message });
      return;
    }
    default:
      return;
  }
}

function processSseBlock(
  block: string,
  handlers: SupervisorStreamHandlers,
): void {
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
  let payload: unknown;
  try {
    payload = JSON.parse(rawData) as unknown;
  } catch {
    return;
  }
  dispatchEvent(eventName, payload, handlers);
}

export async function streamSupervisorChat(
  options: SupervisorStreamOptions,
  handlers: SupervisorStreamHandlers,
): Promise<void> {
  let response: Response;
  try {
    response = await fetch('/api/agents/chat/stream', {
      method: 'POST',
      headers: {
        Accept: 'text/event-stream',
        'Content-Type': 'application/json',
        ...agentsAuthHeaders(),
      },
      body: JSON.stringify({
        message: options.message,
        ...(options.sessionId ? { sessionId: options.sessionId } : {}),
      }),
      ...(options.signal ? { signal: options.signal } : {}),
    });
  } catch {
    if (options.signal?.aborted) {
      return;
    }
    throw new AgentsOfflineError(
      '无法连接 Supervisor 流式服务（请确认已运行 pnpm --dir agents serve）',
    );
  }

  if (!response.ok) {
    const detail = await readErrorMessage(response);
    if (response.status === 401) {
      throw new Error(
        `Supervisor 认证失败（HTTP 401），请核对上方 AGENTS_HTTP_TOKEN 是否正确（Token 不会被回显）。${detail ? ` 服务端信息：${detail}` : ''}`,
      );
    }
    throw new Error(`Supervisor 请求失败（HTTP ${response.status}）：${detail}`);
  }
  if (!response.body) {
    throw new Error('响应不支持流式读取');
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      buffer += decoder.decode(value, { stream: true });
      buffer = buffer.replace(/\r\n/g, '\n');
      let boundary = buffer.indexOf('\n\n');
      while (boundary >= 0) {
        const block = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);
        processSseBlock(block, handlers);
        boundary = buffer.indexOf('\n\n');
      }
    }
    buffer += decoder.decode();
    buffer = buffer.replace(/\r\n/g, '\n');
    if (buffer.trim()) {
      processSseBlock(buffer, handlers);
    }
  } catch (error) {
    if (options.signal?.aborted) {
      return;
    }
    throw error instanceof Error
      ? error
      : new Error('流式响应读取失败');
  } finally {
    reader.releaseLock();
  }
}

export async function decideSupervisorApproval(
  approvalId: string,
  decision: 'approve' | 'reject',
): Promise<void> {
  let response: Response;
  try {
    response = await fetch(
      `/api/agents/approvals/${encodeURIComponent(approvalId)}`,
      {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          ...agentsAuthHeaders(),
        },
        body: JSON.stringify({ decision }),
      },
    );
  } catch {
    throw new Error('无法连接 Supervisor 审批服务（请确认 agents 服务已启动）');
  }
  if (!response.ok) {
    const detail = await readErrorMessage(response);
    if (response.status === 401) {
      throw new Error(
        'Supervisor 审批认证失败（HTTP 401），请检查 AGENTS_HTTP_TOKEN（Token 不会被回显）',
      );
    }
    throw new Error(`审批提交失败（HTTP ${response.status}）：${detail}`);
  }
}

/** 探测 Supervisor HTTP SSE 服务是否在线（/api/agents/health 为公开接口）。 */
export async function fetchAgentsHealth(
  signal?: AbortSignal,
): Promise<boolean> {
  try {
    const response = await fetch('/api/agents/health', {
      method: 'GET',
      headers: { Accept: 'application/json' },
      ...(signal ? { signal } : {}),
    });
    return response.ok;
  } catch {
    return false;
  }
}
