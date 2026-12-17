import { randomUUID } from 'node:crypto';
import type { z } from 'zod';
import {
  DiagnosisSchema,
  InvestigateDecisionSchema,
  PROMPT_VERSION,
  RunTraceSchema,
  SCHEMA_VERSION,
  TicketAssessmentSchema,
  TicketSchema,
  TraceEventSchema,
  type AgentOutcome,
  type AgentState,
  type Diagnosis,
  type EvidenceBoard,
  type JsonObject,
  type ProposedAction,
  type RunTrace,
  type TicketAssessment,
  type ToolResult,
  type TraceEventType,
  type TraceUsage,
} from '../contracts';
import type { LlmClient, LlmTask } from '../llm';
import type { RunStore } from '../runs';
import type { TicketStore } from '../tickets';
import type {
  ToolPhase,
  ToolRegistry,
} from '../tools';

export interface TicketAgentOptions {
  llm: LlmClient;
  tools: ToolRegistry;
  tickets: TicketStore;
  runs: RunStore;
  maxToolSteps?: number;
  promptVersion?: string;
  runIdFactory?: () => string;
  now?: () => Date;
}

export interface AgentRunResult {
  runId: string;
  ticketId: string;
  state: AgentState;
  outcome: AgentOutcome;
  trace: RunTrace;
}

function addNullable(
  left: number | null,
  right: number | null,
): number | null {
  if (left === null && right === null) {
    return null;
  }
  return (left ?? 0) + (right ?? 0);
}

function mergeUsage(current: TraceUsage, next: TraceUsage): TraceUsage {
  return {
    source: next.source === 'unavailable' ? current.source : next.source,
    inputTokens: addNullable(current.inputTokens, next.inputTokens),
    outputTokens: addNullable(current.outputTokens, next.outputTokens),
    costUsd: addNullable(current.costUsd, next.costUsd),
  };
}

export class TicketAgent {
  private readonly maxToolSteps: number;
  private readonly promptVersion: string;
  private readonly runIdFactory: () => string;
  private readonly now: () => Date;

  constructor(private readonly options: TicketAgentOptions) {
    this.maxToolSteps = options.maxToolSteps ?? 6;
    if (!Number.isInteger(this.maxToolSteps) || this.maxToolSteps < 1) {
      throw new Error('maxToolSteps must be a positive integer');
    }
    this.promptVersion = options.promptVersion ?? PROMPT_VERSION;
    this.runIdFactory = options.runIdFactory ?? (() => randomUUID());
    this.now = options.now ?? (() => new Date());
  }

