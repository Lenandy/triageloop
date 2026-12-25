/**
 * 后端 REST 请求封装（原生 fetch）。
 * 错误统一转换为 ApiError，message 优先取服务端返回的 message。
 */

import { coreAuthHeaders, notifyUnauthorized } from './auth';
import type {
  AgentRunResult,
  ApprovalRequest,
  AuditRecord,
  AuthMeResponse,
  CreateTicketInput,
  DecideApprovalInput,
  EvaluationReport,
  KnowledgeDocsResponse,
  KnowledgeSearchRequest,
  KnowledgeSearchResponse,
  OverviewResponse,
  RunSummary,
  RunTrace,
  SystemInfoResponse,
  Ticket,
} from './types';

export class ApiError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

export function toErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    return error.message;
  }
  if (error instanceof Error) {
    return error.message;
  }
  return String(error);
}

/** 将 HTTP 状态码转换为带中文说明的错误文本（不回显任何 token）。 */
export function describeHttpError(
  error: unknown,
  context?: string,
): string {
  const prefix = context ? `${context}：` : '';
  if (error instanceof ApiError) {
    if (error.status === 403) {
      return `${prefix}无权限执行此操作（HTTP 403）— ${error.message}`;
    }
    if (error.status === 409) {
      return `${prefix}操作冲突（HTTP 409，记录可能已被其他请求处理）— ${error.message}`;
    }
    if (error.status === 429) {
      return `${prefix}请求过于频繁（HTTP 429），请稍后重试 — ${error.message}`;
    }
    if (error.status === 503) {
      return `${prefix}服务未就绪或模型未配置（HTTP 503）— ${error.message}`;
    }
    return `${prefix}${error.message}`;
  }
  return `${prefix}${toErrorMessage(error)}`;
}

export function isHttpStatus(error: unknown, status: number): boolean {
  return error instanceof ApiError && error.status === status;
}

export async function readErrorMessage(response: Response): Promise<string> {
  const fallback = `请求失败（HTTP ${response.status}）`;
  let text = '';
  try {
    text = await response.text();
  } catch {
    return fallback;
  }
  if (!text) {
    return fallback;
  }
  try {
    const parsed: unknown = JSON.parse(text);
    if (parsed && typeof parsed === 'object') {
      const record = parsed as Record<string, unknown>;
      const message = record.message;
      if (typeof message === 'string' && message.trim()) {
        return message;
      }
      if (Array.isArray(message)) {
        const joined = message
          .filter((item): item is string => typeof item === 'string')
          .join('；');
        if (joined) {
          return joined;
        }
      }
      const error = record.error;
      if (typeof error === 'string' && error.trim()) {
        return error;
      }
    }
  } catch {
    // 非 JSON 响应，直接回退到文本
  }
  return text.slice(0, 300) || fallback;
}

async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, {
      ...init,
      credentials: 'same-origin',
      headers: {
        Accept: 'application/json',
        ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
        ...coreAuthHeaders(),
      },
    });
  } catch {
    throw new ApiError(
      0,
      '无法连接后端服务，请确认 API 已在 http://localhost:3000 启动',
    );
  }

  if (!response.ok) {
    if (response.status === 401) {
      notifyUnauthorized();
    }
    throw new ApiError(response.status, await readErrorMessage(response));
  }

  const text = await response.text();
  if (!text) {
    throw new ApiError(response.status, '服务端返回空响应');
  }
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new ApiError(response.status, '无法解析服务端响应 JSON');
  }
}

function segment(value: string): string {
  return encodeURIComponent(value);
}

export async function fetchHealth(): Promise<string> {
  let response: Response;
  try {
    response = await fetch('/health', { headers: { Accept: 'text/plain' } });
  } catch {
    throw new ApiError(0, '无法连接后端服务');
  }
  if (!response.ok) {
    throw new ApiError(response.status, await readErrorMessage(response));
  }
  return response.text();
}

export function listTickets(): Promise<Ticket[]> {
  return requestJson<Ticket[]>('/tickets');
}

