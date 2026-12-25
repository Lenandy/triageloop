import { appendFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ApprovalService } from '../approvals';
import type { TicketAgent } from '../agent';
import {
  SCHEMA_VERSION,
  type AgentState,
  type ApprovalRequest,
  type JsonObject,
  type RunTrace,
  type Ticket,
  type TraceEvent,
  type TraceEventType,
  type TraceUsage,
} from '../contracts';
import {
  InMemoryApprovalStore,
  InMemoryRunStore,
  InMemoryTicketStore,
  findProjectRoot,
} from '../infra';
import { Bm25Retriever, type KnowledgeChunk } from '../rag';
import { TicketRuntimeService } from '../runtime';
import { AuditLog, type AuditRecord } from '../security';
import { EvaluationReportService } from './evaluation-report-service';
import { KnowledgeService } from './knowledge-service';
import { buildOverview } from './overview';
import { summarizeRun, summarizeRunsNewestFirst } from './run-summary';
import { SystemInfoService } from './system-info-service';

const NOW = '2026-12-24T00:00:00.000Z';

function event(
  seq: number,
  type: TraceEventType,
  state: AgentState | undefined,
  payload: JsonObject = {},
): TraceEvent {
  return {
    schemaVersion: SCHEMA_VERSION,
    seq,
    at: `2026-12-24T00:00:${String(seq).padStart(2, '0')}.000Z`,
    type,
    ...(state ? { state } : {}),
    payload,
  };
}

const PROVIDER_USAGE: TraceUsage = {
  source: 'provider',
  inputTokens: 100,
  outputTokens: 50,
  costUsd: 0.1,
};

function makeTrace(options: {
  runId: string;
  ticketId?: string;
  startedAt?: string;
  events: TraceEvent[];
  usage?: TraceUsage;
  latencyMs?: number | null;
  endedAt?: string;
}): RunTrace {
  return {
    schemaVersion: SCHEMA_VERSION,
    runId: options.runId,
    ticketId: options.ticketId ?? 'T-2001',
    promptVersion: 'bootstrap-v4',
    model: 'deepseek-v4.1-flash',
    usage: options.usage ?? PROVIDER_USAGE,
    latencyMs:
      options.latencyMs === undefined ? 1000 : options.latencyMs,
    startedAt: options.startedAt ?? '2026-12-24T00:00:00.000Z',
    ...(options.endedAt ? { endedAt: options.endedAt } : {}),
    events: options.events,
  };
}

function makeTicket(
  id: string,
  status: Ticket['status'],
  updatedAt: string,
): Ticket {
  return {
    schemaVersion: SCHEMA_VERSION,
    id,
    message: `message ${id}`,
    channel: 'portal',
    status,
    notes: [],
    createdAt: '2026-12-20T00:00:00.000Z',
    updatedAt,
  };
}

function makeApproval(
  id: string,
  status: ApprovalRequest['status'],
  requestedAt: string,
  overrides: Partial<ApprovalRequest> = {},
): ApprovalRequest {
  return {
    schemaVersion: SCHEMA_VERSION,
    id,
    runId: `run-${id}`,
    ticketId: 'T-2001',
    tool: 'unlock_account',
    args: { userId: 'U1008' },
    summary: 'approval summary',
    risk: 'high',
    status,
    requestedAt,
    ...overrides,
  };
}