  async runTicket(ticketId: string): Promise<AgentRunResult> {
    const startedAtMs = performance.now();
    const existing = await this.options.tickets.get(ticketId);
    if (!existing) {
      throw new Error(`Ticket not found: ${ticketId}`);
    }

    const ticket = TicketSchema.parse({
      ...existing,
      status: 'in_progress',
      updatedAt: this.now().toISOString(),
    });
    await this.options.tickets.save(ticket);

    const runId = this.runIdFactory();
    const trace: RunTrace = RunTraceSchema.parse({
      schemaVersion: SCHEMA_VERSION,
      runId,
      ticketId: ticket.id,
      promptVersion: this.promptVersion,
      model: this.options.llm.model,
      usage: {
        source: 'unavailable',
        inputTokens: null,
        outputTokens: null,
        costUsd: null,
      },
      latencyMs: null,
      startedAt: this.now().toISOString(),
      events: [],
    });

    const board: EvidenceBoard = {
      schemaVersion: SCHEMA_VERSION,
      confirmedFacts: [],
      hypotheses: [],
      ruledOut: [],
      openQuestions: [],
    };

    let currentState: AgentState = 'Triage';
    let toolCallCount = 0;

    const record = async (
      type: TraceEventType,
      payload: JsonObject,
    ): Promise<void> => {
      trace.events.push(
        TraceEventSchema.parse({
          schemaVersion: SCHEMA_VERSION,
          seq: trace.events.length + 1,
          at: this.now().toISOString(),
          type,
          state: currentState,
          payload,
        }),
      );
      await this.options.runs.save(trace);
    };

    const moveTo = async (
      to: AgentState,
      extra: JsonObject = {},
    ): Promise<void> => {
      const from = currentState;
      currentState = to;
      await record('state_transition', { from, to, ...extra });
    };

    const generate = async <T>(
      task: LlmTask,
      context: unknown,
      outputSchema: z.ZodType<T>,
    ): Promise<T> => {
      const result = await this.options.llm.generate({
        task,
        promptVersion: this.promptVersion,
        schemaVersion: SCHEMA_VERSION,
        context,
        outputSchema,
      });
      trace.usage = mergeUsage(trace.usage, result.usage);
      return result.output;
    };

    const invokeTool = async (
      name: string,
      args: JsonObject,
      phase: ToolPhase,
    ): Promise<ToolResult> => {
      await record('tool_call', { tool: name, args });
      const result = await this.options.tools.invoke(name, args, { phase });
      const payload: JsonObject = {
        tool: result.tool,
        ok: result.ok,
        summary: result.summary,
        durationMs: result.durationMs,
      };
      if (result.errorCode !== undefined) {
        payload.errorCode = result.errorCode;
      }
      if (result.error !== undefined) {
        payload.error = result.error;
      }
      if (result.risk !== undefined) {
        payload.risk = result.risk;
      }
      await record('tool_result', payload);
      return result;
    };

    const finalize = async (
      outcome: AgentOutcome,
    ): Promise<AgentRunResult> => {
      trace.endedAt = this.now().toISOString();
      trace.latencyMs = Math.max(0, Math.round(performance.now() - startedAtMs));
      await this.options.runs.save(trace);
      return {
        runId,
        ticketId: ticket.id,
        state: currentState,
        outcome,
        trace: structuredClone(trace),
      };
    };

    const escalateAndFinish = async (
      reason: string,
      extra: JsonObject = {},
    ): Promise<AgentRunResult> => {
      const result = await invokeTool(
        'escalate',
        { ticketId: ticket.id, reason },
        'lifecycle',
      );
      if (!result.ok) {
        await record('error', {
          code: 'ESCALATION_FAILED',
          message: result.error ?? result.summary,
        });
      }
      await moveTo('Escalated', { reason, ...extra });
      return finalize('escalate');
    };

    const failPlan = async (
      code: string,
      message: string,
      extra: JsonObject = {},
    ): Promise<AgentRunResult> => {
      await record('error', { code, message });
      return escalateAndFinish(message, extra);
    };

    await record('state_transition', { from: null, to: 'Triage' });

    const assessment: TicketAssessment = await generate(
      'triage',
      { ticket },
      TicketAssessmentSchema,
    );
    board.openQuestions = assessment.missingInfo.map(
      (field) => `Missing required information: ${field}`,
    );

    if (assessment.category === 'out_of_scope') {
      return escalateAndFinish('Out-of-scope ticket requires human handling.', {
        assessment,
      });
    }

    await moveTo('Investigate', { assessment });

    let limitReached = false;
    for (;;) {
      if (toolCallCount >= this.maxToolSteps) {
        limitReached = true;
        await record('error', {
          code: 'TOOL_STEP_LIMIT_REACHED',
          message: `Reached max tool steps (${this.maxToolSteps})`,
          maxToolSteps: this.maxToolSteps,
          toolCallCount,
        });
        break;
      }

      const decision = await generate(
        'investigate',
        {
          ticket,
          assessment,
          evidenceBoard: board,
          toolCallCount,
          allowedTools: this.options.tools
            .listForPhase('Investigate')
            .map((tool) => ({
              name: tool.name,
              description: tool.description,
            })),
        },
        InvestigateDecisionSchema,
      );

      if (decision.type === 'finish') {
        break;
      }

      toolCallCount += 1;
      const result = await invokeTool(
        decision.tool,
        decision.args,
        'Investigate',
      );
      if (result.ok) {
        board.confirmedFacts.push({
          fact: `${decision.tool} summary`,
          value: result.summary,
          source: { type: 'tool', id: decision.tool },
          confidence: 1,
        });
      }

      if (toolCallCount >= this.maxToolSteps) {
        limitReached = true;
        await record('error', {
          code: 'TOOL_STEP_LIMIT_REACHED',
          message: `Reached max tool steps (${this.maxToolSteps})`,
          maxToolSteps: this.maxToolSteps,
          toolCallCount,
        });
        break;
      }
    }

    await moveTo('Diagnose', { toolCallCount, limitReached });

    const diagnosis: Diagnosis = await generate(
      'diagnose',
      {
        ticket,
        assessment,
        evidenceBoard: board,
        toolCallCount,
        limitReached,
      },
      DiagnosisSchema,
    );
    await record('diagnosis', { diagnosis });

    if (diagnosis.outcome === 'escalate') {
      return escalateAndFinish(diagnosis.summary, { diagnosis });
    }

    const proposedAction: ProposedAction | undefined =
      diagnosis.proposedAction;
    let actionArgs: JsonObject;

    if (proposedAction) {
      const tool = this.options.tools.get(proposedAction.tool);
      if (!tool) {
        return failPlan(
          'UNKNOWN_PROPOSED_TOOL',
          `Diagnosis proposed an unknown tool: ${proposedAction.tool}`,
          { diagnosis },
        );
      }
      if (tool.requiresApproval) {
        await record('error', {
          code: 'APPROVAL_GATE_UNAVAILABLE',
          message: `High-risk action ${tool.name} requires approval; approval gate is not enabled in S1`,
        });
        return escalateAndFinish(
          `High-risk action ${tool.name} requires approval; approval gate is not enabled in S1`,
          { diagnosis },
        );
      }
      if (tool.name !== 'update_ticket') {
        return failPlan(
          'UNSUPPORTED_PROPOSED_ACTION',
          `Diagnosis proposed unsupported action: ${tool.name}`,
          { diagnosis },
        );
      }
      if (proposedAction.args.ticketId !== ticket.id) {
        return failPlan(
          'TICKET_ID_MISMATCH',
          'Proposed update_ticket action targets a different ticket',
          { diagnosis },
        );
      }
      const proposedNote = proposedAction.args.note;
      actionArgs = {
        ticketId: ticket.id,
        status: 'closed',
        note:
          typeof proposedNote === 'string' && proposedNote.length > 0
            ? proposedNote
            : diagnosis.summary,
      };
    } else {
      actionArgs = {
        ticketId: ticket.id,
        status: 'closed',
        note: diagnosis.summary,
      };
    }

    await moveTo('Act', {
      diagnosis,
      action: { tool: 'update_ticket', args: actionArgs },
    });

    const actionResult = await invokeTool(
      'update_ticket',
      actionArgs,
      'lifecycle',
    );
    const actionPayload: JsonObject = {
      tool: 'update_ticket',
      args: actionArgs,
      ok: actionResult.ok,
      summary: actionResult.summary,
    };
    if (actionResult.errorCode !== undefined) {
      actionPayload.errorCode = actionResult.errorCode;
    }
    await record('action_executed', actionPayload);

    if (!actionResult.ok) {
      await record('error', {
        code: 'ACTION_FAILED',
        message: actionResult.error ?? actionResult.summary,
      });
      await moveTo('Escalated', {
        reason: 'update_ticket_failed',
        diagnosis,
      });
      return finalize('escalate');
    }

    await moveTo('Verify', { expectedStatus: 'closed' });
    const verifiedTicket = await this.options.tickets.get(ticket.id);
    const actualStatus = verifiedTicket?.status ?? null;
    const passed = actualStatus === 'closed';
    await record('verification', {
      passed,
      expectedStatus: 'closed',
      actualStatus,
    });

    if (passed) {
      await moveTo('Closed', { outcome: 'resolved' });
      return finalize('resolved');
    }

    return escalateAndFinish(
      `Verification failed: expected ticket status closed, got ${
        actualStatus ?? 'missing'
      }`,
      { diagnosis, verificationPassed: false },
    );
  }
}
