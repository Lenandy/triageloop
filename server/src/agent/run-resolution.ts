import type {
  AgentOutcome,
  Diagnosis,
  JsonObject,
  ProposedAction,
  RetrievedEvidence,
  Ticket,
  TraceEventType,
} from '../contracts';
import type { ApprovalStore } from '../approvals';
import type { PausedRunStore } from '../runs';
import type { TicketStore } from '../tickets';
import type { ToolRegistry } from '../tools';
import type { AgentToolRunner } from './agent-tool-runner';
import { runNoApprovalActionFlow } from './action-flow';
import { validateDiagnosisCitations } from './citation-validator';
import { pauseForApproval } from './run-approval-gate';
import type { RunTraceRecorder } from './run-trace-recorder';
import type { ActiveRun, AgentRunResult } from './run-types';

export interface DiagnosisResolutionContext {
  run: ActiveRun;
  ticket: Ticket;
  tools: ToolRegistry;
  recorder: RunTraceRecorder;
  toolRunner: AgentToolRunner;
  tickets: TicketStore;
  approvals: ApprovalStore;
  pausedRuns: PausedRunStore;
  approvalIdFactory: () => string;
  now: () => Date;
  startedAtMs: number;
  record: (
    type: TraceEventType,
    payload: JsonObject,
  ) => Promise<void>;
  failPlan: (
    code: string,
    message: string,
    extra?: JsonObject,
  ) => Promise<AgentRunResult>;
  escalate: (
    reason: string,
    extra?: JsonObject,
  ) => Promise<AgentRunResult>;
  finalize: (outcome: AgentOutcome) => Promise<AgentRunResult>;
}

export async function resolveDiagnosis(
  context: DiagnosisResolutionContext,
  diagnosis: Diagnosis,
  retrievedEvidence: RetrievedEvidence[],
): Promise<AgentRunResult> {
  const citationResult = validateDiagnosisCitations(
    diagnosis.evidenceRefs,
    retrievedEvidence,
    diagnosis.outcome,
  );
  if (citationResult.invalidRefs.length > 0) {
    await context.record('error', {
      code: 'INVALID_EVIDENCE_REFS',
      message: 'Diagnosis cited evidence outside current retrieval results',
      invalidRefs: citationResult.invalidRefs,
    });
    return context.escalate(
      'Diagnosis cited evidence outside current retrieval results',
      { diagnosis },
    );
  }

  if (diagnosis.outcome === 'escalate') {
    return context.escalate(diagnosis.summary, { diagnosis });
  }

  if (citationResult.insufficientEvidence) {
    await context.record('error', {
      code: 'INSUFFICIENT_EVIDENCE',
      message: 'No sufficient retrieved evidence to resolve ticket',
    });
    return context.escalate(
      'Insufficient retrieved evidence to resolve ticket',
      { diagnosis },
    );
  }

  const proposedAction: ProposedAction | undefined =
    diagnosis.proposedAction;

  if (proposedAction) {
    const tool = context.tools.get(proposedAction.tool);
    if (!tool) {
      return context.failPlan(
        'UNKNOWN_PROPOSED_TOOL',
        `Diagnosis proposed an unknown tool: ${proposedAction.tool}`,
        { diagnosis },
      );
    }

    if (tool.requiresApproval) {
      const paused = await pauseForApproval(
        {
          approvals: context.approvals,
          tickets: context.tickets,
          pausedRuns: context.pausedRuns,
          approvalIdFactory: context.approvalIdFactory,
          now: context.now,
          recorder: context.recorder,
        },
        context.run,
        diagnosis,
        tool,
        proposedAction,
        context.startedAtMs,
      );
      if (paused.kind === 'invalid-args') {
        return context.failPlan(
          'INVALID_PROPOSED_ACTION_ARGS',
          paused.message,
          { diagnosis },
        );
      }
      return paused.result;
    }

    if (tool.name !== 'update_ticket') {
      return context.failPlan(
        'UNSUPPORTED_PROPOSED_ACTION',
        `Diagnosis proposed unsupported action: ${tool.name}`,
        { diagnosis },
      );
    }
    if (proposedAction.args.ticketId !== context.ticket.id) {
      return context.failPlan(
        'TICKET_ID_MISMATCH',
        'Proposed update_ticket action targets a different ticket',
        { diagnosis },
      );
    }
  }

  return runNoApprovalActionFlow(
    {
      run: context.run,
      recorder: context.recorder,
      toolRunner: context.toolRunner,
      tickets: context.tickets,
    },
    {
      diagnosis,
      proposedAction,
      finalize: context.finalize,
      escalate: context.escalate,
    },
  );
}
