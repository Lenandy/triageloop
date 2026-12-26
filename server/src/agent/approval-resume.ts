import type {
  ApprovalRequest,
  JsonObject,
  PausedRunSnapshot,
} from '../contracts';
import type { ApprovalStore } from '../approvals';
import type { PausedRunStore } from '../runs';
import type { TicketStore } from '../tickets';
import type { ToolRegistry } from '../tools';
import { AgentResumeError } from './agent-errors';
import type { AgentToolRunner } from './agent-tool-runner';
import { runApprovedActionFlow } from './action-flow';
import type { RunTraceRecorder } from './run-trace-recorder';
import type { ActiveRun, AgentRunResult } from './run-types';

export interface ApprovalResumeDeps {
  pausedRuns: PausedRunStore;
  approvals: ApprovalStore;
  tickets: TicketStore;
  tools: ToolRegistry;
  recorder: RunTraceRecorder;
  toolRunner: AgentToolRunner;
  now: () => Date;
  escalate: (
    run: ActiveRun,
    reason: string,
    extra?: JsonObject,
  ) => Promise<AgentRunResult>;
  failPlan: (
    run: ActiveRun,
    code: string,
    message: string,
    extra?: JsonObject,
  ) => Promise<AgentRunResult>;
}

export async function resumePausedRun(
  deps: ApprovalResumeDeps,
  runId: string,
): Promise<AgentRunResult> {
  const snapshot = await deps.pausedRuns.get(runId);
  if (!snapshot) {
    throw new AgentResumeError(
      'RUN_NOT_PAUSED',
      `Run ${runId} is not awaiting approval`,
    );
  }
  const approval = await deps.approvals.get(snapshot.approvalId);
  if (!approval) {
    throw new AgentResumeError(
      'APPROVAL_NOT_FOUND',
      `Approval request not found: ${snapshot.approvalId}`,
    );
  }
  if (approval.status === 'pending') {
    throw new AgentResumeError(
      'APPROVAL_PENDING',
      `Approval request ${approval.id} is still pending`,
    );
  }
  const ticket = await deps.tickets.get(snapshot.ticketId);
  if (!ticket) {
    throw new Error(`Ticket not found: ${snapshot.ticketId}`);
  }
  const trace = structuredClone(snapshot.trace);
  delete trace.endedAt;
  trace.latencyMs = null;
  const run: ActiveRun = {
    runId,
    ticket,
    trace,
    currentState: deps.recorder.deriveCurrentState(trace),
    toolSummaries: [],
  };
  const result = await resumeFromSnapshot(deps, run, snapshot, approval);
  await deps.pausedRuns.delete(runId);
  return result;
}

async function resumeFromSnapshot(
  deps: ApprovalResumeDeps,
  run: ActiveRun,
  snapshot: PausedRunSnapshot,
  approval: ApprovalRequest,
): Promise<AgentRunResult> {
  const terminal = deps.recorder.traceTerminalState(run.trace);
  if (terminal) {
    run.currentState = terminal;
    return deps.recorder.finalizeRun(
      run,
      terminal === 'Closed' ? 'resolved' : 'escalate',
    );
  }

  if (!deps.recorder.traceHasApprovalDecision(run.trace, approval.id)) {
    const decisionPayload: JsonObject = {
      approvalId: approval.id,
      decision: approval.status,
      decidedBy: approval.decidedBy ?? 'unknown',
      decidedAt: approval.decidedAt ?? deps.now().toISOString(),
      args: approval.args,
      modified: approval.modified === true,
    };
    if (approval.reason !== undefined) {
      decisionPayload.reason = approval.reason;
    }
    await deps.recorder.recordEvent(
      run,
      'approval_decision',
      decisionPayload,
    );
  }

  if (approval.status === 'rejected') {
    const rejectedReason = `Approval rejected by ${
      approval.decidedBy ?? 'unknown'
    }${approval.reason ? `: ${approval.reason}` : ''}`;
    return deps.escalate(run, rejectedReason, {
      diagnosis: snapshot.diagnosis,
      approvalId: approval.id,
    });
  }

  if (approval.tool !== snapshot.tool) {
    throw new Error(
      `Approval tool mismatch: approval=${approval.tool}, snapshot=${snapshot.tool}`,
    );
  }
  const tool = deps.tools.get(approval.tool);
  if (!tool) {
    return deps.failPlan(
      run,
      'UNKNOWN_APPROVED_TOOL',
      `Approved tool is not registered: ${approval.tool}`,
      { diagnosis: snapshot.diagnosis, approvalId: approval.id },
    );
  }

  return runApprovedActionFlow(
    {
      run,
      recorder: deps.recorder,
      toolRunner: deps.toolRunner,
      tickets: deps.tickets,
    },
    {
      snapshot,
      approval,
      tool,
      escalate: (reason, extra = {}) =>
        deps.escalate(run, reason, extra),
    },
  );
}
