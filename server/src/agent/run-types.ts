import type {
  AgentOutcome,
  AgentState,
  JsonObject,
  RunTrace,
  Ticket,
  TraceEvent,
} from '../contracts';
import type { ToolSummary } from './context-builder';

export interface AgentRunResult {
  runId: string;
  ticketId: string;
  state: AgentState;
  outcome: AgentOutcome;
  trace: RunTrace;
  pendingApprovalId?: string;
}

export interface ActiveRun {
  runId: string;
  ticket: Ticket;
  trace: RunTrace;
  currentState: AgentState;
  toolSummaries: ToolSummary[];
}

export type StructuredCallOutcome<T> =
  | { ok: true; output: T }
  | { ok: false; result: AgentRunResult };

export interface VerificationOutcome {
  passed: boolean;
  verifyTool: string;
  expected: JsonObject;
  actual: JsonObject;
  reason: string;
}

export interface TraceEventNotification {
  runId: string;
  ticketId: string;
  trace: RunTrace;
  event: TraceEvent;
}