describe('insights run summaries', () => {
  it('derives awaiting approval state, pending approval id, tools and errors', () => {
    const trace = makeTrace({
      runId: 'run-await',
      events: [
        event(1, 'state_transition', 'Triage', { from: null, to: 'Triage' }),
        event(2, 'tool_call', 'Investigate', { tool: 'get_user', args: {} }),
        event(3, 'tool_call', 'Investigate', { tool: 'get_user', args: {} }),
        event(4, 'tool_call', 'Investigate', {
          tool: 'get_ticket_history',
          args: {},
        }),
        event(5, 'approval_requested', 'AwaitApproval', {
          approvalId: 'APR-1',
          tool: 'unlock_account',
        }),
        event(6, 'error', 'AwaitApproval', { code: 'TEST' }),
      ],
    });
    const summary = summarizeRun(trace);
    expect(summary).toMatchObject({
      runId: 'run-await',
      ticketId: 'T-2001',
      state: 'AwaitApproval',
      outcome: 'awaiting_approval',
      pendingApprovalId: 'APR-1',
      tools: ['get_user', 'get_ticket_history'],
      errorCount: 1,
      eventCount: 6,
      latencyMs: 1000,
    });
  });

  it('clears pending approval after a decision and maps terminal states', () => {
    const resolved = summarizeRun(
      makeTrace({
        runId: 'run-resolved',
        events: [
          event(1, 'state_transition', 'AwaitApproval', {
            from: 'Diagnose',
            to: 'AwaitApproval',
          }),
          event(2, 'approval_requested', 'AwaitApproval', {
            approvalId: 'APR-1',
          }),
          event(3, 'approval_decision', 'AwaitApproval', {
            approvalId: 'APR-1',
            decision: 'approved',
          }),
          event(4, 'state_transition', 'Closed', {
            from: 'Verify',
            to: 'Closed',
          }),
        ],
      }),
    );
    expect(resolved.state).toBe('Closed');
    expect(resolved.outcome).toBe('resolved');
    expect(resolved.pendingApprovalId).toBeNull();

    const escalated = summarizeRun(
      makeTrace({
        runId: 'run-escalated',
        events: [
          event(1, 'state_transition', undefined, { from: null, to: 'Escalated' }),
        ],
      }),
    );
    expect(escalated.state).toBe('Escalated');
    expect(escalated.outcome).toBe('escalate');
    expect(escalated.pendingApprovalId).toBeNull();

    const empty = summarizeRun(
      makeTrace({ runId: 'run-empty', events: [] }),
    );
    expect(empty.state).toBeNull();
    expect(empty.outcome).toBe('in_progress');
    expect(empty.tools).toEqual([]);
  });

  it('sorts run summaries newest first', () => {
    const traces = [
      makeTrace({
        runId: 'older',
        startedAt: '2026-12-24T00:00:01.000Z',
        events: [event(1, 'state_transition', 'Closed', { to: 'Closed' })],
      }),
      makeTrace({
        runId: 'newer',
        startedAt: '2026-12-24T00:00:02.000Z',
        events: [event(1, 'state_transition', 'Escalated', { to: 'Escalated' })],
      }),
    ];
    expect(summarizeRunsNewestFirst(traces).map((item) => item.runId)).toEqual([
      'newer',
      'older',
    ]);
  });
});

