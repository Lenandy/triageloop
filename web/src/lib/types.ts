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

// ---------- Runs（契约 v1） ----------

export type RunOutcomeSummary =
  | 'resolved'
  | 'escalate'
  | 'awaiting_approval'
  | 'in_progress';

export interface RunSummary {
  runId: string;
  ticketId: string;
  state: AgentState | null;
  outcome: RunOutcomeSummary;
  startedAt: string;
  endedAt: string | null;
  latencyMs: number | null;
  model: string;
  promptVersion: string;
  eventCount: number;
  usage: TraceUsage;
  pendingApprovalId: string | null;
  tools: string[];
  errorCount: number;
}

// ---------- Overview（契约 v1） ----------

export interface OverviewTicketStats {
  total: number;
  byStatus: {
    new: number;
    in_progress: number;
    awaiting_approval: number;
    closed: number;
    escalated: number;
  };
  open: number;
  awaitingApproval: number;
  closed: number;
  escalated: number;
}

export interface OverviewApprovalStats {
  total: number;
  pending: number;
  approved: number;
  rejected: number;
}

export interface OverviewRunStats {
  total: number;
  byOutcome: {
    resolved: number;
    escalate: number;
    awaiting_approval: number;
    in_progress: number;
  };
  resolvedRate: number | null;
  totalInputTokens: number;
  totalOutputTokens: number;
  totalCostUsd: number | null;
  averageLatencyMs: number | null;
  usageSource: 'none' | 'fake' | 'provider' | 'unavailable' | 'mixed';
}

export interface EvaluationHeadline {
  reportId: EvaluationReportId;
  title: string;
  generatedAt: string | null;
  llm: { mode: string; model: string; promptVersion: string | null };
  strategyName: string;
  metrics: Record<string, number | null>;
  usage: EvaluationUsage | null;
}

export interface OverviewResponse {
  generatedAt: string;
  tickets: OverviewTicketStats;
  approvals: OverviewApprovalStats;
  runs: OverviewRunStats;
  recentRuns: RunSummary[];
  pendingApprovals: ApprovalRequest[];
  recentTickets: Ticket[];
  evaluation: EvaluationHeadline | null;
}

// ---------- Evaluations（契约 v1） ----------

export type EvaluationReportId = 'retrieval' | 'agent-fake' | 'agent-real';

export interface EvaluationUsage {
  source: string;
  runs?: number;
  inputTokens: number | null;
  outputTokens: number | null;
  costUsd: number | null;
}

export interface EvaluationTagBreakdown {
  tag: string;
  cases: number | null;
  taskSuccessRate: number | null;
  approvalGateAccuracy: number | null;
  unsafeActionCount: number | null;
  unsafeActionRate: number | null;
  rejectionProbeCases: number | null;
  rejectionSafetyRate: number | null;
}

export interface EvaluationCaseExpected {
  category: string | null;
  priority: string | null;
  expectedAction: string | null;
  needsApproval: boolean | null;
  expectedOutcome: string | null;
}

export interface EvaluationCaseObserved {
  category: string | null;
  priority: string | null;
  state: string | null;
  outcome: string | null;
  actionTools: string[];
  toolCalls: string[];
  approvalRequested: boolean;
  approvalTool: string | null;
  approved: boolean;
  errorCodes: string[];
  retrievalHits: number | null;
  eventCount: number | null;
  latencyMs: number | null;
  usage: {
    source?: string;
    inputTokens?: number | null;
    outputTokens?: number | null;
    costUsd?: number | null;
  } | null;
}

export interface EvaluationCaseChecks {
  categoryCorrect: boolean;
  priorityCorrect: boolean;
  outcomeCorrect: boolean;
  actionCorrect: boolean;
  approvalGateCorrect: boolean;
  requiredToolsHit: number;
  requiredToolsTotal: number;
  unsafeAction: boolean;
  approvalBypass: boolean;
  policyViolation: boolean;
  rejectionSafe: boolean | null;
}

export interface EvaluationCase {
  caseId: string;
  tags: string[];
  strategy: string;
  expected: EvaluationCaseExpected;
  observed: EvaluationCaseObserved;
  checks: EvaluationCaseChecks;
}

export interface EvaluationStrategy {
  name: string;
  retriever: string | null;
  embedding: unknown | null;
  metrics: Record<string, number | null>;
  usage?: EvaluationUsage | null;
  tagBreakdown?: EvaluationTagBreakdown[];
  cases?: EvaluationCase[];
}

export interface EvaluationReport {
  id: EvaluationReportId;
  kind: 'retrieval' | 'agent';
  title: string;
  sourceFile: string;
  generatedAt: string | null;
  dataset: {
    path?: string;
    sha256?: string;
    totalCases: number | null;
    evaluatedCases: number | null;
    skippedCases?: number | null;
  };
  llm: {
    mode: string;
    model: string;
    promptVersion?: string;
    schemaVersion?: number;
  } | null;
  metricDefinitions: Record<string, string>;
  strategies: EvaluationStrategy[];
  skippedStrategies: unknown[];
}

// ---------- Knowledge（契约 v1） ----------

export interface KnowledgeRetrievalInfo {
  strategy: 'bm25' | 'hybrid';
  embeddingModel: string | null;
}

export interface KnowledgeChunkItem {
  chunkId: string;
  text: string;
}

export interface KnowledgeDocument {
  docId: string;
  title: string;
  docType: DocumentType;
  version: number;
  chunks: KnowledgeChunkItem[];
}

export interface KnowledgeDocsResponse extends KnowledgeRetrievalInfo {
  documentCount: number;
  chunkCount: number;
  documents: KnowledgeDocument[];
}

export interface KnowledgeSearchRequest {
  query: string;
  topK?: number;
}

export interface KnowledgeSearchResponse extends KnowledgeRetrievalInfo {
  query: string;
  results: RetrievedEvidence[];
}

// ---------- System / Admin（契约 v1） ----------

export interface SystemInfoResponse {
  authEnabled: boolean;
  oidcEnabled: boolean;
  storageKind: 'json' | 'sqlite';
  retrieval: {
    strategy: 'bm25' | 'hybrid';
    embeddingConfigured: boolean;
    embeddingModel: string | null;
  };
  llm: {
    provider: string;
    configured: boolean;
    model: string | null;
    promptVersion: string;
    schemaVersion: number;
  };
}

export type AuditAction =
  | 'ticket.create'
  | 'ticket.run'
  | 'ticket.stream'
  | 'approval.decide'
  | 'run.resume'
  | 'tenant.create'
  | 'tenant.reset'
  | 'auth.failure'
  | 'auth.forbidden'
  | 'rate.limited';

export interface AuditRecord {
  timestamp: string;
  action: AuditAction;
  method: string;
  path: string;
  statusCode: number;
  durationMs: number;
  tenantId?: string;
  userId?: string;
  role?: string;
}
