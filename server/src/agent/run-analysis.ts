import type { z } from 'zod';
import {
  DiagnosisSchema,
  InvestigateDecisionSchema,
  TicketAssessmentSchema,
  type AgentState,
  type ApprovalRequest,
  type Diagnosis,
  type EvidenceBoard,
  type JsonObject,
  type RetrievedEvidence,
  type Ticket,
  type TicketAssessment,
  type ToolResult,
  type TraceEventType,
} from '../contracts';
import type { LlmTask } from '../llm';
import {
  buildRetrievalQuery,
  type Retriever,
} from '../rag';
import type { ToolPhase, ToolRegistry } from '../tools';
import { buildAgentContext } from './context-builder';
import {
  applyDeterministicDecisionPolicy,
  type DecisionPolicyFacts,
} from './decision-policy';
import type {
  ActiveRun,
  AgentRunResult,
  StructuredCallOutcome,
} from './run-types';

export interface RunAnalysisContext {
  run: ActiveRun;
  ticket: Ticket;
  board: EvidenceBoard;
  decisionFacts: DecisionPolicyFacts;
  tools: ToolRegistry;
  retriever: Retriever;
  maxToolSteps: number;
  contextMaxChars?: number;
  contextMaxTokens: number;
  promptVersion: string;
  record: (
    type: TraceEventType,
    payload: JsonObject,
  ) => Promise<void>;
  moveTo: (
    to: AgentState,
    extra?: JsonObject,
  ) => Promise<void>;
  invokeTool: (
    name: string,
    args: JsonObject,
    phase: ToolPhase,
    approval?: ApprovalRequest,
    idempotencyKey?: string,
  ) => Promise<ToolResult>;
  generate: <T>(
    task: LlmTask,
    context: unknown,
    outputSchema: z.ZodType<T>,
  ) => Promise<StructuredCallOutcome<T>>;
  escalate: (
    reason: string,
    extra?: JsonObject,
  ) => Promise<AgentRunResult>;
}

export type TriagePhaseOutcome =
  | { kind: 'result'; result: AgentRunResult }
  | { kind: 'assessment'; assessment: TicketAssessment };

export async function runTriagePhase(
  context: RunAnalysisContext,
): Promise<TriagePhaseOutcome> {
  const triageContext = buildAgentContext({
    state: 'Triage',
    task: 'triage',
    ticket: context.ticket,
    evidenceBoard: context.board,
    retrievedEvidence: [],
    toolSummaries: [],
    allowedTools: [],
    maxChars: context.contextMaxChars,
    maxTokens: context.contextMaxTokens,
    promptVersion: context.promptVersion,
  });
  const triageResult = await context.generate(
    'triage',
    triageContext,
    TicketAssessmentSchema,
  );
  if (!triageResult.ok) {
    return { kind: 'result', result: triageResult.result };
  }
  const assessment: TicketAssessment = triageResult.output;
  context.board.openQuestions = assessment.missingInfo.map(
    (field) => `Missing required information: ${field}`,
  );

  if (assessment.category === 'out_of_scope') {
    return {
      kind: 'result',
      result: await context.escalate(
        'Out-of-scope ticket requires human handling.',
        { assessment },
      ),
    };
  }
  return { kind: 'assessment', assessment };
}

export interface InvestigatePhaseInput {
  assessment: TicketAssessment;
}

export type InvestigatePhaseOutcome =
  | { kind: 'result'; result: AgentRunResult }
  | {
      kind: 'continue';
      retrievedEvidence: RetrievedEvidence[];
      limitReached: boolean;
      toolCallCount: number;
    };

