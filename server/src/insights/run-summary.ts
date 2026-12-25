import type {
  AgentState,
  JsonObject,
  RunTrace,
  TraceUsage,
} from '../contracts';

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

const AGENT_STATES: ReadonlySet<string> = new Set<AgentState>([
  'Triage',
  'Investigate',
  'Diagnose',
  'AwaitApproval',
  'Act',
  'Verify',
  'Closed',
  'Escalated',
]);

function readNonEmptyString(
  payload: JsonObject,
  key: string,
): string | undefined {
  const value = payload[key];
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

function isAgentState(value: string): value is AgentState {
  return AGENT_STATES.has(value);
}

export function deriveRunState(trace: RunTrace): AgentState | null {
  for (let index = trace.events.length - 1; index >= 0; index -= 1) {
    const event = trace.events[index];
    if (event.state && isAgentState(event.state)) {
      return event.state;
    }
    if (event.type === 'state_transition') {
      const to = readNonEmptyString(event.payload, 'to');
      if (to && isAgentState(to)) {
        return to;
      }
    }
  }
  return null;
}

export function outcomeFromState(
  state: AgentState | null,
): RunOutcomeSummary {
  if (state === 'Closed') {
    return 'resolved';
  }
  if (state === 'Escalated') {
    return 'escalate';
  }
  if (state === 'AwaitApproval') {
    return 'awaiting_approval';
  }
  return 'in_progress';
}

export function summarizeRun(trace: RunTrace): RunSummary {
  const state = deriveRunState(trace);
  const tools: string[] = [];
  const seenTools = new Set<string>();
  let errorCount = 0;
  let pendingApprovalId: string | null = null;

  for (const event of trace.events) {
    if (event.type === 'tool_call') {
      const tool = readNonEmptyString(event.payload, 'tool');
      if (tool && !seenTools.has(tool)) {
        seenTools.add(tool);
        tools.push(tool);
      }
    } else if (event.type === 'error') {
      errorCount += 1;
    } else if (event.type === 'approval_requested') {
      pendingApprovalId =
        readNonEmptyString(event.payload, 'approvalId') ?? null;
    } else if (event.type === 'approval_decision') {
      const decidedId = readNonEmptyString(event.payload, 'approvalId');
      if (!decidedId || decidedId === pendingApprovalId) {
        pendingApprovalId = null;
      }
    }
  }

  return {
    runId: trace.runId,
    ticketId: trace.ticketId,
    state,
    outcome: outcomeFromState(state),
    startedAt: trace.startedAt,
    endedAt: trace.endedAt ?? null,
    latencyMs: trace.latencyMs,
    model: trace.model,
    promptVersion: trace.promptVersion,
    eventCount: trace.events.length,
    usage: trace.usage,
    pendingApprovalId: state === 'AwaitApproval' ? pendingApprovalId : null,
    tools,
    errorCount,
  };
}

export function summarizeRunsNewestFirst(
  traces: RunTrace[],
): RunSummary[] {
  return traces
    .map(summarizeRun)
    .sort((left, right) => {
      const byStart = right.startedAt.localeCompare(left.startedAt);
      return byStart !== 0 ? byStart : right.runId.localeCompare(left.runId);
    });
}
