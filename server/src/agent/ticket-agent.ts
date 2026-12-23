import { randomUUID } from 'node:crypto';
import type { z } from 'zod';
import {
  ApprovalRequestSchema,
  DiagnosisSchema,
  InvestigateDecisionSchema,
  PausedRunSnapshotSchema,
  PROMPT_VERSION,
  RunTraceSchema,
  SCHEMA_VERSION,
  TicketAssessmentSchema,
  TicketSchema,
  TraceEventSchema,
  type AgentOutcome,
  type AgentState,
  type ApprovalRequest,
  type Diagnosis,
  type EvidenceBoard,
  type JsonObject,
  type PausedRunSnapshot,
  type ProposedAction,
  type RetrievedEvidence,
  type RunTrace,
  type Ticket,
  type TicketAssessment,
  type ToolResult,
  type TraceEvent,
  type TraceEventType,
} from '../contracts';
import type { ApprovalStore } from '../approvals';
import {
  createStructuredOutput,
  createUnavailableUsage,
  DEFAULT_MAX_REPAIR_ATTEMPTS,
  mergeTraceUsage,
  StructuredOutputError,
  type LlmClient,
  type LlmTask,
  type StructuredOutputEvent,
} from '../llm';
import {
  buildRetrievalQuery,
  type Retriever,
} from '../rag';
import type { PausedRunStore, RunStore } from '../runs';
import type { TicketStore } from '../tickets';
import { InMemoryKeyedLock, type KeyedLock } from '../concurrency';
import type {
  ToolPhase,
  ToolRegistry,
} from '../tools';
import { AgentResumeError } from './agent-errors';
import { validateDiagnosisCitations } from './citation-validator';
import {
  applyDeterministicDecisionPolicy,
  createDecisionPolicyFacts,
  recordDecisionPolicyFacts,
} from './decision-policy';
import {
  buildAgentContext,
  DEFAULT_CONTEXT_MAX_TOKENS,
  type ToolSummary,
} from './context-builder';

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

export interface AgentRunResult {
  runId: string;
  ticketId: string;
  state: AgentState;
  outcome: AgentOutcome;
  trace: RunTrace;
  pendingApprovalId?: string;
}

interface ActiveRun {
  runId: string;
  ticket: Ticket;
  trace: RunTrace;
  currentState: AgentState;
  toolSummaries: ToolSummary[];
}

type StructuredCallOutcome<T> =
  | { ok: true; output: T }
  | { ok: false; result: AgentRunResult };

interface VerificationOutcome {
  passed: boolean;
  verifyTool: string;
  expected: JsonObject;
  actual: JsonObject;
  reason: string;
}

interface UserToolData {
  found?: boolean;
  user?: {
    locked?: boolean;
    accountStatus?: string;
    permissions?: string[];
  };
}

interface DeviceToolData {
  found?: boolean;
  device?: {
    installedSoftware?: string[];
  };
}

