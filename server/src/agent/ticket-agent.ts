import { randomUUID } from 'node:crypto';
import type { z } from 'zod';
import {
  PROMPT_VERSION,
  RunTraceSchema,
  SCHEMA_VERSION,
  TicketSchema,
  type AgentOutcome,
  type AgentState,
  type ApprovalRequest,
  type Diagnosis,
  type EvidenceBoard,
  type JsonObject,
  type RunTrace,
  type TraceEvent,
  type TraceEventType,
} from '../contracts';
import type { ApprovalStore } from '../approvals';
import {
  createUnavailableUsage,
  DEFAULT_MAX_REPAIR_ATTEMPTS,
  type LlmClient,
  type LlmTask,
} from '../llm';
import type { Retriever } from '../rag';
import type { PausedRunStore, RunStore } from '../runs';
import type { TicketStore } from '../tickets';
import { InMemoryKeyedLock, type KeyedLock } from '../concurrency';
import type { ToolPhase, ToolRegistry } from '../tools';
import { AgentToolRunner } from './agent-tool-runner';
import { resumePausedRun } from './approval-resume';
import { DEFAULT_CONTEXT_MAX_TOKENS } from './context-builder';
import {
  createDecisionPolicyFacts,
  recordDecisionPolicyFacts,
} from './decision-policy';
import {
  runDiagnosePhase,
  runInvestigatePhase,
  runTriagePhase,
  type RunAnalysisContext,
} from './run-analysis';
import { resolveDiagnosis } from './run-resolution';
import type { ActiveRun, AgentRunResult } from './run-types';
import { RunTraceRecorder } from './run-trace-recorder';
import { StructuredGeneration } from './structured-generation';

export interface TicketAgentOptions {
  llm: LlmClient;
  tools: ToolRegistry;
  tickets: TicketStore;
  approvals: ApprovalStore;
  runs: RunStore;
  pausedRuns: PausedRunStore;
  retriever: Retriever;
  maxToolSteps?: number;
  maxRepairAttempts?: number;
  contextMaxChars?: number;
  contextMaxTokens?: number;
  promptVersion?: string;
  runIdFactory?: () => string;
  approvalIdFactory?: () => string;
  now?: () => Date;
  lock?: KeyedLock;
  onTraceEvent?: (notification: {
    runId: string;
    ticketId: string;
    trace: RunTrace;
    event: TraceEvent;
  }) => void;
}

export type { AgentRunResult } from './run-types';

export class TicketAgent {
  private readonly maxToolSteps: number;
  private readonly contextMaxTokens: number;
  private readonly promptVersion: string;
  private readonly runIdFactory: () => string;
  private readonly approvalIdFactory: () => string;
  private readonly now: () => Date;
  private readonly lock: KeyedLock;
  private readonly recorder: RunTraceRecorder;
  private readonly toolRunner: AgentToolRunner;
  private readonly generation: StructuredGeneration;

  constructor(private readonly options: TicketAgentOptions) {
    this.maxToolSteps = options.maxToolSteps ?? 6;
    if (!Number.isInteger(this.maxToolSteps) || this.maxToolSteps < 1) {
      throw new Error('maxToolSteps must be a positive integer');
    }
    const maxRepairAttempts =
      options.maxRepairAttempts ?? DEFAULT_MAX_REPAIR_ATTEMPTS;
    if (!Number.isInteger(maxRepairAttempts) || maxRepairAttempts < 0) {
      throw new Error(
        'maxRepairAttempts must be a non-negative integer',
      );
    }
    this.contextMaxTokens =
      options.contextMaxTokens ?? DEFAULT_CONTEXT_MAX_TOKENS;
    if (
      !Number.isFinite(this.contextMaxTokens) ||
      this.contextMaxTokens < 0
    ) {
      throw new Error(
        'contextMaxTokens must be a non-negative finite number',
      );
    }
    this.promptVersion = options.promptVersion ?? PROMPT_VERSION;
    this.runIdFactory = options.runIdFactory ?? (() => randomUUID());
    this.approvalIdFactory =
      options.approvalIdFactory ?? (() => `APR-${randomUUID()}`);
    this.now = options.now ?? (() => new Date());
    this.lock = options.lock ?? new InMemoryKeyedLock();
    this.recorder = new RunTraceRecorder({
      runs: options.runs,
      now: this.now,
      onTraceEvent: options.onTraceEvent,
    });
    this.toolRunner = new AgentToolRunner({
      tools: options.tools,
      recorder: this.recorder,
    });
    this.generation = new StructuredGeneration({
      llm: options.llm,
      maxRepairAttempts,
      promptVersion: this.promptVersion,
      recorder: this.recorder,
      onExhausted: (run, error) =>
        this.escalateRun(
          run,
          `Structured output validation failed for task "${error.task}" after ${error.attempts.length} attempt(s)`,
          {
            structuredOutputFailure: {
              task: error.task,
              attempts: error.attempts.length,
              errors: error.errors,
            },
          },
        ),
    });
  }

