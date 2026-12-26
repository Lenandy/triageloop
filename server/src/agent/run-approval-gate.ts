import {
  ApprovalRequestSchema,
  PausedRunSnapshotSchema,
  SCHEMA_VERSION,
  TicketSchema,
  type Diagnosis,
  type JsonObject,
  type ProposedAction,
} from '../contracts';
import type { ApprovalStore } from '../approvals';
import type { PausedRunStore } from '../runs';
import type { TicketStore } from '../tickets';
import type { AgentTool } from '../tools';
import type { RunTraceRecorder } from './run-trace-recorder';
import type { ActiveRun, AgentRunResult } from './run-types';

export interface PauseForApprovalDeps {
  approvals: ApprovalStore;
  tickets: TicketStore;
  pausedRuns: PausedRunStore;
  approvalIdFactory: () => string;
  now: () => Date;
  recorder: RunTraceRecorder;
}

export type PauseForApprovalOutcome =
  | { kind: 'paused'; result: AgentRunResult }
  | { kind: 'invalid-args'; message: string };

export async function pauseForApproval(
  deps: PauseForApprovalDeps,
  run: ActiveRun,
  diagnosis: Diagnosis,
  tool: AgentTool,
  proposedAction: ProposedAction,
  startedAtMs: number,
): Promise<PauseForApprovalOutcome> {
  const parsedArgs = tool.argsSchema.safeParse(proposedAction.args);
  if (!parsedArgs.success) {
    const issues = parsedArgs.error.issues
      .map((issue) =>
        issue.path.length > 0
          ? `${issue.path.join('.')}: ${issue.message}`
          : issue.message,
      )
      .join('; ');
    return {
      kind: 'invalid-args',
      message: `Proposed action ${tool.name} has invalid arguments: ${issues}`,
    };
  }
  const normalizedArgs = parsedArgs.data as JsonObject;
  const approvalRequest = ApprovalRequestSchema.parse({
    schemaVersion: SCHEMA_VERSION,
    id: deps.approvalIdFactory(),
    runId: run.runId,
    ticketId: run.ticket.id,
    tool: tool.name,
    args: normalizedArgs,
    summary: proposedAction.rationale || diagnosis.summary,
    risk: tool.risk,
    status: 'pending',
    requestedAt: deps.now().toISOString(),
  });
  await deps.approvals.save(approvalRequest);
  await deps.tickets.save(
    TicketSchema.parse({
      ...run.ticket,
      status: 'awaiting_approval',
      updatedAt: deps.now().toISOString(),
    }),
  );

  await deps.recorder.moveState(run, 'AwaitApproval', {
    diagnosis,
    approvalId: approvalRequest.id,
    proposedAction: {
      tool: tool.name,
      args: normalizedArgs,
    },
  });
  await deps.recorder.recordEvent(run, 'approval_requested', {
    approvalId: approvalRequest.id,
    tool: tool.name,
    args: normalizedArgs,
    summary: approvalRequest.summary,
    risk: tool.risk,
  });

  const pausedRun = await deps.recorder.finalizeRun(
    run,
    'awaiting_approval',
    startedAtMs,
  );
  const snapshot = PausedRunSnapshotSchema.parse({
    schemaVersion: SCHEMA_VERSION,
    runId: run.runId,
    ticketId: run.ticket.id,
    approvalId: approvalRequest.id,
    tool: tool.name,
    args: normalizedArgs,
    diagnosis,
    trace: pausedRun.trace,
    pausedAt: deps.now().toISOString(),
  });
  await deps.pausedRuns.save(snapshot);
  return {
    kind: 'paused',
    result: {
      ...pausedRun,
      pendingApprovalId: approvalRequest.id,
    },
  };
}