function asString(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

export class TicketAgent {
  private readonly maxToolSteps: number;
  private readonly maxRepairAttempts: number;
  private readonly contextMaxTokens: number;
  private readonly promptVersion: string;
  private readonly runIdFactory: () => string;
  private readonly approvalIdFactory: () => string;
  private readonly now: () => Date;
  private readonly lock: KeyedLock;

  constructor(private readonly options: TicketAgentOptions) {
    this.maxToolSteps = options.maxToolSteps ?? 6;
    if (!Number.isInteger(this.maxToolSteps) || this.maxToolSteps < 1) {
      throw new Error('maxToolSteps must be a positive integer');
    }
    this.maxRepairAttempts =
      options.maxRepairAttempts ?? DEFAULT_MAX_REPAIR_ATTEMPTS;
    if (
      !Number.isInteger(this.maxRepairAttempts) ||
      this.maxRepairAttempts < 0
    ) {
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
  }

  async resume(runId: string): Promise<AgentRunResult> {
    return this.lock.runExclusive(`run-resume:${runId}`, () =>
      this.resumeInternal(runId),
    );
  }

  private async resumeInternal(runId: string): Promise<AgentRunResult> {
    const snapshot = await this.options.pausedRuns.get(runId);
    if (!snapshot) {
      throw new AgentResumeError(
        'RUN_NOT_PAUSED',
        `Run ${runId} is not awaiting approval`,
      );
    }
    const approval = await this.options.approvals.get(snapshot.approvalId);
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
    const ticket = await this.options.tickets.get(snapshot.ticketId);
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
      currentState: this.deriveCurrentState(trace),
      toolSummaries: [],
    };
    const result = await this.resumeFromSnapshot(run, snapshot, approval);
    await this.options.pausedRuns.delete(runId);
    return result;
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
    const toolSummaries = run.toolSummaries;
    const decisionFacts = createDecisionPolicyFacts();
    let toolCallCount = 0;
    const record = (type: TraceEventType, payload: JsonObject) =>
      this.recordEvent(run, type, payload);
    const moveTo = (to: AgentState, extra: JsonObject = {}) =>
      this.moveState(run, to, extra);
    const invokeTool = async (
      name: string,
      args: JsonObject,
      phase: ToolPhase,
      approval?: ApprovalRequest,
      idempotencyKey?: string,
    ) => {
      const result = await this.invokeTool(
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
      this.finalizeRun(run, outcome, startedAtMs);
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
    ) => this.generate(run, task, context, outputSchema);
    await record('state_transition', { from: null, to: 'Triage' });

    const triageContext = buildAgentContext({
      state: 'Triage',
      task: 'triage',
      ticket,
      evidenceBoard: board,
      retrievedEvidence: [],
      toolSummaries: [],
      allowedTools: [],
      maxChars: this.options.contextMaxChars,
      maxTokens: this.contextMaxTokens,
      promptVersion: this.promptVersion,
    });
    const triageResult = await generate(
      'triage',
      triageContext,
      TicketAssessmentSchema,
    );
    if (!triageResult.ok) {
      return triageResult.result;
    }
    const assessment: TicketAssessment = triageResult.output;
    board.openQuestions = assessment.missingInfo.map(
      (field) => `Missing required information: ${field}`,
    );

    if (assessment.category === 'out_of_scope') {
      return escalateAndFinish('Out-of-scope ticket requires human handling.', {
        assessment,
      });
    }

    await moveTo('Investigate', { assessment });

    const retrievalQuery = buildRetrievalQuery(ticket, assessment);
    const retrievedEvidence: RetrievedEvidence[] =
      await this.options.retriever.retrieve(retrievalQuery);
    await record('retrieval', {
      query: retrievalQuery,
      results: retrievedEvidence,
    });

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

      const investigateContext = buildAgentContext({
        state: 'Investigate',
        task: 'investigate',
        ticket,
        assessment,
        evidenceBoard: board,
        retrievedEvidence,
        toolSummaries,
        allowedTools: this.options.tools
          .listForPhase('Investigate')
          .map((tool) => ({
            name: tool.name,
            description: tool.description,
          })),
        maxChars: this.options.contextMaxChars,
        maxTokens: this.contextMaxTokens,
        promptVersion: this.promptVersion,
      });
      const investigateResult = await generate(
        'investigate',
        investigateContext,
        InvestigateDecisionSchema,
      );
      if (!investigateResult.ok) {
        return investigateResult.result;
      }
      const decision = investigateResult.output;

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

    const diagnoseContext = buildAgentContext({
      state: 'Diagnose',
      task: 'diagnose',
      ticket,
      assessment,
      evidenceBoard: board,
      retrievedEvidence,
      toolSummaries,
      allowedTools: [],
      maxChars: this.options.contextMaxChars,
      maxTokens: this.contextMaxTokens,
      promptVersion: this.promptVersion,
    });
    const diagnosisResult = await generate(
      'diagnose',
      diagnoseContext,
      DiagnosisSchema,
    );
    if (!diagnosisResult.ok) {
      return diagnosisResult.result;
    }
    const hadToolError = run.trace.events.some(
      (event) =>
        event.type === 'error' ||
        (event.type === 'tool_result' && event.payload.ok === false),
    );
    const policyResult = applyDeterministicDecisionPolicy({
      ticket,
      assessment,
      diagnosis: diagnosisResult.output,
      retrievedEvidence,
      facts: decisionFacts,
      hadToolError,
      limitReached,
    });
    const diagnosis: Diagnosis = policyResult.diagnosis;
    await record('diagnosis', {
      diagnosis,
      limitReached,
      ...(policyResult.rule ? { policyRule: policyResult.rule } : {}),
    });

    const citationResult = validateDiagnosisCitations(
      diagnosis.evidenceRefs,
      retrievedEvidence,
      diagnosis.outcome,
    );
    if (citationResult.invalidRefs.length > 0) {
      await record('error', {
        code: 'INVALID_EVIDENCE_REFS',
        message: 'Diagnosis cited evidence outside current retrieval results',
        invalidRefs: citationResult.invalidRefs,
      });
      return escalateAndFinish(
        'Diagnosis cited evidence outside current retrieval results',
        { diagnosis },
      );
    }

    if (diagnosis.outcome === 'escalate') {
      return escalateAndFinish(diagnosis.summary, { diagnosis });
    }

    if (citationResult.insufficientEvidence) {
      await record('error', {
        code: 'INSUFFICIENT_EVIDENCE',
        message: 'No sufficient retrieved evidence to resolve ticket',
      });
      return escalateAndFinish(
        'Insufficient retrieved evidence to resolve ticket',
        { diagnosis },
      );
    }

    const proposedAction: ProposedAction | undefined =
      diagnosis.proposedAction;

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
        const parsedArgs = tool.argsSchema.safeParse(proposedAction.args);
        if (!parsedArgs.success) {
          const issues = parsedArgs.error.issues
            .map((issue) =>
              issue.path.length > 0
                ? `${issue.path.join('.')}: ${issue.message}`
                : issue.message,
            )
            .join('; ');
          return failPlan(
            'INVALID_PROPOSED_ACTION_ARGS',
            `Proposed action ${tool.name} has invalid arguments: ${issues}`,
            { diagnosis },
          );
        }
        const normalizedArgs = parsedArgs.data as JsonObject;
        const approvalRequest = ApprovalRequestSchema.parse({
          schemaVersion: SCHEMA_VERSION,
          id: this.approvalIdFactory(),
          runId,
          ticketId: ticket.id,
          tool: tool.name,
          args: normalizedArgs,
          summary: proposedAction.rationale || diagnosis.summary,
          risk: tool.risk,
          status: 'pending',
          requestedAt: this.now().toISOString(),
        });
        await this.options.approvals.save(approvalRequest);
        await this.options.tickets.save(
          TicketSchema.parse({
            ...ticket,
            status: 'awaiting_approval',
            updatedAt: this.now().toISOString(),
          }),
        );

        await moveTo('AwaitApproval', {
          diagnosis,
          approvalId: approvalRequest.id,
          proposedAction: {
            tool: tool.name,
            args: normalizedArgs,
          },
        });
        await record('approval_requested', {
          approvalId: approvalRequest.id,
          tool: tool.name,
          args: normalizedArgs,
          summary: approvalRequest.summary,
          risk: tool.risk,
        });

        const pausedRun: AgentRunResult = await finalize(
          'awaiting_approval',
        );
        const snapshot = PausedRunSnapshotSchema.parse({
          schemaVersion: SCHEMA_VERSION,
          runId,
          ticketId: ticket.id,
          approvalId: approvalRequest.id,
          tool: tool.name,
          args: normalizedArgs,
          diagnosis,
          trace: pausedRun.trace,
          pausedAt: this.now().toISOString(),
        });
        await this.options.pausedRuns.save(snapshot);
        return {
          ...pausedRun,
          pendingApprovalId: approvalRequest.id,
        };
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
    }

    const proposedNote = proposedAction?.args.note;
    const actionArgs: JsonObject = {
      ticketId: ticket.id,
      status: 'closed',
      note:
        typeof proposedNote === 'string' && proposedNote.length > 0
          ? proposedNote
          : diagnosis.summary,
    };

    await moveTo('Act', {
      diagnosis,
      action: { tool: 'update_ticket', args: actionArgs },
      approvalSkipped: true,
      approvalSkipReason: 'no_high_risk_action',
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
      return escalateAndFinish(
        `update_ticket failed: ${actionResult.error ?? actionResult.summary}`,
        { diagnosis },
      );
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

  private deriveCurrentState(trace: RunTrace): AgentState {
    let state: AgentState | undefined;
    for (const event of trace.events) {
      if (event.type === 'state_transition' && event.state) {
        state = event.state;
      }
    }
    return state ?? 'AwaitApproval';
  }

  private traceTerminalState(
    trace: RunTrace,
  ): 'Closed' | 'Escalated' | null {
    let terminal: 'Closed' | 'Escalated' | null = null;
    for (const event of trace.events) {
      if (
        event.type === 'state_transition' &&
        (event.state === 'Closed' || event.state === 'Escalated')
      ) {
        terminal = event.state;
      }
    }
    return terminal;
  }

  private traceHasApprovalDecision(
    trace: RunTrace,
    approvalId: string,
  ): boolean {
    return trace.events.some(
      (event) =>
        event.type === 'approval_decision' &&
        event.payload.approvalId === approvalId,
    );
  }

  private traceHasSuccessfulAction(
    trace: RunTrace,
    approvalId: string,
  ): boolean {
    return trace.events.some(
      (event) =>
        event.type === 'action_executed' &&
        event.payload.approvalId === approvalId &&
        event.payload.ok === true,
    );
  }

  private traceHasPassedVerification(
    trace: RunTrace,
    approvalId: string,
  ): boolean {
    return trace.events.some(
      (event) =>
        event.type === 'verification' &&
        event.payload.approvalId === approvalId &&
        event.payload.passed === true,
    );
  }

  private async recordEvent(
    run: ActiveRun,
    type: TraceEventType,
    payload: JsonObject,
  ): Promise<void> {
    const event = TraceEventSchema.parse({
      schemaVersion: SCHEMA_VERSION,
      seq: run.trace.events.length + 1,
      at: this.now().toISOString(),
      type,
      state: run.currentState,
      payload,
    });
    run.trace.events.push(event);
    await this.options.runs.save(run.trace);
    try {
      this.options.onTraceEvent?.({
        runId: run.runId,
        ticketId: run.ticket.id,
        trace: structuredClone(run.trace),
        event: structuredClone(event),
      });
    } catch {
      // Observability hooks must never break the core agent run.
    }
  }

  private async moveState(
    run: ActiveRun,
    to: AgentState,
    extra: JsonObject = {},
  ): Promise<void> {
    const from = run.currentState;
    run.currentState = to;
    await this.recordEvent(run, 'state_transition', {
      from,
      to,
      ...extra,
    });
  }

  private async invokeTool(
    run: ActiveRun,
    name: string,
    args: JsonObject,
    phase: ToolPhase,
    approval?: ApprovalRequest,
    idempotencyKey?: string,
  ): Promise<ToolResult> {
    const callPayload: JsonObject = { tool: name, args };
    if (approval) {
      callPayload.approvalId = approval.id;
    }
    if (idempotencyKey) {
      callPayload.idempotencyKey = idempotencyKey;
    }
    await this.recordEvent(run, 'tool_call', callPayload);
    const result = await this.options.tools.invoke(name, args, {
      phase,
      approval,
      idempotencyKey,
    });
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
    if (result.approvalId !== undefined) {
      payload.approvalId = result.approvalId;
    }
    if (result.idempotencyKey !== undefined) {
      payload.idempotencyKey = result.idempotencyKey;
    }
    await this.recordEvent(run, 'tool_result', payload);
    const summaryEntry: ToolSummary = {
      tool: result.tool,
      summary: result.summary,
      ok: result.ok,
    };
    if (result.errorCode !== undefined) {
      summaryEntry.errorCode = result.errorCode;
    }
    run.toolSummaries.push(summaryEntry);
    return result;
  }

  private async finalizeRun(
    run: ActiveRun,
    outcome: AgentOutcome,
    startedAtMs?: number,
  ): Promise<AgentRunResult> {
    run.trace.endedAt = this.now().toISOString();
    if (startedAtMs !== undefined) {
      run.trace.latencyMs = Math.max(
        0,
        Math.round(performance.now() - startedAtMs),
      );
    } else {
      const startedAt = Date.parse(run.trace.startedAt);
      run.trace.latencyMs = Number.isFinite(startedAt)
        ? Math.max(0, this.now().getTime() - startedAt)
        : 0;
    }
    await this.options.runs.save(run.trace);
    return {
      runId: run.runId,
      ticketId: run.ticket.id,
      state: run.currentState,
      outcome,
      trace: structuredClone(run.trace),
    };
  }

  private async escalateRun(
    run: ActiveRun,
    reason: string,
    extra: JsonObject = {},
  ): Promise<AgentRunResult> {
    const result = await this.invokeTool(
      run,
      'escalate',
      { ticketId: run.ticket.id, reason },
      'lifecycle',
    );
    if (!result.ok) {
      await this.recordEvent(run, 'error', {
        code: 'ESCALATION_FAILED',
        message: result.error ?? result.summary,
      });
    }
    await this.moveState(run, 'Escalated', { reason, ...extra });
    return this.finalizeRun(run, 'escalate');
  }

  private async failPlan(
    run: ActiveRun,
    code: string,
    message: string,
    extra: JsonObject = {},
  ): Promise<AgentRunResult> {
    await this.recordEvent(run, 'error', { code, message });
    return this.escalateRun(run, message, extra);
  }

  private async generate<T>(
    run: ActiveRun,
    task: LlmTask,
    context: unknown,
    outputSchema: z.ZodType<T>,
  ): Promise<StructuredCallOutcome<T>> {
    const structured = createStructuredOutput(this.options.llm, {
      maxRepairAttempts: this.maxRepairAttempts,
      onEvent: async (event: StructuredOutputEvent) => {
        const payload: JsonObject = {
          phase: event.type,
          task: event.task,
          attempt: event.attempt,
          maxAttempts: event.maxAttempts,
          errors: event.errors,
          promptVersion: this.promptVersion,
          schemaVersion: SCHEMA_VERSION,
        };
        if (event.willRetry !== undefined) {
          payload.willRetry = event.willRetry;
        }
        await this.recordEvent(run, 'structured_output', payload);
      },
    });
    try {
      const result = await structured({
        task,
        promptVersion: this.promptVersion,
        schemaVersion: SCHEMA_VERSION,
        context,
        outputSchema,
      });
      run.trace.usage = mergeTraceUsage(run.trace.usage, result.usage);
      await this.recordEvent(run, 'llm_call', {
        task,
        model: result.model,
        promptVersion: result.promptVersion,
        schemaVersion: result.schemaVersion,
        attempts: result.attempts.length,
        repaired: result.repaired,
        usage: result.usage,
        latencyMs: result.latencyMs,
      });
      return { ok: true, output: result.output };
    } catch (error) {
      if (error instanceof StructuredOutputError) {
        run.trace.usage = mergeTraceUsage(run.trace.usage, error.usage);
        await this.recordEvent(run, 'error', {
          code: 'STRUCTURED_OUTPUT_EXHAUSTED',
          task: error.task,
          attempts: error.attempts.length,
          maxAttempts: 1 + this.maxRepairAttempts,
          errors: error.errors,
        });
        const result = await this.escalateRun(
          run,
          `Structured output validation failed for task "${error.task}" after ${error.attempts.length} attempt(s)`,
          {
            structuredOutputFailure: {
              task: error.task,
              attempts: error.attempts.length,
              errors: error.errors,
            },
          },
        );
        return { ok: false, result };
      }
      throw error;
    }
  }

  private async verifyApprovedAction(
    run: ActiveRun,
    toolName: string,
    args: JsonObject,
  ): Promise<VerificationOutcome> {
    if (toolName === 'unlock_account') {
      const expected: JsonObject = {
        locked: false,
        accountStatus: 'active',
      };
      const result = await this.invokeTool(
        run,
        'get_user',
        { userId: asString(args.userId) },
        'Verify',
      );
      if (!result.ok) {
        return {
          passed: false,
          verifyTool: 'get_user',
          expected,
          actual: { errorCode: result.errorCode ?? 'TOOL_FAILED' },
          reason: `Verification tool get_user failed: ${result.summary}`,
        };
      }
      const data = (result.data ?? {}) as UserToolData;
      const user = data.user;
      const passed =
        data.found === true &&
        user?.locked === false &&
        user?.accountStatus === 'active';
      return {
        passed,
        verifyTool: 'get_user',
        expected,
        actual: {
          found: data.found === true,
          locked: user?.locked ?? null,
          accountStatus: user?.accountStatus ?? null,
        },
        reason: passed
          ? 'Verified account is unlocked and active'
          : 'Verification failed for unlock_account: expected locked=false and accountStatus=active',
      };
    }

    if (toolName === 'install_software') {
      const softwareId = asString(args.softwareId);
      const expected: JsonObject = {
        installedSoftwareIncludes: softwareId,
      };
      const result = await this.invokeTool(
        run,
        'get_device',
        {
          userId: asString(args.userId),
          deviceId: asString(args.deviceId),
        },
        'Verify',
      );
      if (!result.ok) {
        return {
          passed: false,
          verifyTool: 'get_device',
          expected,
          actual: { errorCode: result.errorCode ?? 'TOOL_FAILED' },
          reason: `Verification tool get_device failed: ${result.summary}`,
        };
      }
      const data = (result.data ?? {}) as DeviceToolData;
      const installed = data.device?.installedSoftware ?? [];
      const passed = data.found === true && installed.includes(softwareId);
      return {
        passed,
        verifyTool: 'get_device',
        expected,
        actual: {
          found: data.found === true,
          installedSoftware: installed,
        },
        reason: passed
          ? `Verified software ${softwareId} is installed`
          : `Verification failed for install_software: software ${softwareId} not found on device`,
      };
    }

    if (toolName === 'grant_permission') {
      const permission = `${asString(args.system)}:${asString(
        args.permission,
      )}`;
      const expected: JsonObject = { permission };
      const result = await this.invokeTool(
        run,
        'get_user',
        { userId: asString(args.userId) },
        'Verify',
      );
      if (!result.ok) {
        return {
          passed: false,
          verifyTool: 'get_user',
          expected,
          actual: { errorCode: result.errorCode ?? 'TOOL_FAILED' },
          reason: `Verification tool get_user failed: ${result.summary}`,
        };
      }
      const data = (result.data ?? {}) as UserToolData;
      const permissions = data.user?.permissions ?? [];
      const passed = data.found === true && permissions.includes(permission);
      return {
        passed,
        verifyTool: 'get_user',
        expected,
        actual: {
          found: data.found === true,
          permissions,
        },
        reason: passed
          ? `Verified permission ${permission} is granted`
          : `Verification failed for grant_permission: permission ${permission} not found`,
      };
    }

    return {
      passed: false,
      verifyTool: 'none',
      expected: {},
      actual: {},
      reason: `No verification strategy for tool ${toolName}`,
    };
  }

  private async resumeFromSnapshot(
    run: ActiveRun,
    snapshot: PausedRunSnapshot,
    approval: ApprovalRequest,
  ): Promise<AgentRunResult> {
    const terminal = this.traceTerminalState(run.trace);
    if (terminal) {
      run.currentState = terminal;
      return this.finalizeRun(
        run,
        terminal === 'Closed' ? 'resolved' : 'escalate',
      );
    }

    if (!this.traceHasApprovalDecision(run.trace, approval.id)) {
      const decisionPayload: JsonObject = {
        approvalId: approval.id,
        decision: approval.status,
        decidedBy: approval.decidedBy ?? 'unknown',
        decidedAt: approval.decidedAt ?? this.now().toISOString(),
        args: approval.args,
        modified: approval.modified === true,
      };
      if (approval.reason !== undefined) {
        decisionPayload.reason = approval.reason;
      }
      await this.recordEvent(run, 'approval_decision', decisionPayload);
    }

    if (approval.status === 'rejected') {
      const rejectedReason = `Approval rejected by ${
        approval.decidedBy ?? 'unknown'
      }${approval.reason ? `: ${approval.reason}` : ''}`;
      return this.escalateRun(run, rejectedReason, {
        diagnosis: snapshot.diagnosis,
        approvalId: approval.id,
      });
    }

    if (approval.tool !== snapshot.tool) {
      throw new Error(
        `Approval tool mismatch: approval=${approval.tool}, snapshot=${snapshot.tool}`,
      );
    }
    const tool = this.options.tools.get(approval.tool);
    if (!tool) {
      return this.failPlan(
        run,
        'UNKNOWN_APPROVED_TOOL',
        `Approved tool is not registered: ${approval.tool}`,
        { diagnosis: snapshot.diagnosis, approvalId: approval.id },
      );
    }

    const actionArgs = approval.args;
    const action = { tool: tool.name, args: actionArgs };
    if (!this.traceHasSuccessfulAction(run.trace, approval.id)) {
      if (run.currentState !== 'Act') {
        await this.moveState(run, 'Act', {
          diagnosis: snapshot.diagnosis,
          action,
          approvalId: approval.id,
        });
      }
      const idempotencyKey = `${run.runId}:${approval.id}:${tool.name}`;
      const actionResult = await this.invokeTool(
        run,
        tool.name,
        actionArgs,
        'Act',
        approval,
        idempotencyKey,
      );
      const actionPayload: JsonObject = {
        tool: tool.name,
        args: actionArgs,
        ok: actionResult.ok,
        summary: actionResult.summary,
        approvalId: approval.id,
        idempotencyKey,
      };
      if (actionResult.errorCode !== undefined) {
        actionPayload.errorCode = actionResult.errorCode;
      }
      await this.recordEvent(run, 'action_executed', actionPayload);
      if (!actionResult.ok) {
        return this.escalateRun(
          run,
          `Approved action ${tool.name} failed: ${
            actionResult.error ?? actionResult.summary
          }`,
          { diagnosis: snapshot.diagnosis, approvalId: approval.id },
        );
      }
    }

    if (run.currentState !== 'Verify') {
      await this.moveState(run, 'Verify', {
        approvalId: approval.id,
        action,
      });
    }
    if (!this.traceHasPassedVerification(run.trace, approval.id)) {
      const verification = await this.verifyApprovedAction(
        run,
        tool.name,
        actionArgs,
      );
      await this.recordEvent(run, 'verification', {
        passed: verification.passed,
        verifyTool: verification.verifyTool,
        expected: verification.expected,
        actual: verification.actual,
        approvalId: approval.id,
      });
      if (!verification.passed) {
        return this.escalateRun(run, verification.reason, {
          diagnosis: snapshot.diagnosis,
          approvalId: approval.id,
          verificationPassed: false,
        });
      }
    }

    const closeResult = await this.invokeTool(
      run,
      'update_ticket',
      {
        ticketId: run.ticket.id,
        status: 'closed',
        note: snapshot.diagnosis.summary,
      },
      'lifecycle',
    );
    if (!closeResult.ok) {
      return this.escalateRun(
        run,
        `Failed to update ticket after verification: ${
          closeResult.error ?? closeResult.summary
        }`,
        {
          diagnosis: snapshot.diagnosis,
          approvalId: approval.id,
          verificationPassed: true,
        },
      );
    }

    if (run.currentState !== 'Closed') {
      await this.moveState(run, 'Closed', {
        outcome: 'resolved',
        approvalId: approval.id,
      });
    }
    return this.finalizeRun(run, 'resolved');
  }
}
