import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import {
  SCHEMA_VERSION,
  type RetrievedEvidence,
} from '../contracts';
import {
  ApprovalService,
} from '../approvals';
import {
  AppModule,
} from '../app.module';
import {
  createDefaultTicketRuntimeService,
} from '../composition/app-runtime';
import { formatEvidenceRef } from '../agent/citation-validator';
import { TicketAgent } from '../agent/ticket-agent';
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
  UnavailableLlmClient,
  type FakeLlmScript,
} from '../llm';
import {
  LexicalRetriever,
  type KnowledgeChunk,
} from '../rag';
import {
  TICKET_RUNTIME_SERVICE,
  TicketRuntimeService,
} from '../runtime';
import {
  createBuiltinTools,
  ToolRegistry,
} from '../tools';
import {
  ApiExceptionFilter,
  ApprovalsController,
  RunsController,
  TenantRuntimeResolver,
  TicketsController,
} from './index';

const NOW = '2026-12-17T02:00:00.000Z';

interface RuntimeFixture {
  service: TicketRuntimeService;
  sandbox: JsonSandboxStore;
  tickets: JsonTicketStore;
  tempRoot: string;
}

function triage(
  category: 'account_lock' | 'vpn_issue' | 'software_access',
  userId: string,
  deviceId: string,
  message: string,
) {
  return {
    schemaVersion: SCHEMA_VERSION,
    category,
    priority: category === 'account_lock' ? 'P2' : 'P3',
    userId,
    deviceId,
    missingInfo: [],
    summary: message,
  };
}

function diagnoseStep(options: {
  summary: string;
  tool?: string;
  args?: Record<string, unknown>;
}) {
  return (llmRequest: { context: unknown }) => {
    const context = llmRequest.context as {
      retrievedEvidence: RetrievedEvidence[];
    };
    const cited = context.retrievedEvidence[0];
    if (!cited) {
      throw new Error('expected retrieved evidence');
    }
    return {
      schemaVersion: SCHEMA_VERSION,
      summary: options.summary,
      rootCause: 'test root cause',
      evidenceRefs: [formatEvidenceRef(cited)],
      ...(options.tool
        ? {
            proposedAction: {
              tool: options.tool,
              args: options.args ?? {},
              rationale: 'test rationale',
              risk: 'high',
            },
          }
        : {}),
      outcome: 'resolve',
    };
  };
}

function scriptFor(
  category: 'account_lock' | 'vpn_issue' | 'software_access',
  userId: string,
  deviceId: string,
  message: string,
  diagnose: (llmRequest: { context: unknown }) => unknown,
): FakeLlmScript {
  return {
    triage: [triage(category, userId, deviceId, message)],
    investigate: [
      {
        schemaVersion: SCHEMA_VERSION,
        type: 'finish',
        reason: 'evidence sufficient',
      },
    ],
    diagnose: [diagnose],
  };
}

interface SseMessage {
  event: string;
  data: unknown;
}

function parseSse(text: string): SseMessage[] {
  return text
    .split(/\n\n/)
    .map((block) => block.trim())
    .filter((block) => block.length > 0)
    .map((block) => {
      let event = '';
      const dataLines: string[] = [];
      for (const line of block.split('\n')) {
        if (line.startsWith('event:')) {
          event = line.slice('event:'.length).trim();
        } else if (line.startsWith('data:')) {
          dataLines.push(line.slice('data:'.length).trim());
        }
      }
      return {
        event,
        data: JSON.parse(dataLines.join('\n')) as unknown,
      };
    });
}