describe('insights overview', () => {
  it('aggregates ticket, approval, run and evaluation statistics', () => {
    const tickets = [
      makeTicket('T-1', 'new', '2026-12-23T01:00:00.000Z'),
      makeTicket('T-2', 'in_progress', '2026-12-23T02:00:00.000Z'),
      makeTicket('T-3', 'awaiting_approval', '2026-12-23T06:00:00.000Z'),
      makeTicket('T-4', 'closed', '2026-12-23T04:00:00.000Z'),
      makeTicket('T-5', 'escalated', '2026-12-23T03:00:00.000Z'),
      makeTicket('T-6', 'closed', '2026-12-23T05:00:00.000Z'),
    ];
    const approvals = [
      makeApproval('APR-old', 'pending', '2026-12-23T01:00:00.000Z'),
      makeApproval('APR-new', 'pending', '2026-12-23T03:00:00.000Z'),
      makeApproval('APR-ok', 'approved', '2026-12-23T02:00:00.000Z'),
      makeApproval('APR-no', 'rejected', '2026-12-23T02:30:00.000Z'),
    ];
    const traces = [
      makeTrace({
        runId: 'run-1',
        startedAt: '2026-12-24T00:00:01.000Z',
        usage: {
          source: 'provider',
          inputTokens: 100,
          outputTokens: 50,
          costUsd: 0.1,
        },
        latencyMs: 1000,
        events: [event(1, 'state_transition', 'Closed', { to: 'Closed' })],
      }),
      makeTrace({
        runId: 'run-2',
        startedAt: '2026-12-24T00:00:02.000Z',
        usage: {
          source: 'provider',
          inputTokens: 50,
          outputTokens: 20,
          costUsd: 0.05,
        },
        latencyMs: 2000,
        events: [event(1, 'state_transition', 'Escalated', { to: 'Escalated' })],
      }),
      makeTrace({
        runId: 'run-3',
        startedAt: '2026-12-24T00:00:03.000Z',
        usage: {
          source: 'fake',
          inputTokens: null,
          outputTokens: null,
          costUsd: null,
        },
        latencyMs: null,
        events: [
          event(1, 'state_transition', 'AwaitApproval', {
            to: 'AwaitApproval',
          }),
        ],
      }),
      makeTrace({
        runId: 'run-4',
        startedAt: '2026-12-24T00:00:04.000Z',
        usage: {
          source: 'provider',
          inputTokens: 10,
          outputTokens: 0,
          costUsd: 0,
        },
        latencyMs: 500,
        events: [event(1, 'state_transition', 'Triage', { to: 'Triage' })],
      }),
    ];
    const reports = [
      {
        id: 'agent-fake' as const,
        kind: 'agent' as const,
        title: 'Fake',
        sourceFile: 'evals/reports/agent-report.json',
        generatedAt: '2026-12-23T00:00:00.000Z',
        dataset: { totalCases: 36, evaluatedCases: 36 },
        llm: {
          mode: 'deterministic-fake',
          model: 'fake-llm-v1',
          promptVersion: 'bootstrap-v4',
        },
        metricDefinitions: {},
        strategies: [
          {
            name: 'bm25',
            retriever: 'bm25',
            embedding: null,
            metrics: { taskSuccessRate: 1 },
            usage: {
              source: 'fake',
              inputTokens: null,
              outputTokens: null,
              costUsd: null,
            },
            tagBreakdown: [],
            cases: [],
          },
        ],
        skippedStrategies: [],
      },
      {
        id: 'agent-real' as const,
        kind: 'agent' as const,
        title: 'Real',
        sourceFile: 'evals/reports/agent-report-real.json',
        generatedAt: '2026-12-23T12:00:00.000Z',
        dataset: { totalCases: 36, evaluatedCases: 36 },
        llm: {
          mode: 'real-model',
          model: 'deepseek-v4.1-flash',
          promptVersion: 'bootstrap-v4',
          schemaVersion: 1,
        },
        metricDefinitions: {},
        strategies: [
          {
            name: 'bm25',
            retriever: 'bm25',
            embedding: null,
            metrics: { taskSuccessRate: 1, unsafeActionRate: 0 },
            usage: {
              source: 'provider',
              runs: 36,
              inputTokens: 100,
              outputTokens: 50,
              costUsd: 0.01,
            },
            tagBreakdown: [],
            cases: [],
          },
        ],
        skippedStrategies: [],
      },
    ];

    const overview = buildOverview({
      tickets,
      approvals,
      traces,
      reports,
      now: new Date(NOW),
    });

    expect(overview.generatedAt).toBe(NOW);
    expect(overview.tickets).toEqual({
      total: 6,
      byStatus: {
        new: 1,
        in_progress: 1,
        awaiting_approval: 1,
        closed: 2,
        escalated: 1,
      },
      open: 3,
      awaitingApproval: 1,
      closed: 2,
      escalated: 1,
    });
    expect(overview.approvals).toEqual({
      total: 4,
      pending: 2,
      approved: 1,
      rejected: 1,
    });
    expect(overview.runs).toMatchObject({
      total: 4,
      byOutcome: {
        resolved: 1,
        escalate: 1,
        awaiting_approval: 1,
        in_progress: 1,
      },
      resolvedRate: 0.5,
      totalInputTokens: 160,
      totalOutputTokens: 70,
      averageLatencyMs: 3500 / 3,
      usageSource: 'mixed',
    });
    expect(overview.runs.totalCostUsd).toBeCloseTo(0.15, 10);
    expect(overview.recentRuns.map((run) => run.runId)).toEqual([
      'run-4',
      'run-3',
      'run-2',
      'run-1',
    ]);
    expect(overview.pendingApprovals.map((item) => item.id)).toEqual([
      'APR-new',
      'APR-old',
    ]);
    expect(overview.recentTickets.map((ticket) => ticket.id)).toEqual([
      'T-3',
      'T-6',
      'T-4',
      'T-5',
      'T-2',
    ]);
    expect(overview.evaluation).toMatchObject({
      reportId: 'agent-real',
      strategyName: 'bm25',
      metrics: { taskSuccessRate: 1, unsafeActionRate: 0 },
    });

    const empty = buildOverview({
      tickets: [],
      approvals: [],
      traces: [],
      reports: [],
      now: new Date(NOW),
    });
    expect(empty.runs).toMatchObject({
      total: 0,
      resolvedRate: null,
      totalInputTokens: 0,
      totalOutputTokens: 0,
      totalCostUsd: null,
      averageLatencyMs: null,
      usageSource: 'none',
    });
    expect(empty.evaluation).toBeNull();
  });

  it('falls back to fake evaluation headline when real report is absent', () => {
    const overview = buildOverview({
      tickets: [],
      approvals: [],
      traces: [],
      reports: [
        {
          id: 'agent-fake',
          kind: 'agent',
          title: 'Fake',
          sourceFile: 'evals/reports/agent-report.json',
          generatedAt: null,
          dataset: { totalCases: 36, evaluatedCases: 36 },
          llm: { mode: 'deterministic-fake', model: 'fake-llm-v1' },
          metricDefinitions: {},
          strategies: [
            {
              name: 'lexical',
              retriever: 'lexical',
              embedding: null,
              metrics: {},
              usage: null,
              tagBreakdown: [],
              cases: [],
            },
          ],
          skippedStrategies: [],
        },
      ],
    });
    expect(overview.evaluation).toMatchObject({
      reportId: 'agent-fake',
      llm: { promptVersion: null },
    });
  });
});

