import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import type { AgentRunResult } from '../agent';
import { AUTH_CONFIG, createAuthConfig } from '../auth';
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
import { findProjectRoot } from '../infra';
import {
  EVALUATION_REPORT_SERVICE,
  EvaluationReportService,
  KNOWLEDGE_SERVICE,
  KnowledgeService,
  SYSTEM_INFO_SERVICE,
  SystemInfoService,
} from '../insights';
import { Bm25Retriever, type KnowledgeChunk } from '../rag';
import {
  TICKET_RUNTIME_SERVICE,
  type CreateTicketInput,
  type DecideApprovalRequest,
  type TicketRuntimeOperations,
} from '../runtime';
import {
  AUDIT_LOG,
  AuditLog,
  type AuditRecord,
} from '../security';
import {
  TENANT_ADMIN_CONFIG,
  TENANT_MANAGEMENT_SERVICE,
  TenantManagementService,
  createTenantAdminConfig,
} from '../tenants';
import {
  AdminController,
  ApiExceptionFilter,
  ApprovalsController,
  EvaluationsController,
  KnowledgeController,
  OverviewController,
  RunsController,
  SystemController,
  TenantRuntimeResolver,
  TicketsController,
} from './index';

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

function makeTrace(options: {
  runId: string;
  ticketId: string;
  startedAt: string;
  state: AgentState;
  events?: TraceEvent[];
  usage?: TraceUsage;
  latencyMs?: number | null;
}): RunTrace {
  return {
    schemaVersion: SCHEMA_VERSION,
    runId: options.runId,
    ticketId: options.ticketId,
    promptVersion: 'bootstrap-v4',
    model: 'deepseek-v4.1-flash',
    usage: options.usage ?? {
      source: 'provider',
      inputTokens: 100,
      outputTokens: 50,
      costUsd: 0.01,
    },
    latencyMs: options.latencyMs === undefined ? 1200 : options.latencyMs,
    startedAt: options.startedAt,
    events: options.events ?? [
      event(1, 'state_transition', options.state, {
        from: null,
        to: options.state,
      }),
    ],
  };
}

function makeTicket(id: string, status: Ticket['status'], updatedAt: string): Ticket {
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
  ticketId: string,
): ApprovalRequest {
  return {
    schemaVersion: SCHEMA_VERSION,
    id,
    runId: `run-${id}`,
    ticketId,
    tool: 'unlock_account',
    args: { userId: 'U1008' },
    summary: 'approval summary',
    risk: 'high',
    status,
    requestedAt,
  };
}

interface RuntimeData {
  tickets: Ticket[];
  approvals: ApprovalRequest[];
  traces: RunTrace[];
}

class StubRuntime implements TicketRuntimeOperations {
  constructor(
    private readonly data: RuntimeData,
    private readonly tenantRuntimes: Record<string, RuntimeData> = {},
  ) {}

  async forTenant(tenantId: string): Promise<TicketRuntimeOperations> {
    const tenantData = this.tenantRuntimes[tenantId];
    return tenantData ? new StubRuntime(tenantData) : this;
  }

  async listTickets(): Promise<Ticket[]> {
    return this.data.tickets;
  }

  async getTicket(ticketId: string): Promise<Ticket> {
    const ticket = this.data.tickets.find((item) => item.id === ticketId);
    if (!ticket) {
      throw new Error(`Ticket not found: ${ticketId}`);
    }
    return ticket;
  }

  async listApprovals(): Promise<ApprovalRequest[]> {
    return this.data.approvals;
  }

  async getApproval(approvalId: string): Promise<ApprovalRequest> {
    const approval = this.data.approvals.find(
      (item) => item.id === approvalId,
    );
    if (!approval) {
      throw new Error(`Approval not found: ${approvalId}`);
    }
    return approval;
  }

  async listRuns(): Promise<RunTrace[]> {
    return this.data.traces;
  }

  async getRun(runId: string): Promise<RunTrace> {
    const trace = this.data.traces.find((item) => item.runId === runId);
    if (!trace) {
      throw new Error(`Run not found: ${runId}`);
    }
    return trace;
  }

  async createTicket(_input: CreateTicketInput): Promise<Ticket> {
    throw new Error('not implemented in stub');
  }

  async runTicket(_ticketId: string): Promise<AgentRunResult> {
    throw new Error('not implemented in stub');
  }

  async decideApproval(
    _approvalId: string,
    _input: DecideApprovalRequest,
  ): Promise<ApprovalRequest> {
    throw new Error('not implemented in stub');
  }

