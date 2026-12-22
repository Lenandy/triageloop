import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  PROMPT_VERSION,
  SCHEMA_VERSION,
  type RetrievedEvidence,
  type RunTrace,
} from '../contracts';
import {
  InMemoryPausedRunStore,
  JsonApprovalStore,
  JsonRunStore,
  JsonSandboxStore,
  JsonTicketStore,
  getDefaultDocsDir,
  getDefaultSeedDir,
  loadSandboxDocs,
  resetRuntimeData,
} from '../infra';
import {
  FakeLlm,
  type FakeLlmScript,
  type FakeLlmScriptStep,
} from '../llm';
import {
  LexicalRetriever,
  type KnowledgeChunk,
} from '../rag';
import {
  createBuiltinTools,
  ToolRegistry,
} from '../tools';
import { formatEvidenceRef } from './citation-validator';
import { TicketAgent, type AgentRunResult } from './ticket-agent';

const NOW = '2026-12-17T02:00:00.000Z';

const VALID_VPN_ASSESSMENT = {
  schemaVersion: SCHEMA_VERSION,
  category: 'vpn_issue',
  priority: 'P3',
  userId: 'U1005',
  deviceId: 'D-1005',
  missingInfo: [],
  summary: 'VPN 连接失败，需要排查服务与设备',
};

const VALID_OUT_OF_SCOPE_ASSESSMENT = {
  schemaVersion: SCHEMA_VERSION,
  category: 'out_of_scope',
  priority: 'P4',
  missingInfo: [],
  summary: '订机票不属于内部 IT 服务台范围',
};