  async resume(runId: string): Promise<AgentRunResult> {
    return this.lock.runExclusive(`run-resume:${runId}`, () =>
      resumePausedRun(
        {
          pausedRuns: this.options.pausedRuns,
          approvals: this.options.approvals,
          tickets: this.options.tickets,
          tools: this.options.tools,
          recorder: this.recorder,
          toolRunner: this.toolRunner,
          now: this.now,
          escalate: (run, reason, extra = {}) =>
            this.escalateRun(run, reason, extra),
          failPlan: (run, code, message, extra = {}) =>
            this.failPlan(run, code, message, extra),
        },
        runId,
      ),
    );
  }

  async runTicket(ticketId: string): Promise<AgentRunResult> {
    return this.lock.runExclusive(`ticket-run:${ticketId}`, () =>
      this.runTicketInternal(ticketId),
    );
  }

  private async runTicketInternal(ticketId: string): Promise<AgentRunResult> {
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
      usage: createUnavailableUsage(),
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

    const run: ActiveRun = {
      runId,
      ticket,
      trace,
      currentState: 'Triage',
      toolSummaries: [],
    };
    const decisionFacts = createDecisionPolicyFacts();
    const record = (type: TraceEventType, payload: JsonObject) =>
      this.recorder.recordEvent(run, type, payload);
    const moveTo = (to: AgentState, extra: JsonObject = {}) =>
      this.recorder.moveState(run, to, extra);
    const invokeTool = async (
      name: string,
      args: JsonObject,
      phase: ToolPhase,
      approval?: ApprovalRequest,
      idempotencyKey?: string,
    ) => {
      const result = await this.toolRunner.invoke(
        run,
        name,
        args,
        phase,
        approval,
        idempotencyKey,
      );
      recordDecisionPolicyFacts(decisionFacts, name, args, result);
      return result;
    };
    const finalize = (outcome: AgentOutcome) =>
      this.recorder.finalizeRun(run, outcome, startedAtMs);
    const escalateAndFinish = (
      reason: string,
      extra: JsonObject = {},
    ) => this.escalateRun(run, reason, extra);
    const failPlan = (
      code: string,
      message: string,
      extra: JsonObject = {},
    ) => this.failPlan(run, code, message, extra);
    const generate = <T>(
      task: LlmTask,
      context: unknown,
      outputSchema: z.ZodType<T>,
    ) => this.generation.generate(run, task, context, outputSchema);
    const analysisContext: RunAnalysisContext = {
      run,
      ticket,
      board,
      decisionFacts,
      tools: this.options.tools,
      retriever: this.options.retriever,
      maxToolSteps: this.maxToolSteps,
      contextMaxChars: this.options.contextMaxChars,
      contextMaxTokens: this.contextMaxTokens,
      promptVersion: this.promptVersion,
      record,
      moveTo,
      invokeTool,
      generate,
      escalate: escalateAndFinish,
    };
    await record('state_transition', { from: null, to: 'Triage' });

    const triageOutcome = await runTriagePhase(analysisContext);
    if (triageOutcome.kind === 'result') {
      return triageOutcome.result;
    }
    const assessment = triageOutcome.assessment;

    const investigateOutcome = await runInvestigatePhase(
      analysisContext,
      { assessment },
    );
    if (investigateOutcome.kind === 'result') {
      return investigateOutcome.result;
    }
    const { retrievedEvidence, limitReached, toolCallCount } =
      investigateOutcome;

    const diagnoseOutcome = await runDiagnosePhase(analysisContext, {
      assessment,
      retrievedEvidence,
      limitReached,
      toolCallCount,
    });
    if (diagnoseOutcome.kind === 'result') {
      return diagnoseOutcome.result;
    }
    const diagnosis: Diagnosis = diagnoseOutcome.diagnosis;
    return resolveDiagnosis(
      {
        run,
        ticket,
        tools: this.options.tools,
        recorder: this.recorder,
        toolRunner: this.toolRunner,
        tickets: this.options.tickets,
        approvals: this.options.approvals,
        pausedRuns: this.options.pausedRuns,
        approvalIdFactory: this.approvalIdFactory,
        now: this.now,
        startedAtMs,
        record,
        failPlan,
        escalate: escalateAndFinish,
        finalize,
      },
      diagnosis,
      retrievedEvidence,
    );
  }

  private async escalateRun(
    run: ActiveRun,
    reason: string,
    extra: JsonObject = {},
  ): Promise<AgentRunResult> {
    const result = await this.toolRunner.invoke(
      run,
      'escalate',
      { ticketId: run.ticket.id, reason },
      'lifecycle',
    );
    if (!result.ok) {
      await this.recorder.recordEvent(run, 'error', {
        code: 'ESCALATION_FAILED',
        message: result.error ?? result.summary,
      });
    }
    await this.recorder.moveState(run, 'Escalated', { reason, ...extra });
    return this.recorder.finalizeRun(run, 'escalate');
  }

  private async failPlan(
    run: ActiveRun,
    code: string,
    message: string,
    extra: JsonObject = {},
  ): Promise<AgentRunResult> {
    await this.recorder.recordEvent(run, 'error', { code, message });
    return this.escalateRun(run, message, extra);
  }

}
