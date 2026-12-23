/**
 * 与后端 REST / SSE 契约对齐的手写类型。
 * 前端不跨项目 import server 代码，因此这里独立声明。
 */

export type JsonValue =
  | string
  | number
  | boolean
  | null
  | JsonValue[]
  | { [key: string]: JsonValue };

export type JsonObject = { [key: string]: JsonValue };

export type AgentState =
  | 'Triage'
  | 'Investigate'
  | 'Diagnose'
  | 'AwaitApproval'
  | 'Act'
  | 'Verify'
  | 'Closed'
  | 'Escalated';

export type AgentOutcome = 'resolved' | 'escalate' | 'awaiting_approval';

export type TicketStatus =
  | 'new'
  | 'in_progress'
  | 'awaiting_approval'
  | 'closed'
  | 'escalated';

export type TicketChannel = 'portal' | 'email' | 'chat' | 'phone';

export type ToolRisk = 'low' | 'high';

export type ApprovalStatus = 'pending' | 'approved' | 'rejected';

export type DocumentType = 'runbook' | 'policy' | 'history_ticket';

export type TraceEventType =
  | 'state_transition'
  | 'retrieval'
  | 'tool_call'
  | 'tool_result'
  | 'diagnosis'
  | 'approval_requested'
  | 'approval_decision'
  | 'action_executed'
  | 'verification'
  | 'structured_output'
  | 'llm_call'
  | 'error';

export const TRACE_EVENT_TYPES: readonly TraceEventType[] = [
  'state_transition',
  'retrieval',
  'tool_call',
  'tool_result',
  'diagnosis',
  'approval_requested',
  'approval_decision',
  'action_executed',
  'verification',
  'structured_output',
  'llm_call',
  'error',
];

export interface Ticket {
  schemaVersion: number;
  id: string;
  message: string;
  userId?: string;
  deviceId?: string;
  channel: TicketChannel;
  status: TicketStatus;
  notes: string[];
  createdAt: string;
  updatedAt: string;
}

export interface TraceEvent {
  schemaVersion: number;
  seq: number;
  at: string;
  type: TraceEventType;
  state?: AgentState;
  payload: JsonObject;
}

export interface TraceUsage {
  source: 'fake' | 'provider' | 'unavailable';
  inputTokens: number | null;
  outputTokens: number | null;
  costUsd: number | null;
}

export interface RunTrace {
  schemaVersion: number;
  runId: string;
  ticketId: string;
  promptVersion: string;
  model: string;
  usage: TraceUsage;
  latencyMs: number | null;
  startedAt: string;
  endedAt?: string;
  events: TraceEvent[];
}

export interface AgentRunResult {
  runId: string;
  ticketId: string;
  state: AgentState;
  outcome: AgentOutcome;
  trace: RunTrace;
  pendingApprovalId?: string;
}

export interface ApprovalRequest {
  schemaVersion: number;
  id: string;
  runId: string;
  ticketId: string;
  tool: string;
  args: JsonObject;
  originalArgs?: JsonObject;
  modified?: boolean;
  summary: string;
  risk: ToolRisk;
  status: ApprovalStatus;
  requestedAt: string;
  decidedBy?: string;
  reason?: string;
  decidedAt?: string;
}

export interface RetrievedEvidence {
  docId: string;
  chunkId: string;
  title: string;
  docType: DocumentType;
  snippet: string;
  score: number;
}

export interface CreateTicketInput {
  message: string;
  userId?: string;
  deviceId?: string;
  channel?: TicketChannel;
}

export interface DecideApprovalInput {
  decision: 'approved' | 'rejected';
  decidedBy: string;
  reason?: string;
  modifiedArgs?: JsonObject;
}

export type AuthRole = 'admin' | 'agent' | 'viewer';

export interface AuthPrincipal {
  tenantId: string;
  userId: string;
  role: AuthRole;
}

export interface AuthMeResponse {
  authEnabled: boolean;
  principal: AuthPrincipal;
}

/** SSE `event: run_started` 的 data */
export interface RunStartedPayload {
  runId: string;
  ticketId: string;
}

/** SSE `event: trace` 的 data */
export interface TraceNotification {
  runId: string;
  ticketId: string;
  event: TraceEvent;
}

/** SSE `event: run_error` 的 data */
export interface RunErrorPayload {
  statusCode: number;
  message: string;
}

/** SSE `event: done` 的 data（Trace 回放） */
export interface RunDonePayload {
  runId: string;
  ticketId: string;
}