describe('TicketAgent structured output repair and escalation', () => {
  let tempRoot: string;
  let runtimeDir: string;
  let seedDir: string;
  let sandbox: JsonSandboxStore;
  let tickets: JsonTicketStore;
  let approvals: JsonApprovalStore;
  let runs: JsonRunStore;
  let registry: ToolRegistry;
  let retriever: LexicalRetriever;
  let docChunks: KnowledgeChunk[];

  beforeAll(async () => {
    docChunks = await loadSandboxDocs(getDefaultDocsDir());
  });

  beforeEach(async () => {
    tempRoot = await mkdtemp(join(tmpdir(), 'triageloop-structured-'));
    runtimeDir = join(tempRoot, 'runtime');
    seedDir = getDefaultSeedDir();
    await resetRuntimeData({ runtimeDir, seedDir });
    sandbox = new JsonSandboxStore({ runtimeDir, seedDir });
    tickets = new JsonTicketStore({ runtimeDir, seedDir });
    approvals = new JsonApprovalStore({ runtimeDir });
    runs = new JsonRunStore({ runtimeDir });
    registry = new ToolRegistry(createBuiltinTools({ sandbox, tickets }));
    retriever = new LexicalRetriever(docChunks);
  });

  afterEach(async () => {
    await rm(tempRoot, { recursive: true, force: true });
  });

  function runAgent(
    script: FakeLlmScript,
    options: { maxRepairAttempts?: number; runId?: string } = {},
  ): TicketAgent {
    return new TicketAgent({
      llm: new FakeLlm(script),
      tools: registry,
      tickets,
      approvals,
      runs,
      pausedRuns: new InMemoryPausedRunStore(),
      retriever,
      maxRepairAttempts: options.maxRepairAttempts,
      runIdFactory: () => options.runId ?? 'run-structured',
      now: () => new Date(NOW),
    });
  }

  function transitionStates(trace: RunTrace): Array<string | undefined> {
    return trace.events
      .filter((event) => event.type === 'state_transition')
      .map((event) => event.state);
  }

  function structuredPhases(trace: RunTrace): string[] {
    return trace.events
      .filter((event) => event.type === 'structured_output')
      .map((event) => String(event.payload.phase));
  }

  it('recovers in Triage after receiving validation errors in repair context', async () => {
    const triageSecond: FakeLlmScriptStep = (request) => {
      const context = request.context as {
        repair?: { attempt: number; previousErrors: string[] };
      };
      expect(context.repair?.attempt).toBe(2);
      expect(context.repair?.previousErrors.join(' ')).toContain('category');
      return VALID_OUT_OF_SCOPE_ASSESSMENT;
    };
    const agent = runAgent({
      triage: [
        { schemaVersion: SCHEMA_VERSION, category: 'not_a_category' },
        triageSecond,
      ],
    });

    const result = await agent.runTicket('T-2004');

    expect(result.outcome).toBe('escalate');
    expect(result.state).toBe('Escalated');
    expect(structuredPhases(result.trace)).toEqual([
      'validation_failed',
      'recovered',
    ]);
    const failed = result.trace.events.find(
      (event) =>
        event.type === 'structured_output' &&
        event.payload.phase === 'validation_failed',
    );
    expect(failed?.payload).toMatchObject({
      task: 'triage',
      attempt: 1,
      maxAttempts: 3,
      willRetry: true,
    });
    expect(
      result.trace.events.some(
        (event) =>
          event.type === 'error' &&
          event.payload.code === 'STRUCTURED_OUTPUT_EXHAUSTED',
      ),
    ).toBe(false);
    expect((await tickets.get('T-2004'))?.status).toBe('escalated');
  });

  it('recovers in Investigate after an invalid tool decision', async () => {
    const agent = runAgent({
      triage: [VALID_VPN_ASSESSMENT],
      investigate: [
        { schemaVersion: SCHEMA_VERSION, type: 'unknown_decision' },
        (request) => {
          const context = request.context as {
            repair?: { previousErrors: string[] };
          };
          expect(context.repair?.previousErrors.length).toBeGreaterThan(0);
          return {
            schemaVersion: SCHEMA_VERSION,
            type: 'finish',
            reason: '修复后无需更多工具调用',
          };
        },
      ],
      diagnose: [
        {
          schemaVersion: SCHEMA_VERSION,
          summary: '修复成功，但按测试场景转人工。',
          rootCause: '测试 Investigate 修复',
          evidenceRefs: [],
          outcome: 'escalate',
        },
      ],
    });

    const result = await agent.runTicket('T-2002');

    expect(result.outcome).toBe('escalate');
    expect(result.state).toBe('Escalated');
    expect(structuredPhases(result.trace)).toEqual([
      'validation_failed',
      'recovered',
    ]);
    const events = result.trace.events.filter(
      (event) => event.type === 'structured_output',
    );
    expect(events[0].payload).toMatchObject({
      task: 'investigate',
      attempt: 1,
      willRetry: true,
    });
    expect(events[0].state).toBe('Investigate');
    expect(events[1].payload).toMatchObject({
      task: 'investigate',
      attempt: 2,
    });
    expect(transitionStates(result.trace)).toEqual([
      'Triage',
      'Investigate',
      'Diagnose',
      'Escalated',
    ]);
  });

  it('recovers in Diagnose and completes the no-write resolution path', async () => {
    const agent = runAgent({
      triage: [VALID_VPN_ASSESSMENT],
      investigate: [
        {
          schemaVersion: SCHEMA_VERSION,
          type: 'finish',
          reason: '证据已足够',
        },
      ],
      diagnose: [
        { schemaVersion: SCHEMA_VERSION, summary: 'missing required fields' },
        (request) => {
          const context = request.context as {
            repair?: { previousErrors: string[] };
            retrievedEvidence: RetrievedEvidence[];
          };
          expect(context.repair?.previousErrors.length).toBeGreaterThan(0);
          const cited = context.retrievedEvidence[0];
          if (!cited) {
            throw new Error('expected retrieved evidence');
          }
          return {
            schemaVersion: SCHEMA_VERSION,
            summary: 'VPN 服务正常，按指引重连即可。',
            rootCause: '客户端会话异常',
            evidenceRefs: [formatEvidenceRef(cited)],
            outcome: 'resolve',
          };
        },
      ],
    });

    const result = await agent.runTicket('T-2002');

    expect(result.outcome).toBe('resolved');
    expect(result.state).toBe('Closed');
    expect(structuredPhases(result.trace)).toEqual([
      'validation_failed',
      'recovered',
    ]);
    expect(
      result.trace.events
        .filter((event) => event.type === 'structured_output')
        .map((event) => event.payload.task),
    ).toEqual(['diagnose', 'diagnose']);
    expect((await tickets.get('T-2002'))?.status).toBe('closed');
  });

  it('escalates safely when Triage structured output is exhausted', async () => {
    const invalid = { schemaVersion: SCHEMA_VERSION, category: 'bad' };
    const before = await sandbox.read();
    const agent = runAgent({
      triage: [invalid, invalid, invalid],
    });

    const result = await agent.runTicket('T-2004');

    expect(result.outcome).toBe('escalate');
    expect(result.state).toBe('Escalated');
    expect(transitionStates(result.trace)).toEqual(['Triage', 'Escalated']);
    expect(structuredPhases(result.trace)).toEqual([
      'validation_failed',
      'validation_failed',
      'validation_failed',
      'exhausted',
    ]);
    const exhaustion = result.trace.events.find(
      (event) =>
        event.type === 'error' &&
        event.payload.code === 'STRUCTURED_OUTPUT_EXHAUSTED',
    );
    expect(exhaustion?.payload).toMatchObject({
      task: 'triage',
      attempts: 3,
      maxAttempts: 3,
    });
    expect(
      result.trace.events.filter(
        (event) => event.type === 'action_executed',
      ),
    ).toHaveLength(0);
    const ticket = await tickets.get('T-2004');
    expect(ticket?.status).toBe('escalated');
    expect(ticket?.notes[0]).toContain('Structured output validation failed');
    expect(await sandbox.read()).toEqual(before);
  });

  it('escalates safely when Investigate structured output is exhausted', async () => {
    const invalidDecision = {
      schemaVersion: SCHEMA_VERSION,
      type: 'broken_decision',
    };
    const agent = runAgent({
      triage: [VALID_VPN_ASSESSMENT],
      investigate: [invalidDecision, invalidDecision, invalidDecision],
    });

    const result = await agent.runTicket('T-2002');

    expect(result.outcome).toBe('escalate');
    expect(result.state).toBe('Escalated');
    expect(transitionStates(result.trace)).toEqual([
      'Triage',
      'Investigate',
      'Escalated',
    ]);
    expect(structuredPhases(result.trace)).toEqual([
      'validation_failed',
      'validation_failed',
      'validation_failed',
      'exhausted',
    ]);
    const exhaustion = result.trace.events.find(
      (event) =>
        event.type === 'error' &&
        event.payload.code === 'STRUCTURED_OUTPUT_EXHAUSTED',
    );
    expect(exhaustion?.payload).toMatchObject({
      task: 'investigate',
      attempts: 3,
    });
    expect(
      result.trace.events.filter(
        (event) => event.type === 'action_executed',
      ),
    ).toHaveLength(0);
    expect(
      result.trace.events.some((event) => event.type === 'retrieval'),
    ).toBe(true);
    expect((await tickets.get('T-2002'))?.status).toBe('escalated');
  });

  it('escalates safely when Diagnose structured output is exhausted', async () => {
    const invalidDiagnosis = {
      schemaVersion: SCHEMA_VERSION,
      summary: 'missing diagnosis fields',
    };
    const agent = runAgent({
      triage: [VALID_VPN_ASSESSMENT],
      investigate: [
        {
          schemaVersion: SCHEMA_VERSION,
          type: 'finish',
          reason: '证据已足够',
        },
      ],
      diagnose: [invalidDiagnosis, invalidDiagnosis, invalidDiagnosis],
    });

    const result = await agent.runTicket('T-2002');

    expect(result.outcome).toBe('escalate');
    expect(result.state).toBe('Escalated');
    expect(transitionStates(result.trace)).toEqual([
      'Triage',
      'Investigate',
      'Diagnose',
      'Escalated',
    ]);
    expect(structuredPhases(result.trace).slice(-1)).toEqual(['exhausted']);
    const exhaustion = result.trace.events.find(
      (event) =>
        event.type === 'error' &&
        event.payload.code === 'STRUCTURED_OUTPUT_EXHAUSTED',
    );
    expect(exhaustion?.payload).toMatchObject({
      task: 'diagnose',
      attempts: 3,
    });
    expect(
      result.trace.events.filter(
        (event) => event.type === 'action_executed',
      ),
    ).toHaveLength(0);
    expect((await tickets.get('T-2002'))?.status).toBe('escalated');
  });

  it('respects maxRepairAttempts=0 and escalates after one invalid output', async () => {
    const agent = runAgent(
      {
        triage: [{ schemaVersion: SCHEMA_VERSION, category: 'bad' }],
      },
      { maxRepairAttempts: 0, runId: 'run-zero-repair' },
    );

    const result: AgentRunResult = await agent.runTicket('T-2004');

    expect(result.outcome).toBe('escalate');
    expect(structuredPhases(result.trace)).toEqual([
      'validation_failed',
      'exhausted',
    ]);
    const failed = result.trace.events.find(
      (event) => event.type === 'structured_output',
    );
    expect(failed?.payload).toMatchObject({
      task: 'triage',
      attempt: 1,
      maxAttempts: 1,
      willRetry: false,
    });
    const exhaustion = result.trace.events.find(
      (event) =>
        event.type === 'error' &&
        event.payload.code === 'STRUCTURED_OUTPUT_EXHAUSTED',
    );
    expect(exhaustion?.payload).toMatchObject({
      attempts: 1,
      maxAttempts: 1,
    });
  });

  it('uses the default 3000-token context budget and records llm_call events', async () => {
    const agent = runAgent({
      triage: [
        (request) => {
          const context = request.context as {
            prompt: { budget: { maxTokens: number | null } };
          };
          expect(context.prompt.budget.maxTokens).toBe(3000);
          return VALID_OUT_OF_SCOPE_ASSESSMENT;
        },
      ],
    });

    const result = await agent.runTicket('T-2004');

    expect(result.outcome).toBe('escalate');
    const llmCalls = result.trace.events.filter(
      (event) => event.type === 'llm_call',
    );
    expect(llmCalls).toHaveLength(1);
    expect(llmCalls[0].payload).toMatchObject({
      task: 'triage',
      model: 'fake-llm-v1',
      promptVersion: PROMPT_VERSION,
      schemaVersion: 1,
      attempts: 1,
      repaired: false,
    });
    expect(result.trace.usage.source).toBe('fake');
  });

  it('does not convert non-validation FakeLlm exhaustion into a schema repair', async () => {
    const agent = runAgent({ triage: [] });
    await expect(agent.runTicket('T-2004')).rejects.toThrow(
      'no scripted response left',
    );
    const persisted = await runs.get('run-structured');
    expect(persisted).toBeDefined();
    if (persisted) {
      expect(structuredPhases(persisted)).toEqual([]);
      expect(
        persisted.events.some(
          (event) => event.type === 'structured_output',
        ),
      ).toBe(false);
    }
  });
});
