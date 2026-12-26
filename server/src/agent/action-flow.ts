import type {
  AgentOutcome,
  AgentState,
  ApprovalRequest,
  Diagnosis,
  JsonObject,
  PausedRunSnapshot,
  ProposedAction,
  ToolResult,
} from '../contracts';
import type { TicketStore } from '../tickets';
import type { AgentTool, ToolPhase } from '../tools';
import type { AgentToolRunner } from './agent-tool-runner';
import { verifyApprovedAction } from './approved-action-verifier';
import type { RunTraceRecorder } from './run-trace-recorder';
import type { ActiveRun, AgentRunResult } from './run-types';

export interface ActionFlowContext {
  run: ActiveRun;
  recorder: RunTraceRecorder;
  toolRunner: AgentToolRunner;
  tickets: TicketStore;
}

interface ActionInvocation {
  run: ActiveRun;
  recorder: RunTraceRecorder;
  toolRunner: AgentToolRunner;
  toolName: string;
  args: JsonObject;
  phase: ToolPhase;
  approval?: ApprovalRequest;
  idempotencyKey?: string;
  actTransition?: {
    extra: JsonObject;
    skipIfCurrentState?: AgentState;
  };
}

async function invokeAction(invocation: ActionInvocation): Promise<ToolResult> {
  const { run, recorder } = invocation;
  const transition = invocation.actTransition;
  if (transition) {
    const shouldSkip =
      transition.skipIfCurrentState !== undefined &&
      run.currentState === transition.skipIfCurrentState;
    if (!shouldSkip) {
      await recorder.moveState(run, 'Act', transition.extra);
    }
  }

  const result = await invocation.toolRunner.invoke(
    run,
    invocation.toolName,
    invocation.args,
    invocation.phase,
    invocation.approval,
    invocation.idempotencyKey,
  );
  const payload: JsonObject = {
    tool: invocation.toolName,
    args: invocation.args,
    ok: result.ok,
    summary: result.summary,
  };
  if (invocation.approval) {
    payload.approvalId = invocation.approval.id;
  }
  if (invocation.idempotencyKey) {
    payload.idempotencyKey = invocation.idempotencyKey;
  }
  if (result.errorCode !== undefined) {
    payload.errorCode = result.errorCode;
  }
  await recorder.recordEvent(run, 'action_executed', payload);
  return result;
}

export interface NoApprovalActionFlowInput {
  diagnosis: Diagnosis;
  proposedAction?: ProposedAction;
  finalize: (outcome: AgentOutcome) => Promise<AgentRunResult>;
  escalate: (
    reason: string,
    extra?: JsonObject,
  ) => Promise<AgentRunResult>;
}

export async function runNoApprovalActionFlow(
  context: ActionFlowContext,
  input: NoApprovalActionFlowInput,
): Promise<AgentRunResult> {
  const { run, recorder } = context;
  const proposedNote = input.proposedAction?.args.note;
  const actionArgs: JsonObject = {
    ticketId: run.ticket.id,
    status: 'closed',
    note:
      typeof proposedNote === 'string' && proposedNote.length > 0
        ? proposedNote
        : input.diagnosis.summary,
  };

  const actionResult = await invokeAction({
    ...context,
    toolName: 'update_ticket',
    args: actionArgs,
    phase: 'lifecycle',
    actTransition: {
      extra: {
        diagnosis: input.diagnosis,
        action: { tool: 'update_ticket', args: actionArgs },
        approvalSkipped: true,
        approvalSkipReason: 'no_high_risk_action',
      },
    },
  });

  if (!actionResult.ok) {
    return input.escalate(
      `update_ticket failed: ${actionResult.error ?? actionResult.summary}`,
      { diagnosis: input.diagnosis },
    );
  }

  await recorder.moveState(run, 'Verify', { expectedStatus: 'closed' });
  const verifiedTicket = await context.tickets.get(run.ticket.id);
  const actualStatus = verifiedTicket?.status ?? null;
  const passed = actualStatus === 'closed';
  await recorder.recordEvent(run, 'verification', {
    passed,
    expectedStatus: 'closed',
    actualStatus,
  });

  if (passed) {
    await recorder.moveState(run, 'Closed', { outcome: 'resolved' });
    return input.finalize('resolved');
  }

  return input.escalate(
    `Verification failed: expected ticket status closed, got ${
      actualStatus ?? 'missing'
    }`,
    { diagnosis: input.diagnosis, verificationPassed: false },
  );
}

export interface ApprovedActionFlowInput {
  snapshot: PausedRunSnapshot;
  approval: ApprovalRequest;
  tool: AgentTool;
  escalate: (
    reason: string,
    extra?: JsonObject,
  ) => Promise<AgentRunResult>;
}

export async function runApprovedActionFlow(
  context: ActionFlowContext,
  input: ApprovedActionFlowInput,
): Promise<AgentRunResult> {
  const { run, recorder } = context;
  const actionArgs = input.approval.args;
  const action = { tool: input.tool.name, args: actionArgs };

  if (!recorder.traceHasSuccessfulAction(run.trace, input.approval.id)) {
    const idempotencyKey = `${run.runId}:${input.approval.id}:${input.tool.name}`;
    const actionResult = await invokeAction({
      ...context,
      toolName: input.tool.name,
      args: actionArgs,
      phase: 'Act',
      approval: input.approval,
      idempotencyKey,
      actTransition: {
        extra: {
          diagnosis: input.snapshot.diagnosis,
          action,
          approvalId: input.approval.id,
        },
        skipIfCurrentState: 'Act',
      },
    });
    if (!actionResult.ok) {
      return input.escalate(
        `Approved action ${input.tool.name} failed: ${
          actionResult.error ?? actionResult.summary
        }`,
        {
          diagnosis: input.snapshot.diagnosis,
          approvalId: input.approval.id,
        },
      );
    }
  }

  if (run.currentState !== 'Verify') {
    await recorder.moveState(run, 'Verify', {
      approvalId: input.approval.id,
      action,
    });
  }

  if (!recorder.traceHasPassedVerification(run.trace, input.approval.id)) {
    const verification = await verifyApprovedAction(
      (targetRun, name, args, phase) =>
        context.toolRunner.invoke(targetRun, name, args, phase),
      run,
      input.tool.name,
      actionArgs,
    );
    await recorder.recordEvent(run, 'verification', {
      passed: verification.passed,
      verifyTool: verification.verifyTool,
      expected: verification.expected,
      actual: verification.actual,
      approvalId: input.approval.id,
    });
    if (!verification.passed) {
      return input.escalate(verification.reason, {
        diagnosis: input.snapshot.diagnosis,
        approvalId: input.approval.id,
        verificationPassed: false,
      });
    }
  }

  const closeResult = await context.toolRunner.invoke(
    run,
    'update_ticket',
    {
      ticketId: run.ticket.id,
      status: 'closed',
      note: input.snapshot.diagnosis.summary,
    },
    'lifecycle',
  );
  if (!closeResult.ok) {
    return input.escalate(
      `Failed to update ticket after verification: ${
        closeResult.error ?? closeResult.summary
      }`,
      {
        diagnosis: input.snapshot.diagnosis,
        approvalId: input.approval.id,
        verificationPassed: true,
      },
    );
  }

  if (run.currentState !== 'Closed') {
    await recorder.moveState(run, 'Closed', {
      outcome: 'resolved',
      approvalId: input.approval.id,
    });
  }
  return recorder.finalizeRun(run, 'resolved');
}