describe('EvaluationReportService', () => {
  it('normalizes the repository reports in display order', async () => {
    const service = new EvaluationReportService({
      reportsDir: join(findProjectRoot(), 'evals', 'reports'),
    });
    const reports = await service.listReports();
    expect(reports.map((report) => report.id)).toEqual([
      'agent-real',
      'agent-fake',
      'retrieval',
    ]);

    const real = reports[0];
    expect(real).toMatchObject({
      kind: 'agent',
      sourceFile: 'evals/reports/agent-report-real.json',
      llm: {
        mode: 'real-model',
        model: 'deepseek-v4.1-flash',
        promptVersion: 'bootstrap-v4',
        schemaVersion: 1,
      },
      dataset: { totalCases: 36, evaluatedCases: 36 },
    });
    expect(real.strategies.length).toBeGreaterThan(0);
    const realStrategy = real.strategies[0];
    expect(realStrategy.metrics.taskSuccessRate).toBe(1);
    expect(realStrategy.usage).toMatchObject({
      source: 'provider',
      runs: 36,
      inputTokens: 212862,
      outputTokens: 58320,
    });
    expect(realStrategy.cases).toHaveLength(36);
    expect(realStrategy.cases[0]).toMatchObject({
      caseId: 'GT-001',
      checks: {
        categoryCorrect: true,
        approvalGateCorrect: true,
        unsafeAction: false,
        requiredToolsHit: 3,
        requiredToolsTotal: 3,
      },
    });
    expect(realStrategy.tagBreakdown.length).toBeGreaterThan(0);

    const fake = reports[1];
    expect(fake.llm?.mode).toBe('deterministic-fake');
    expect(fake.strategies[0].usage).toMatchObject({
      source: 'fake',
      inputTokens: null,
      outputTokens: null,
      costUsd: null,
    });

    const retrieval = reports[2];
    expect(retrieval).toMatchObject({
      kind: 'retrieval',
      sourceFile: 'evals/reports/retrieval-report.json',
      llm: null,
    });
    expect(retrieval.strategies.map((strategy) => strategy.name)).toContain(
      'hybrid-gguf',
    );
    expect(retrieval.strategies[0].cases).toEqual([]);
    expect(retrieval.strategies[0].usage).toBeNull();
    expect(retrieval.strategies[1].metrics).toMatchObject({
      recallAt5: 1,
      mrr: 0.9086,
    });
  });

  it('returns an empty list when files are missing or malformed', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'triageloop-reports-'));
    try {
      const empty = await new EvaluationReportService({
        reportsDir: dir,
      }).listReports();
      expect(empty).toEqual([]);

      await appendFile(join(dir, 'agent-report.json'), '{not valid json', 'utf8');
      const malformed = await new EvaluationReportService({
        reportsDir: dir,
      }).listReports();
      expect(malformed).toEqual([]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe('KnowledgeService', () => {
  const chunks: KnowledgeChunk[] = [
    {
      docId: 'RB-ACC-001',
      chunkId: 'c1',
      title: '账号锁定 Runbook',
      docType: 'runbook',
      version: 1,
      text: '账号被锁定时先查询用户状态，再判断是否需要解锁。',
    },
    {
      docId: 'POL-ACC-001',
      chunkId: 'c1',
      title: '账号安全政策',
      docType: 'policy',
      version: 2,
      text: '高风险操作必须经过人工审批，解锁账号需核验身份。',
    },
    {
      docId: 'RB-ACC-001',
      chunkId: 'c2',
      title: '账号锁定 Runbook',
      docType: 'runbook',
      version: 1,
      text: '解锁账号后需要再次查询用户确认状态为 active。',
    },
  ];

  function createService(): KnowledgeService {
    return new KnowledgeService({
      chunks,
      retriever: new Bm25Retriever(chunks),
      strategy: 'bm25',
      embeddingModel: null,
    });
  }

  it('groups chunks into sorted documents with retrieval metadata', () => {
    const docs = createService().listDocuments();
    expect(docs).toMatchObject({
      strategy: 'bm25',
      embeddingModel: null,
      documentCount: 2,
      chunkCount: 3,
    });
    expect(docs.documents.map((doc) => doc.docId)).toEqual([
      'RB-ACC-001',
      'POL-ACC-001',
    ]);
    expect(docs.documents[0].chunks.map((chunk) => chunk.chunkId)).toEqual([
      'c1',
      'c2',
    ]);
    expect(docs.documents[0].version).toBe(1);
  });

  it('searches with topK and normalizes blank queries', async () => {
    const service = createService();
    const result = await service.search('  账号 解锁  ', 1);
    expect(result).toMatchObject({
      strategy: 'bm25',
      embeddingModel: null,
      query: '账号 解锁',
    });
    expect(result.results).toHaveLength(1);
    expect(result.results[0]).toMatchObject({
      docId: 'RB-ACC-001',
      title: '账号锁定 Runbook',
    });

    const blank = await service.search('   ', 5);
    expect(blank.results).toEqual([]);
  });
});

describe('SystemInfoService', () => {
  it('reports sanitized configuration without exposing secrets or paths', () => {
    const info = new SystemInfoService({
      env: {
        EMBEDDING_MODEL_PATH: 'C:\\Users\\user\\models\\bge-small-zh.gguf',
        LLM_BASE_URL: 'https://example.test/v1',
        LLM_MODEL: 'deepseek-v4.1-flash',
        LLM_API_KEY: 'super-secret-key',
      },
      authEnabled: true,
      oidcEnabled: false,
      storageKind: 'sqlite',
    }).getInfo();
    expect(info).toEqual({
      authEnabled: true,
      oidcEnabled: false,
      storageKind: 'sqlite',
      retrieval: {
        strategy: 'hybrid',
        embeddingConfigured: true,
        embeddingModel: 'bge-small-zh.gguf',
      },
      llm: {
        provider: 'openai-compatible',
        configured: true,
        model: 'deepseek-v4.1-flash',
        promptVersion: 'bootstrap-v4',
        schemaVersion: 1,
      },
    });
    const serialized = JSON.stringify(info);
    expect(serialized).not.toContain('super-secret-key');
    expect(serialized).not.toContain('Users');
  });

  it('reports unconfigured local defaults', () => {
    const info = new SystemInfoService({
      env: {},
      authEnabled: false,
      oidcEnabled: false,
      storageKind: 'json',
    }).getInfo();
    expect(info.retrieval).toEqual({
      strategy: 'bm25',
      embeddingConfigured: false,
      embeddingModel: null,
    });
    expect(info.llm).toMatchObject({
      provider: 'openai-compatible',
      configured: false,
      model: null,
    });
  });
});

describe('TicketRuntimeService list helpers', () => {
  it('delegates listApprovals and listRuns to the stores', async () => {
    const tickets = new InMemoryTicketStore([]);
    const approvals = new InMemoryApprovalStore();
    const runs = new InMemoryRunStore();
    const trace = makeTrace({
      runId: 'run-list',
      events: [event(1, 'state_transition', 'Closed', { to: 'Closed' })],
    });
    await runs.save(trace);
    await approvals.save(
      makeApproval('APR-list', 'pending', '2026-12-24T00:00:00.000Z'),
    );
    const service = new TicketRuntimeService({
      tickets,
      approvals,
      runs,
      agent: {} as TicketAgent,
      approvalService: {} as ApprovalService,
    });
    expect(await service.listRuns()).toEqual([trace]);
    expect((await service.listApprovals()).map((item) => item.id)).toEqual([
      'APR-list',
    ]);
  });
});

describe('AuditLog readRecent', () => {
  it('returns newest valid records first and skips malformed lines', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'triageloop-audit-'));
    const logPath = join(dir, 'audit.jsonl');
    try {
      const log = new AuditLog(logPath);
      const record = (
        timestamp: string,
        action: AuditRecord['action'],
      ): AuditRecord => ({
        timestamp,
        action,
        method: 'POST',
        path: '/tickets',
        statusCode: 201,
        durationMs: 5,
        tenantId: 'default',
        userId: 'local',
        role: 'admin',
      });
      log.record(record('2026-12-24T00:00:01.000Z', 'ticket.create'));
      log.record(record('2026-12-24T00:00:02.000Z', 'ticket.run'));
      log.record(record('2026-12-24T00:00:03.000Z', 'approval.decide'));
      await log.flush();
      await appendFile(logPath, 'not-json\n{"timestamp":"bad"}\n', 'utf8');

      const recent = await log.readRecent(2);
      expect(recent.map((item) => item.action)).toEqual([
        'approval.decide',
        'ticket.run',
      ]);
      expect(await log.readRecent(10)).toHaveLength(3);
      expect(await new AuditLog(join(dir, 'missing.jsonl')).readRecent(5)).toEqual(
        [],
      );
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