export async function runInvestigatePhase(
  context: RunAnalysisContext,
  input: InvestigatePhaseInput,
): Promise<InvestigatePhaseOutcome> {
  await context.moveTo('Investigate', { assessment: input.assessment });

  const retrievalQuery = buildRetrievalQuery(
    context.ticket,
    input.assessment,
  );
  const retrievedEvidence: RetrievedEvidence[] =
    await context.retriever.retrieve(retrievalQuery);
  await context.record('retrieval', {
    query: retrievalQuery,
    results: retrievedEvidence,
  });

  let toolCallCount = 0;
  let limitReached = false;
  for (;;) {
    if (toolCallCount >= context.maxToolSteps) {
      limitReached = true;
      await context.record('error', {
        code: 'TOOL_STEP_LIMIT_REACHED',
        message: `Reached max tool steps (${context.maxToolSteps})`,
        maxToolSteps: context.maxToolSteps,
        toolCallCount,
      });
      break;
    }

    const investigateContext = buildAgentContext({
      state: 'Investigate',
      task: 'investigate',
      ticket: context.ticket,
      assessment: input.assessment,
      evidenceBoard: context.board,
      retrievedEvidence,
      toolSummaries: context.run.toolSummaries,
      allowedTools: context.tools
        .listForPhase('Investigate')
        .map((tool) => ({
          name: tool.name,
          description: tool.description,
        })),
      maxChars: context.contextMaxChars,
      maxTokens: context.contextMaxTokens,
      promptVersion: context.promptVersion,
    });
    const investigateResult = await context.generate(
      'investigate',
      investigateContext,
      InvestigateDecisionSchema,
    );
    if (!investigateResult.ok) {
      return { kind: 'result', result: investigateResult.result };
    }
    const decision = investigateResult.output;

    if (decision.type === 'finish') {
      break;
    }

    toolCallCount += 1;
    const result = await context.invokeTool(
      decision.tool,
      decision.args,
      'Investigate',
    );
    if (result.ok) {
      context.board.confirmedFacts.push({
        fact: `${decision.tool} summary`,
        value: result.summary,
        source: { type: 'tool', id: decision.tool },
        confidence: 1,
      });
    }

    if (toolCallCount >= context.maxToolSteps) {
      limitReached = true;
      await context.record('error', {
        code: 'TOOL_STEP_LIMIT_REACHED',
        message: `Reached max tool steps (${context.maxToolSteps})`,
        maxToolSteps: context.maxToolSteps,
        toolCallCount,
      });
      break;
    }
  }

  return {
    kind: 'continue',
    retrievedEvidence,
    limitReached,
    toolCallCount,
  };
}

export interface DiagnosePhaseInput {
  assessment: TicketAssessment;
  retrievedEvidence: RetrievedEvidence[];
  limitReached: boolean;
  toolCallCount: number;
}

export type DiagnosePhaseOutcome =
  | { kind: 'result'; result: AgentRunResult }
  | { kind: 'diagnosis'; diagnosis: Diagnosis };

export async function runDiagnosePhase(
  context: RunAnalysisContext,
  input: DiagnosePhaseInput,
): Promise<DiagnosePhaseOutcome> {
  await context.moveTo('Diagnose', {
    toolCallCount: input.toolCallCount,
    limitReached: input.limitReached,
  });

  const diagnoseContext = buildAgentContext({
    state: 'Diagnose',
    task: 'diagnose',
    ticket: context.ticket,
    assessment: input.assessment,
    evidenceBoard: context.board,
    retrievedEvidence: input.retrievedEvidence,
    toolSummaries: context.run.toolSummaries,
    allowedTools: [],
    maxChars: context.contextMaxChars,
    maxTokens: context.contextMaxTokens,
    promptVersion: context.promptVersion,
  });
  const diagnosisResult = await context.generate(
    'diagnose',
    diagnoseContext,
    DiagnosisSchema,
  );
  if (!diagnosisResult.ok) {
    return { kind: 'result', result: diagnosisResult.result };
  }
  const hadToolError = context.run.trace.events.some(
    (event) =>
      event.type === 'error' ||
      (event.type === 'tool_result' && event.payload.ok === false),
  );
  const policyResult = applyDeterministicDecisionPolicy({
    ticket: context.ticket,
    assessment: input.assessment,
    diagnosis: diagnosisResult.output,
    retrievedEvidence: input.retrievedEvidence,
    facts: context.decisionFacts,
    hadToolError,
    limitReached: input.limitReached,
  });
  const diagnosis: Diagnosis = policyResult.diagnosis;
  await context.record('diagnosis', {
    diagnosis,
    limitReached: input.limitReached,
    ...(policyResult.rule ? { policyRule: policyResult.rule } : {}),
  });
  return { kind: 'diagnosis', diagnosis };
}