describe('Ticket runtime API', () => {
  let docChunks: KnowledgeChunk[];
  let tempRoots: string[] = [];

  beforeAll(async () => {
    docChunks = await loadSandboxDocs(getDefaultDocsDir());
  });

  afterEach(async () => {
    for (const tempRoot of tempRoots) {
      await rm(tempRoot, { recursive: true, force: true });
    }
    tempRoots = [];
  });

  async function createRuntime(
    script: FakeLlmScript,
  ): Promise<RuntimeFixture> {
    const tempRoot = await mkdtemp(join(tmpdir(), 'triageloop-api-'));
    tempRoots.push(tempRoot);
    const runtimeDir = join(tempRoot, 'runtime');
    const seedDir = getDefaultSeedDir();
    await resetRuntimeData({ runtimeDir, seedDir });
    const sandbox = new JsonSandboxStore({ runtimeDir, seedDir });
    const tickets = new JsonTicketStore({ runtimeDir, seedDir });
    const approvals = new JsonApprovalStore({ runtimeDir });
    const runs = new JsonRunStore({ runtimeDir });
    const tools = new ToolRegistry(
      createBuiltinTools({ sandbox, tickets }),
    );
    const retriever = new LexicalRetriever(docChunks);
    const now = () => new Date(NOW);
    let runCounter = 0;
    const agent = new TicketAgent({
      llm: new FakeLlm(script),
      tools,
      tickets,
      approvals,
      runs,
      pausedRuns: new InMemoryPausedRunStore(),
      retriever,
      runIdFactory: () => `run-api-${(runCounter += 1)}`,
      approvalIdFactory: () => 'APR-api-1',
      now,
    });
    const approvalService = new ApprovalService({
      store: approvals,
      now,
      idFactory: () => 'APR-api-created',
    });
    let idCounter = 0;
    const service = new TicketRuntimeService({
      tickets,
      approvals,
      runs,
      agent,
      approvalService,
      now,
      idFactory: () => `ticket-fixed-${(idCounter += 1)}`,
    });
    return { service, sandbox, tickets, tempRoot };
  }

  async function createApp(
    service: TicketRuntimeService,
  ): Promise<INestApplication> {
    const moduleRef = await Test.createTestingModule({
      controllers: [TicketsController, ApprovalsController, RunsController],
      providers: [
        { provide: TICKET_RUNTIME_SERVICE, useValue: service },
        TenantRuntimeResolver,
      ],
    }).compile();
    const app = moduleRef.createNestApplication();
    app.useGlobalFilters(new ApiExceptionFilter());
    await app.init();
    return app;
  }

  it('runs a VPN ticket via API, exposes trace and supports ticket CRUD validation', async () => {
    const { service } = await createRuntime(
      scriptFor(
        'vpn_issue',
        'U1005',
        'D-1005',
        'VPN 连不上，工号 U1005，设备 D-1005',
        diagnoseStep({ summary: 'VPN 服务正常，重连即可。' }),
      ),
    );
    const app = await createApp(service);
    try {
      const runResponse = await request(app.getHttpServer())
        .post('/tickets/T-2002/run')
        .expect(200);
      expect(runResponse.body).toMatchObject({
        ticketId: 'T-2002',
        state: 'Closed',
        outcome: 'resolved',
      });
      const runId = runResponse.body.runId as string;

      const traceResponse = await request(app.getHttpServer())
        .get(`/runs/${runId}`)
        .expect(200);
      expect(traceResponse.body.ticketId).toBe('T-2002');
      expect(traceResponse.body.schemaVersion).toBe(1);
      expect(
        traceResponse.body.events.some(
          (event: { type: string }) => event.type === 'retrieval',
        ),
      ).toBe(true);
      expect(
        traceResponse.body.events.filter(
          (event: { type: string }) => event.type === 'llm_call',
        ).length,
      ).toBeGreaterThanOrEqual(3);

      const ticketResponse = await request(app.getHttpServer())
        .get('/tickets/T-2002')
        .expect(200);
      expect(ticketResponse.body.status).toBe('closed');

      const listResponse = await request(app.getHttpServer())
        .get('/tickets')
        .expect(200);
      expect(Array.isArray(listResponse.body)).toBe(true);
      expect(listResponse.body.length).toBeGreaterThanOrEqual(6);

      const createResponse = await request(app.getHttpServer())
        .post('/tickets')
        .send({ message: 'VPN 连不上', userId: 'U1005' })
        .expect(201);
      expect(createResponse.body).toMatchObject({
        id: 'T-TICKET-F',
        status: 'new',
        channel: 'portal',
        notes: [],
      });

      await request(app.getHttpServer())
        .post('/tickets')
        .send({ message: '重复 ID', id: 'T-2002' })
        .expect(409);

      await request(app.getHttpServer())
        .post('/tickets')
        .send({})
        .expect(400);
    } finally {
      await app.close();
    }
  });

  it('runs account unlock through approval pause, approve, resume and verifies sandbox', async () => {
    const { service, sandbox, tickets } = await createRuntime(
      scriptFor(
        'account_lock',
        'U1008',
        'D-1008',
        '账号被锁了，工号 U1008',
        diagnoseStep({
          summary: '核验通过，建议解锁 U1008。',
          tool: 'unlock_account',
          args: { userId: 'U1008', reason: 'identity verified' },
        }),
      ),
    );
    const app = await createApp(service);
    try {
      const paused = await request(app.getHttpServer())
        .post('/tickets/T-2001/run')
        .expect(200);
      expect(paused.body).toMatchObject({
        state: 'AwaitApproval',
        outcome: 'awaiting_approval',
        pendingApprovalId: 'APR-api-1',
      });
      expect((await sandbox.read()).users.find((u) => u.userId === 'U1008')?.locked).toBe(true);
      expect((await tickets.get('T-2001'))?.status).toBe('awaiting_approval');

      await request(app.getHttpServer())
        .get('/approvals/APR-api-1')
        .expect(200)
        .expect((response) => {
          expect(response.body.status).toBe('pending');
          expect(response.body.tool).toBe('unlock_account');
        });

      const decided = await request(app.getHttpServer())
        .post('/approvals/APR-api-1/decide')
        .send({
          decision: 'approved',
          decidedBy: 'manager',
          reason: 'identity verified',
        })
        .expect(200);
      expect(decided.body.status).toBe('approved');

      await request(app.getHttpServer())
        .post('/approvals/APR-api-1/decide')
        .send({ decision: 'rejected', decidedBy: 'manager' })
        .expect(409);

      const resumed = await request(app.getHttpServer())
        .post(`/runs/${paused.body.runId}/resume`)
        .expect(200);
      expect(resumed.body).toMatchObject({
        state: 'Closed',
        outcome: 'resolved',
      });
      expect((await sandbox.read()).users.find((u) => u.userId === 'U1008')?.locked).toBe(false);
      expect((await tickets.get('T-2001'))?.status).toBe('closed');

      await request(app.getHttpServer())
        .post(`/runs/${paused.body.runId}/resume`)
        .expect(409);
    } finally {
      await app.close();
    }
  });

  it('approves and completes software installation through API', async () => {
    const { service, sandbox, tickets } = await createRuntime(
      scriptFor(
        'software_access',
        'U1006',
        'D-1006',
        '申请为工号 U1006 的设备 D-1006 安装软件 SW-7ZIP',
        diagnoseStep({
          summary: '建议安装 SW-7ZIP。',
          tool: 'install_software',
          args: {
            userId: 'U1006',
            deviceId: 'D-1006',
            softwareId: 'SW-7ZIP',
          },
        }),
      ),
    );
    const app = await createApp(service);
    try {
      const paused = await request(app.getHttpServer())
        .post('/tickets/T-2003/run')
        .expect(200);
      expect(paused.body.outcome).toBe('awaiting_approval');

      await request(app.getHttpServer())
        .post('/approvals/APR-api-1/decide')
        .send({ decision: 'approved', decidedBy: 'manager' })
        .expect(200);
      const resumed = await request(app.getHttpServer())
        .post(`/runs/${paused.body.runId}/resume`)
        .expect(200);
      expect(resumed.body).toMatchObject({
        state: 'Closed',
        outcome: 'resolved',
      });
      expect(
        (await sandbox.read()).devices.find(
          (device) => device.deviceId === 'D-1006',
        )?.installedSoftware,
      ).toContain('SW-7ZIP');
      expect((await tickets.get('T-2003'))?.status).toBe('closed');
    } finally {
      await app.close();
    }
  });

  it('approves with modifiedArgs and executes/verifies the modified action', async () => {
    const { service, sandbox, tickets } = await createRuntime(
      scriptFor(
        'software_access',
        'U1006',
        'D-1006',
        '申请为工号 U1006 的设备 D-1006 安装软件 SW-7ZIP',
        diagnoseStep({
          summary: '建议安装 SW-7ZIP。',
          tool: 'install_software',
          args: {
            userId: 'U1006',
            deviceId: 'D-1006',
            softwareId: 'SW-7ZIP',
          },
        }),
      ),
    );
    const app = await createApp(service);
    try {
      const paused = await request(app.getHttpServer())
        .post('/tickets/T-2003/run')
        .expect(200);
      const modifiedArgs = {
        userId: 'U1006',
        deviceId: 'D-1006',
        softwareId: 'SW-OTHER',
      };
      const decided = await request(app.getHttpServer())
        .post('/approvals/APR-api-1/decide')
        .send({
          decision: 'approved',
          decidedBy: 'manager',
          modifiedArgs,
        })
        .expect(200);
      expect(decided.body).toMatchObject({
        status: 'approved',
        args: modifiedArgs,
        originalArgs: {
          userId: 'U1006',
          deviceId: 'D-1006',
          softwareId: 'SW-7ZIP',
        },
        modified: true,
      });

      const resumed = await request(app.getHttpServer())
        .post(`/runs/${paused.body.runId}/resume`)
        .expect(200);
      expect(resumed.body).toMatchObject({
        state: 'Closed',
        outcome: 'resolved',
      });
      const device = (await sandbox.read()).devices.find(
        (item) => item.deviceId === 'D-1006',
      );
      expect(device?.installedSoftware).toContain('SW-OTHER');
      expect(device?.installedSoftware).not.toContain('SW-7ZIP');
      expect((await tickets.get('T-2003'))?.status).toBe('closed');
    } finally {
      await app.close();
    }
  });

  it('maps rejected approval to escalated without sandbox side effects', async () => {
    const { service, sandbox, tickets } = await createRuntime(
      scriptFor(
        'software_access',
        'U1006',
        'D-1006',
        '申请为工号 U1006 的设备 D-1006 安装软件 SW-7ZIP',
        diagnoseStep({
          summary: '建议安装 SW-7ZIP。',
          tool: 'install_software',
          args: {
            userId: 'U1006',
            deviceId: 'D-1006',
            softwareId: 'SW-7ZIP',
          },
        }),
      ),
    );
    const before = await sandbox.read();
    const app = await createApp(service);
    try {
      const paused = await request(app.getHttpServer())
        .post('/tickets/T-2003/run')
        .expect(200);
      expect(paused.body.outcome).toBe('awaiting_approval');

      await request(app.getHttpServer())
        .post('/approvals/APR-api-1/decide')
        .send({
          decision: 'rejected',
          decidedBy: 'manager',
          reason: 'not allowed',
        })
        .expect(200);

      const resumed = await request(app.getHttpServer())
        .post(`/runs/${paused.body.runId}/resume`)
        .expect(200);
      expect(resumed.body).toMatchObject({
        state: 'Escalated',
        outcome: 'escalate',
      });
      expect(await sandbox.read()).toEqual(before);
      expect((await tickets.get('T-2003'))?.status).toBe('escalated');
    } finally {
      await app.close();
    }
  });

  it('maps unknown resources and invalid decisions to clear HTTP status codes', async () => {
    const { service } = await createRuntime({});
    const app = await createApp(service);
    try {
      await request(app.getHttpServer())
        .get('/tickets/T-NOPE')
        .expect(404);
      await request(app.getHttpServer())
        .post('/tickets/T-NOPE/run')
        .expect(404);
      await request(app.getHttpServer())
        .get('/runs/run-nope')
        .expect(404);
      await request(app.getHttpServer())
        .get('/approvals/APR-nope')
        .expect(404);
      await request(app.getHttpServer())
        .post('/approvals/APR-nope/decide')
        .send({ decision: 'approved', decidedBy: 'manager' })
        .expect(404);
      await request(app.getHttpServer())
        .post('/approvals/APR-nope/decide')
        .send({ decision: 'maybe', decidedBy: '' })
        .expect(400);
      await request(app.getHttpServer())
        .post('/runs/run-nope/resume')
        .expect(409);
    } finally {
      await app.close();
    }
  });

  it('resumes a paused run after a runtime restart using persisted JSON stores', async () => {
    const tempRoot = await mkdtemp(join(tmpdir(), 'triageloop-restart-'));
    tempRoots.push(tempRoot);
    const runtimeDir = join(tempRoot, 'runtime');
    const seedDir = getDefaultSeedDir();
    const docsDir = getDefaultDocsDir();
    await resetRuntimeData({ runtimeDir, seedDir });
    const now = () => new Date(NOW);

    const serviceA = await createDefaultTicketRuntimeService({
      runtimeDir,
      seedDir,
      docsDir,
      llm: new FakeLlm(
        scriptFor(
          'account_lock',
          'U1008',
          'D-1008',
          '账号被锁了，工号 U1008',
          diagnoseStep({
            summary: '核验通过，建议解锁 U1008。',
            tool: 'unlock_account',
            args: { userId: 'U1008', reason: 'identity verified' },
          }),
        ),
      ),
      retriever: new LexicalRetriever(docChunks),
      now,
      runIdFactory: () => 'run-restart',
      approvalIdFactory: () => 'APR-restart',
      idFactory: () => 'ticket-restart',
    });
    const appA = await createApp(serviceA);
    const paused = await request(appA.getHttpServer())
      .post('/tickets/T-2001/run')
      .expect(200);
    expect(paused.body).toMatchObject({
      runId: 'run-restart',
      outcome: 'awaiting_approval',
    });
    await appA.close();

    const serviceB = await createDefaultTicketRuntimeService({
      runtimeDir,
      seedDir,
      docsDir,
      llm: new FakeLlm({}),
      retriever: new LexicalRetriever(docChunks),
      now,
    });
    const appB = await createApp(serviceB);
    try {
      await request(appB.getHttpServer())
        .post('/approvals/APR-restart/decide')
        .send({ decision: 'approved', decidedBy: 'manager' })
        .expect(200);
      const resumed = await request(appB.getHttpServer())
        .post('/runs/run-restart/resume')
        .expect(200);
      expect(resumed.body).toMatchObject({
        state: 'Closed',
        outcome: 'resolved',
      });
      expect(
        (await new JsonSandboxStore({ runtimeDir, seedDir }).read()).users.find(
          (user) => user.userId === 'U1008',
        )?.locked,
      ).toBe(false);
      expect(
        (await new JsonTicketStore({ runtimeDir, seedDir }).get('T-2001'))
          ?.status,
      ).toBe('closed');
    } finally {
      await appB.close();
    }
  });

  it('streams a live run over SSE and replays the persisted trace', async () => {
    const tempRoot = await mkdtemp(join(tmpdir(), 'triageloop-sse-'));
    tempRoots.push(tempRoot);
    const runtimeDir = join(tempRoot, 'runtime');
    const seedDir = getDefaultSeedDir();
    const docsDir = getDefaultDocsDir();
    await resetRuntimeData({ runtimeDir, seedDir });

    const service = await createDefaultTicketRuntimeService({
      runtimeDir,
      seedDir,
      docsDir,
      llm: new FakeLlm(
        scriptFor(
          'vpn_issue',
          'U1005',
          'D-1005',
          'VPN 连不上，工号 U1005，设备 D-1005',
          diagnoseStep({ summary: 'VPN 服务正常，重连即可。' }),
        ),
      ),
      retriever: new LexicalRetriever(docChunks),
      now: () => new Date(NOW),
      runIdFactory: () => 'run-sse',
      idFactory: () => 'ticket-sse',
    });
    const app = await createApp(service);
    try {
      const liveResponse = await request(app.getHttpServer())
        .get('/tickets/T-2002/stream')
        .expect(200)
        .expect('Content-Type', /text\/event-stream/);
      const liveMessages = parseSse(liveResponse.text);
      expect(liveMessages[0]).toEqual({
        event: 'run_started',
        data: { runId: 'run-sse', ticketId: 'T-2002' },
      });
      expect(liveMessages.at(-1)?.event).toBe('result');
      const liveTraceMessages = liveMessages.filter(
        (message) => message.event === 'trace',
      );
      const resultMessage = liveMessages.at(-1);
      if (!resultMessage) {
        throw new Error('expected result SSE message');
      }
      expect(resultMessage.data).toMatchObject({
        runId: 'run-sse',
        ticketId: 'T-2002',
        state: 'Closed',
        outcome: 'resolved',
      });
      const resultTrace = (
        resultMessage.data as {
          trace: { events: Array<{ seq: number }> };
        }
      ).trace;
      expect(liveTraceMessages).toHaveLength(resultTrace.events.length);

      const replayResponse = await request(app.getHttpServer())
        .get('/runs/run-sse/stream')
        .expect(200)
        .expect('Content-Type', /text\/event-stream/);
      const replayMessages = parseSse(replayResponse.text);
      expect(replayMessages.at(-1)).toEqual({
        event: 'done',
        data: { runId: 'run-sse', ticketId: 'T-2002' },
      });
      const replayTraceMessages = replayMessages.filter(
        (message) => message.event === 'trace',
      );
      expect(
        replayTraceMessages.map(
          (message) => (message.data as { event: unknown }).event,
        ),
      ).toEqual(resultTrace.events);

      await request(app.getHttpServer())
        .get('/tickets/T-2002')
        .expect(200)
        .expect((response) => {
          expect(response.body.status).toBe('closed');
        });
      await request(app.getHttpServer())
        .get('/tickets/T-NOPE/stream')
        .expect(404);
      await request(app.getHttpServer())
        .get('/runs/run-nope/stream')
        .expect(404);
    } finally {
      await app.close();
    }
  });

  it('ends the SSE stream with run_error when the LLM is not configured', async () => {
    const tempRoot = await mkdtemp(join(tmpdir(), 'triageloop-sse-error-'));
    tempRoots.push(tempRoot);
    const runtimeDir = join(tempRoot, 'runtime');
    const seedDir = getDefaultSeedDir();
    await resetRuntimeData({ runtimeDir, seedDir });
    const service = await createDefaultTicketRuntimeService({
      runtimeDir,
      seedDir,
      docsDir: getDefaultDocsDir(),
      llm: new UnavailableLlmClient(),
      retriever: new LexicalRetriever(docChunks),
      now: () => new Date(NOW),
      runIdFactory: () => 'run-sse-error',
    });
    const app = await createApp(service);
    try {
      const response = await request(app.getHttpServer())
        .get('/tickets/T-2002/stream')
        .expect(200)
        .expect('Content-Type', /text\/event-stream/);
      const messages = parseSse(response.text);
      expect(messages[0]?.event).toBe('run_started');
      expect(messages.some((message) => message.event === 'trace')).toBe(true);
      const last = messages.at(-1);
      if (!last) {
        throw new Error('expected run_error SSE message');
      }
      expect(last.event).toBe('run_error');
      expect(last.data).toMatchObject({ statusCode: 503 });
      expect(
        (last.data as { message?: string }).message,
      ).toContain('LLM_');
      expect(
        messages.some((message) => message.event === 'result'),
      ).toBe(false);
    } finally {
      await app.close();
    }
  });

  it('keeps AppModule health working and maps unconfigured LLM runs to 503', async () => {
    const tempRoot = await mkdtemp(join(tmpdir(), 'triageloop-app-'));
    tempRoots.push(tempRoot);
    const runtimeDir = join(tempRoot, 'runtime');
    const seedDir = getDefaultSeedDir();
    await resetRuntimeData({ runtimeDir, seedDir });

    const envKeys = [
      'TRIAGELOOP_RUNTIME_DIR',
      'TRIAGELOOP_RUNTIME_STORE',
      'TRIAGELOOP_AUTH_TOKENS',
      'LLM_BASE_URL',
      'LLM_MODEL',
      'LLM_API_KEY',
      'LLM_PROVIDER',
      'EMBEDDING_MODEL_PATH',
    ];
    const previous = new Map<string, string | undefined>();
    for (const key of envKeys) {
      previous.set(key, process.env[key]);
    }
    process.env.TRIAGELOOP_RUNTIME_DIR = runtimeDir;
    for (const key of envKeys.slice(1)) {
      delete process.env[key];
    }

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    const app = moduleRef.createNestApplication();
    try {
      await app.init();
      await request(app.getHttpServer())
        .get('/health')
        .expect(200)
        .expect('TriageLoop API is ready');

      const runResponse = await request(app.getHttpServer())
        .post('/tickets/T-2002/run')
        .expect(503);
      expect(runResponse.body.message).toContain('LLM_');
    } finally {
      await app.close();
      for (const [key, value] of previous) {
        if (value === undefined) {
          delete process.env[key];
        } else {
          process.env[key] = value;
        }
      }
    }
  });
});