  async resumeRun(_runId: string): Promise<AgentRunResult> {
    throw new Error('not implemented in stub');
  }

  subscribeToTicketEvents(): () => void {
    return () => undefined;
  }
}

const KNOWLEDGE_CHUNKS: KnowledgeChunk[] = [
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
    version: 1,
    text: '高风险操作必须经过人工审批，解锁账号需核验身份。',
  },
];

const AUTH_ENV: NodeJS.ProcessEnv = {
  TRIAGELOOP_AUTH_TOKENS: JSON.stringify([
    {
      token: 'acme-admin-token',
      tenantId: 'acme',
      userId: 'dave',
      role: 'admin',
    },
    {
      token: 'acme-agent-token',
      tenantId: 'acme',
      userId: 'alice',
      role: 'agent',
    },
    {
      token: 'acme-viewer-token',
      tenantId: 'acme',
      userId: 'carol',
      role: 'viewer',
    },
    {
      token: 'beta-admin-token',
      tenantId: 'beta',
      userId: 'bob',
      role: 'admin',
    },
  ]),
};

describe('Insights API', () => {
  const apps: INestApplication[] = [];
  const tempRoots: string[] = [];

  afterEach(async () => {
    while (apps.length > 0) {
      const app = apps.pop();
      if (app) {
        await app.close();
      }
    }
    while (tempRoots.length > 0) {
      const root = tempRoots.pop();
      if (root) {
        await rm(root, { recursive: true, force: true });
      }
    }
  });

  async function createApp(options: {
    authEnv?: NodeJS.ProcessEnv;
    platformAdmins?: string;
    runtimeData?: RuntimeData;
    tenantRuntimes?: Record<string, RuntimeData>;
    systemInfo?: SystemInfoService;
    auditLog?: AuditLog;
  } = {}): Promise<{
    app: INestApplication;
    auditLog: AuditLog;
    runtimeDir: string;
  }> {
    const tempRoot = await mkdtemp(join(tmpdir(), 'triageloop-insights-api-'));
    tempRoots.push(tempRoot);
    const runtimeDir = join(tempRoot, 'runtime');
    const auditPath = join(tempRoot, 'audit', 'audit.jsonl');
    const authEnv = options.authEnv ?? {};
    const authConfig = createAuthConfig(authEnv);
    const adminConfig = createTenantAdminConfig(
      options.platformAdmins !== undefined
        ? { TRIAGELOOP_PLATFORM_ADMINS: options.platformAdmins }
        : {},
    );
    const runtimeData = options.runtimeData ?? defaultRuntimeData();
    const runtime = new StubRuntime(runtimeData, options.tenantRuntimes ?? {});
    const tenantService = new TenantManagementService({
      runtime,
      adminConfig,
      authConfig,
      runtimeDir,
      seedDir: runtimeDir,
      storageKind: 'json',
    });
    const knowledge = new KnowledgeService({
      chunks: KNOWLEDGE_CHUNKS,
      retriever: new Bm25Retriever(KNOWLEDGE_CHUNKS),
      strategy: 'bm25',
      embeddingModel: null,
    });
    const systemInfo =
      options.systemInfo ??
      new SystemInfoService({
        env: {
          EMBEDDING_MODEL_PATH: 'C:\\models\\bge-small-zh.gguf',
          LLM_BASE_URL: 'https://llm.example.test/v1',
          LLM_MODEL: 'deepseek-v4.1-flash',
          LLM_API_KEY: 'super-secret-key',
        },
        authEnabled: authConfig.enabled,
        oidcEnabled: false,
        storageKind: 'json',
      });
    const auditLog = options.auditLog ?? new AuditLog(auditPath);
    const moduleRef = await Test.createTestingModule({
      controllers: [
        TicketsController,
        ApprovalsController,
        RunsController,
        OverviewController,
        EvaluationsController,
        KnowledgeController,
        SystemController,
        AdminController,
      ],
      providers: [
        { provide: TICKET_RUNTIME_SERVICE, useValue: runtime },
        TenantRuntimeResolver,
        {
          provide: EVALUATION_REPORT_SERVICE,
          useValue: new EvaluationReportService({
            reportsDir: join(findProjectRoot(), 'evals', 'reports'),
          }),
        },
        { provide: KNOWLEDGE_SERVICE, useValue: knowledge },
        { provide: SYSTEM_INFO_SERVICE, useValue: systemInfo },
        { provide: TENANT_MANAGEMENT_SERVICE, useValue: tenantService },
        { provide: TENANT_ADMIN_CONFIG, useValue: adminConfig },
        { provide: AUTH_CONFIG, useValue: authConfig },
        { provide: AUDIT_LOG, useValue: auditLog },
      ],
    }).compile();
    const app = moduleRef.createNestApplication();
    app.useGlobalFilters(new ApiExceptionFilter());
    await app.init();
    apps.push(app);
    return { app, auditLog, runtimeDir };
  }

  function defaultRuntimeData(): RuntimeData {
    return {
      tickets: [
        makeTicket('T-2001', 'closed', '2026-12-23T01:00:00.000Z'),
        makeTicket('T-2002', 'new', '2026-12-23T02:00:00.000Z'),
      ],
      approvals: [
        makeApproval('APR-1', 'approved', '2026-12-23T01:00:00.000Z', 'T-2001'),
        makeApproval('APR-2', 'pending', '2026-12-23T03:00:00.000Z', 'T-2002'),
      ],
      traces: [
        makeTrace({
          runId: 'run-older',
          ticketId: 'T-2001',
          startedAt: '2026-12-23T01:00:00.000Z',
          state: 'Closed',
          events: [
            event(1, 'state_transition', 'Triage', { from: null, to: 'Triage' }),
            event(2, 'tool_call', 'Investigate', { tool: 'get_user', args: {} }),
            event(3, 'approval_requested', 'AwaitApproval', {
              approvalId: 'APR-1',
            }),
            event(4, 'approval_decision', 'AwaitApproval', {
              approvalId: 'APR-1',
              decision: 'approved',
            }),
            event(5, 'state_transition', 'Closed', { to: 'Closed' }),
          ],
          usage: {
            source: 'provider',
            inputTokens: 1000,
            outputTokens: 300,
            costUsd: 0.5,
          },
          latencyMs: 2000,
        }),
        makeTrace({
          runId: 'run-newer',
          ticketId: 'T-2002',
          startedAt: '2026-12-23T03:00:00.000Z',
          state: 'AwaitApproval',
          events: [
            event(1, 'state_transition', 'Triage', { from: null, to: 'Triage' }),
            event(2, 'tool_call', 'Investigate', {
              tool: 'get_ticket_history',
              args: {},
            }),
            event(3, 'approval_requested', 'AwaitApproval', {
              approvalId: 'APR-2',
            }),
          ],
          usage: {
            source: 'provider',
            inputTokens: 500,
            outputTokens: 100,
            costUsd: 0.25,
          },
          latencyMs: 1000,
        }),
      ],
    };
  }

  function tenantRuntimeData(tenantId: string): RuntimeData {
    return {
      tickets: [makeTicket(`${tenantId}-T-1`, 'new', '2026-12-23T05:00:00.000Z')],
      approvals: [
        makeApproval(
          `${tenantId}-APR-1`,
          'pending',
          '2026-12-23T05:00:00.000Z',
          `${tenantId}-T-1`,
        ),
      ],
      traces: [
        makeTrace({
          runId: `${tenantId}-run-1`,
          ticketId: `${tenantId}-T-1`,
          startedAt: '2026-12-23T05:00:00.000Z',
          state: 'Escalated',
          usage: {
            source: 'fake',
            inputTokens: null,
            outputTokens: null,
            costUsd: null,
          },
          latencyMs: null,
        }),
      ],
    };
  }

  it('lists runs (summaries, newest first) and approvals (newest first)', async () => {
    const { app } = await createApp();
    const server = app.getHttpServer();

    const approvals = await request(server).get('/approvals').expect(200);
    expect(approvals.body.map((item: { id: string }) => item.id)).toEqual([
      'APR-2',
      'APR-1',
    ]);

    const runs = await request(server).get('/runs').expect(200);
    expect(runs.body).toHaveLength(2);
    expect(runs.body[0]).toMatchObject({
      runId: 'run-newer',
      ticketId: 'T-2002',
      state: 'AwaitApproval',
      outcome: 'awaiting_approval',
      pendingApprovalId: 'APR-2',
      tools: ['get_ticket_history'],
      eventCount: 3,
      latencyMs: 1000,
      model: 'deepseek-v4.1-flash',
      promptVersion: 'bootstrap-v4',
      usage: {
        source: 'provider',
        inputTokens: 500,
        outputTokens: 100,
        costUsd: 0.25,
      },
    });
    expect(runs.body[1]).toMatchObject({
      runId: 'run-older',
      state: 'Closed',
      outcome: 'resolved',
      pendingApprovalId: null,
      tools: ['get_user'],
      eventCount: 5,
    });

    const single = await request(server).get('/runs/run-newer').expect(200);
    expect(single.body.runId).toBe('run-newer');
  });

  it('aggregates overview and prefers the real-model evaluation headline', async () => {
    const { app } = await createApp();
    const response = await request(app.getHttpServer())
      .get('/overview')
      .expect(200);
    expect(response.body).toMatchObject({
      tickets: {
        total: 2,
        byStatus: {
          new: 1,
          in_progress: 0,
          awaiting_approval: 0,
          closed: 1,
          escalated: 0,
        },
        open: 1,
        awaitingApproval: 0,
        closed: 1,
        escalated: 0,
      },
      approvals: { total: 2, pending: 1, approved: 1, rejected: 0 },
      runs: {
        total: 2,
        byOutcome: {
          resolved: 1,
          escalate: 0,
          awaiting_approval: 1,
          in_progress: 0,
        },
        resolvedRate: 1,
        totalInputTokens: 1500,
        totalOutputTokens: 400,
        totalCostUsd: 0.75,
        averageLatencyMs: 1500,
        usageSource: 'provider',
      },
      evaluation: {
        reportId: 'agent-real',
        strategyName: 'bm25',
      },
    });
    expect(response.body.recentRuns.map((run: { runId: string }) => run.runId)).toEqual([
      'run-newer',
      'run-older',
    ]);
    expect(
      response.body.pendingApprovals.map((item: { id: string }) => item.id),
    ).toEqual(['APR-2']);
    expect(response.body.recentTickets.map((item: { id: string }) => item.id)).toEqual([
      'T-2002',
      'T-2001',
    ]);
    expect(response.body.evaluation.llm).toMatchObject({
      mode: 'real-model',
      model: 'deepseek-v4.1-flash',
      promptVersion: 'bootstrap-v4',
    });
  });

  it('serves normalized evaluation reports', async () => {
    const { app } = await createApp();
    const response = await request(app.getHttpServer())
      .get('/evaluations')
      .expect(200);
    expect(Array.isArray(response.body)).toBe(true);
    expect(response.body.map((report: { id: string }) => report.id)).toEqual([
      'agent-real',
      'agent-fake',
      'retrieval',
    ]);
    const real = response.body[0];
    expect(real.kind).toBe('agent');
    expect(real.strategies[0].cases).toHaveLength(36);
    expect(real.strategies[0].embedding).toBeNull();
    expect(response.body[2].strategies[0].cases).toEqual([]);
  });

  it('serves knowledge documents and search with validation', async () => {
    const { app } = await createApp();
    const server = app.getHttpServer();

    const docs = await request(server).get('/knowledge/docs').expect(200);
    expect(docs.body).toMatchObject({
      strategy: 'bm25',
      embeddingModel: null,
      documentCount: 2,
      chunkCount: 2,
    });
    expect(docs.body.documents.map((doc: { docId: string }) => doc.docId)).toEqual([
      'RB-ACC-001',
      'POL-ACC-001',
    ]);

    const search = await request(server)
      .post('/knowledge/search')
      .send({ query: '  账号 解锁  ', topK: 1 })
      .expect(200);
    expect(search.body).toMatchObject({
      query: '账号 解锁',
      strategy: 'bm25',
      embeddingModel: null,
    });
    expect(search.body.results).toHaveLength(1);
    expect(['RB-ACC-001', 'POL-ACC-001']).toContain(
      search.body.results[0].docId,
    );
    expect(typeof search.body.results[0].score).toBe('number');
    expect(typeof search.body.results[0].snippet).toBe('string');

    await request(server)
      .post('/knowledge/search')
      .send({ query: '   ' })
      .expect(400);
    await request(server)
      .post('/knowledge/search')
      .send({ query: 'x', topK: 11 })
      .expect(400);
    await request(server)
      .post('/knowledge/search')
      .send({ query: 'x'.repeat(501) })
      .expect(400);
  });

  it('gates system info to admin role and never leaks secrets', async () => {
    const { app } = await createApp({
      authEnv: AUTH_ENV,
      platformAdmins: 'acme:dave',
    });
    const server = app.getHttpServer();

    await request(server).get('/system/info').expect(401);
    await request(server)
      .get('/system/info')
      .set('Authorization', 'Bearer acme-agent-token')
      .expect(403);
    await request(server)
      .get('/system/info')
      .set('Authorization', 'Bearer acme-viewer-token')
      .expect(403);
    const response = await request(server)
      .get('/system/info')
      .set('Authorization', 'Bearer acme-admin-token')
      .expect(200);
    expect(response.body).toMatchObject({
      authEnabled: true,
      oidcEnabled: false,
      storageKind: 'json',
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
    const serialized = JSON.stringify(response.body);
    expect(serialized).not.toContain('super-secret-key');
    expect(serialized).not.toContain('C:\\\\models');
  });

  it('gates audit logs to platform admins and validates limit', async () => {
    const tempRoot = await mkdtemp(join(tmpdir(), 'triageloop-audit-api-'));
    tempRoots.push(tempRoot);
    const auditLog = new AuditLog(join(tempRoot, 'audit.jsonl'));
    const record = (
      timestamp: string,
      action: AuditRecord['action'],
    ): AuditRecord => ({
      timestamp,
      action,
      method: 'POST',
      path: '/tickets',
      statusCode: 201,
      durationMs: 3,
      tenantId: 'default',
      userId: 'local',
      role: 'admin',
    });
    auditLog.record(record('2026-12-24T00:00:01.000Z', 'ticket.create'));
    auditLog.record(record('2026-12-24T00:00:02.000Z', 'ticket.run'));
    auditLog.record(record('2026-12-24T00:00:03.000Z', 'approval.decide'));
    await auditLog.flush();

    const local = await createApp({ auditLog });
    const localServer = local.app.getHttpServer();
    const latest = await request(localServer)
      .get('/admin/audit-logs?limit=2')
      .expect(200);
    expect(latest.body.map((item: { action: string }) => item.action)).toEqual([
      'approval.decide',
      'ticket.run',
    ]);
    await request(localServer).get('/admin/audit-logs?limit=0').expect(400);
    await request(localServer).get('/admin/audit-logs?limit=501').expect(400);
    await request(localServer).get('/admin/audit-logs?limit=abc').expect(400);

    const authed = await createApp({
      authEnv: AUTH_ENV,
      platformAdmins: 'acme:dave',
      auditLog,
    });
    const server = authed.app.getHttpServer();
    await request(server).get('/admin/audit-logs').expect(401);
    await request(server)
      .get('/admin/audit-logs')
      .set('Authorization', 'Bearer acme-agent-token')
      .expect(403);
    await request(server)
      .get('/admin/audit-logs')
      .set('Authorization', 'Bearer beta-admin-token')
      .expect(403);
    const allowed = await request(server)
      .get('/admin/audit-logs?limit=10')
      .set('Authorization', 'Bearer acme-admin-token')
      .expect(200);
    expect(allowed.body).toHaveLength(3);
  });

  it('keeps tenant isolation for runs, approvals and overview', async () => {
    const { app } = await createApp({
      authEnv: AUTH_ENV,
      platformAdmins: 'acme:dave',
      tenantRuntimes: {
        acme: tenantRuntimeData('acme'),
        beta: tenantRuntimeData('beta'),
      },
    });
    const server = app.getHttpServer();

    await request(server).get('/runs').expect(401);
    const acmeRuns = await request(server)
      .get('/runs')
      .set('Authorization', 'Bearer acme-agent-token')
      .expect(200);
    expect(acmeRuns.body.map((run: { runId: string }) => run.runId)).toEqual([
      'acme-run-1',
    ]);
    const acmeApprovals = await request(server)
      .get('/approvals')
      .set('Authorization', 'Bearer acme-viewer-token')
      .expect(200);
    expect(
      acmeApprovals.body.map((item: { id: string }) => item.id),
    ).toEqual(['acme-APR-1']);
    const acmeTickets = await request(server)
      .get('/tickets')
      .set('Authorization', 'Bearer acme-agent-token')
      .expect(200);
    expect(acmeTickets.body.map((item: { id: string }) => item.id)).toEqual([
      'acme-T-1',
    ]);
    const acmeOverview = await request(server)
      .get('/overview')
      .set('Authorization', 'Bearer acme-agent-token')
      .expect(200);
    expect(acmeOverview.body.tickets.total).toBe(1);
    expect(acmeOverview.body.runs.byOutcome.escalate).toBe(1);

    const betaRuns = await request(server)
      .get('/runs')
      .set('Authorization', 'Bearer beta-admin-token')
      .expect(200);
    expect(betaRuns.body.map((run: { runId: string }) => run.runId)).toEqual([
      'beta-run-1',
    ]);

    await request(server)
      .post('/knowledge/search')
      .set('Authorization', 'Bearer acme-viewer-token')
      .send({ query: '账号' })
      .expect(403);
    await request(server)
      .post('/knowledge/search')
      .set('Authorization', 'Bearer acme-agent-token')
      .send({ query: '账号' })
      .expect(200);
  });
});