/** 查询当前认证状态与身份；401 属于预期分支，不触发全局未授权通知。 */
export async function fetchAuthMe(token?: string): Promise<AuthMeResponse> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : coreAuthHeaders()),
  };
  let response: Response;
  try {
    response = await fetch('/auth/me', { headers });
  } catch {
    throw new ApiError(
      0,
      '无法连接后端服务，请确认 API 已在 http://localhost:3000 启动',
    );
  }
  if (!response.ok) {
    throw new ApiError(response.status, await readErrorMessage(response));
  }
  const text = await response.text();
  if (!text) {
    throw new ApiError(response.status, '服务端返回空响应');
  }
  try {
    return JSON.parse(text) as AuthMeResponse;
  } catch {
    throw new ApiError(response.status, '无法解析服务端响应 JSON');
  }
}

export interface OidcStatusResponse {
  enabled: boolean;
}

/** 查询是否启用 OIDC 登录；失败时按未启用处理，不影响 Token 登录。 */
export async function fetchOidcStatus(): Promise<OidcStatusResponse> {
  try {
    const response = await fetch('/auth/oidc/status', {
      headers: { Accept: 'application/json' },
    });
    if (!response.ok) {
      return { enabled: false };
    }
    const parsed = (await response.json()) as { enabled?: unknown };
    return { enabled: parsed.enabled === true };
  } catch {
    return { enabled: false };
  }
}

/** 退出时尽力清理服务端 OIDC 会话；失败不阻塞本地清理。 */
export async function logoutSession(): Promise<void> {
  try {
    await fetch('/auth/logout', { method: 'POST' });
  } catch {
    // 本地清理仍然继续
  }
}

export interface TenantSummary {
  tenantId: string;
  isDefault: boolean;
  isCurrent: boolean;
  initialized: boolean;
  storageKind: 'json' | 'sqlite';
  ticketCount: number;
}

export function listTenants(): Promise<TenantSummary[]> {
  return requestJson<TenantSummary[]>('/tenants');
}

export function createTenant(tenantId: string): Promise<TenantSummary> {
  return requestJson<TenantSummary>('/tenants', {
    method: 'POST',
    body: JSON.stringify({ tenantId }),
  });
}

export function resetTenant(
  tenantId: string,
  includeRuns: boolean,
): Promise<TenantSummary> {
  return requestJson<TenantSummary>(`/tenants/${segment(tenantId)}/reset`, {
    method: 'POST',
    body: JSON.stringify({ includeRuns }),
  });
}

export function getTicket(id: string): Promise<Ticket> {
  return requestJson<Ticket>(`/tickets/${segment(id)}`);
}

export function createTicket(input: CreateTicketInput): Promise<Ticket> {
  return requestJson<Ticket>('/tickets', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export function getApproval(id: string): Promise<ApprovalRequest> {
  return requestJson<ApprovalRequest>(`/approvals/${segment(id)}`);
}

export function decideApproval(
  id: string,
  input: DecideApprovalInput,
): Promise<ApprovalRequest> {
  return requestJson<ApprovalRequest>(`/approvals/${segment(id)}/decide`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export function getRun(runId: string): Promise<RunTrace> {
  return requestJson<RunTrace>(`/runs/${segment(runId)}`);
}

export function resumeRun(runId: string): Promise<AgentRunResult> {
  return requestJson<AgentRunResult>(`/runs/${segment(runId)}/resume`, {
    method: 'POST',
  });
}

// ---------- 契约 v1 新增接口 ----------

export function listApprovals(): Promise<ApprovalRequest[]> {
  return requestJson<ApprovalRequest[]>('/approvals');
}

export function listRuns(): Promise<RunSummary[]> {
  return requestJson<RunSummary[]>('/runs');
}

export function fetchOverview(): Promise<OverviewResponse> {
  return requestJson<OverviewResponse>('/overview');
}

export function fetchEvaluations(): Promise<EvaluationReport[]> {
  return requestJson<EvaluationReport[]>('/evaluations');
}

export function fetchKnowledgeDocs(): Promise<KnowledgeDocsResponse> {
  return requestJson<KnowledgeDocsResponse>('/knowledge/docs');
}

export function searchKnowledge(
  input: KnowledgeSearchRequest,
): Promise<KnowledgeSearchResponse> {
  return requestJson<KnowledgeSearchResponse>('/knowledge/search', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export function fetchSystemInfo(): Promise<SystemInfoResponse> {
  return requestJson<SystemInfoResponse>('/system/info');
}

export function fetchAuditLogs(limit = 200): Promise<AuditRecord[]> {
  const safeLimit = Math.min(500, Math.max(1, Math.floor(limit)));
  return requestJson<AuditRecord[]>(`/admin/audit-logs?limit=${safeLimit}`);
}
