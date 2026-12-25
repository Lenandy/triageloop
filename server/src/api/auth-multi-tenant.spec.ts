import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../app.module';
import { createTenantAwareTicketRuntimeService } from '../composition/app-runtime';
import {
  AUTH_CONFIG,
  createAuthConfig,
  type AuthConfig,
} from '../auth';
import {
  getDefaultDocsDir,
  getDefaultSeedDir,
  loadSandboxDocs,
  resetRuntimeData,
} from '../infra';
import { FakeLlm } from '../llm';
import { LexicalRetriever, type KnowledgeChunk } from '../rag';
import {
  TICKET_RUNTIME_SERVICE,
  type TicketRuntimeOperations,
} from '../runtime';
import {
  ApiExceptionFilter,
  ApprovalsController,
  AuthController,
  RunsController,
  TenantRuntimeResolver,
  TicketsController,
} from './index';

const AUTH_ENV = {
  TRIAGELOOP_AUTH_TOKENS: JSON.stringify([
    {
      token: 'acme-agent-token',
      tenantId: 'acme',
      userId: 'alice',
      role: 'agent',
    },
    {
      token: 'beta-agent-token',
      tenantId: 'beta',
      userId: 'bob',
      role: 'agent',
    },
    {
      token: 'acme-viewer-token',
      tenantId: 'acme',
      userId: 'carol',
      role: 'viewer',
    },
    {
      token: 'acme-admin-token',
      tenantId: 'acme',
      userId: 'dave',
      role: 'admin',
    },
  ]),
};

describe('API auth and basic multi-tenant isolation', () => {
  let tempRoot: string;
  let runtimeDir: string;
  let seedDir: string;
  let docsDir: string;
  let docChunks: KnowledgeChunk[];
  let registry: Awaited<ReturnType<typeof createTenantAwareTicketRuntimeService>>;
  let authConfig: AuthConfig;
  const apps: INestApplication[] = [];

  beforeAll(async () => {
    docsDir = getDefaultDocsDir();
    docChunks = await loadSandboxDocs(docsDir);
  });

  beforeEach(async () => {
    tempRoot = await mkdtemp(join(tmpdir(), 'triageloop-auth-'));
    runtimeDir = join(tempRoot, 'runtime');
    seedDir = getDefaultSeedDir();
    await resetRuntimeData({ runtimeDir, seedDir });
    registry = await createTenantAwareTicketRuntimeService({
      runtimeDir,
      seedDir,
      docsDir,
      llm: new FakeLlm({}),
      retriever: new LexicalRetriever(docChunks),
    });
    authConfig = createAuthConfig(AUTH_ENV);
  });

  afterEach(async () => {
    while (apps.length > 0) {
      const app = apps.pop();
      if (app) {
        await app.close();
      }
    }
    await rm(tempRoot, { recursive: true, force: true });
  });

  async function createApp(
    runtime: TicketRuntimeOperations,
    config?: AuthConfig,
  ): Promise<INestApplication> {
    const moduleRef = await Test.createTestingModule({
      controllers: [
        AuthController,
        TicketsController,
        ApprovalsController,
        RunsController,
      ],
      providers: [
        { provide: TICKET_RUNTIME_SERVICE, useValue: runtime },
        TenantRuntimeResolver,
        ...(config ? [{ provide: AUTH_CONFIG, useValue: config }] : []),
      ],
    }).compile();
    const app = moduleRef.createNestApplication();
    app.useGlobalFilters(new ApiExceptionFilter());
    await app.init();
    apps.push(app);
    return app;
  }

  it('exposes /auth/me for local mode and authenticated principals', async () => {
    const localApp = await createApp(registry);
    const local = await request(localApp.getHttpServer())
      .get('/auth/me')
      .expect(200);
    expect(local.body).toEqual({
      authEnabled: false,
      principal: { tenantId: 'default', userId: 'local', role: 'admin' },
    });

    const app = await createApp(registry, authConfig);
    const server = app.getHttpServer();
    await request(server).get('/auth/me').expect(401);
    await request(server)
      .get('/auth/me')
      .set('Authorization', 'Bearer wrong-token')
      .expect(401);
    const acme = await request(server)
      .get('/auth/me')
      .set('Authorization', 'Bearer acme-agent-token')
      .expect(200);
    expect(acme.body).toEqual({
      authEnabled: true,
      principal: { tenantId: 'acme', userId: 'alice', role: 'agent' },
    });
    const viewer = await request(server)
      .get('/auth/me')
      .set('X-API-Key', 'acme-viewer-token')
      .expect(200);
    expect(viewer.body).toEqual({
      authEnabled: true,
      principal: { tenantId: 'acme', userId: 'carol', role: 'viewer' },
    });
  });

  it('returns 401 for missing/invalid tokens and accepts Bearer and X-API-Key', async () => {
    const app = await createApp(registry, authConfig);
    const server = app.getHttpServer();

    await request(server).get('/tickets').expect(401);
    await request(server)
      .get('/tickets')
      .set('Authorization', 'Bearer wrong-token')
      .expect(401);
    await request(server).get('/tickets').set('X-API-Key', '').expect(401);

    const acme = await request(server)
      .get('/tickets')
      .set('Authorization', 'Bearer acme-agent-token')
      .expect(200);
    expect(acme.body).toHaveLength(6);
    const beta = await request(server)
      .get('/tickets')
      .set('X-API-Key', 'beta-agent-token')
      .expect(200);
    expect(beta.body).toHaveLength(6);
  });

  it('makes viewer read-only and treats ticket streaming as a mutation', async () => {
    const app = await createApp(registry, authConfig);
    const server = app.getHttpServer();

    await request(server)
      .get('/tickets')
      .set('Authorization', 'Bearer acme-viewer-token')
      .expect(200);
    await request(server)
      .get('/tickets/T-2001')
      .set('Authorization', 'Bearer acme-viewer-token')
      .expect(200);
    await request(server)
      .post('/tickets')
      .set('Authorization', 'Bearer acme-viewer-token')
      .send({ message: 'viewer cannot create' })
      .expect(403);
    await request(server)
      .get('/tickets/T-2001/stream')
      .set('Authorization', 'Bearer acme-viewer-token')
      .expect(403);
    await request(server)
      .get('/tickets/T-2001/STREAM')
      .set('Authorization', 'Bearer acme-viewer-token')
      .expect(403);
    await request(server)
      .post('/tickets/T-2001/run')
      .set('Authorization', 'Bearer acme-viewer-token')
      .expect(403);
  });

  it('isolates tickets per tenant and auto-initializes tenant runtime data', async () => {
    const app = await createApp(registry, authConfig);
    const server = app.getHttpServer();

    const created = await request(server)
      .post('/tickets')
      .set('Authorization', 'Bearer acme-agent-token')
      .send({ message: 'acme only ticket', userId: 'U1008' })
      .expect(201);
    const ticketId = created.body.id as string;
    expect(ticketId).toMatch(/^T-/);
    expect(existsSync(join(runtimeDir, 'tenants', 'acme', 'tickets.json'))).toBe(
      true,
    );

    const acmeList = await request(server)
      .get('/tickets')
      .set('Authorization', 'Bearer acme-agent-token')
      .expect(200);
    expect(acmeList.body).toHaveLength(7);
    expect(
      acmeList.body.some((ticket: { id: string }) => ticket.id === ticketId),
    ).toBe(true);

    const betaList = await request(server)
      .get('/tickets')
      .set('X-API-Key', 'beta-agent-token')
      .expect(200);
    expect(betaList.body).toHaveLength(6);
    expect(
      betaList.body.some((ticket: { id: string }) => ticket.id === ticketId),
    ).toBe(false);
    await request(server)
      .get(`/tickets/${ticketId}`)
      .set('X-API-Key', 'beta-agent-token')
      .expect(404);
    await request(server)
      .get(`/tickets/${ticketId}`)
      .set('Authorization', 'Bearer acme-agent-token')
      .expect(200);
  });

  it('rejects unsafe tenant ids and keeps anonymous local mode compatible', async () => {
    await expect(registry.forTenant('../escape')).rejects.toThrow(
      'Invalid tenantId',
    );
    await expect(registry.forTenant('')).rejects.toThrow('Invalid tenantId');
    await expect(registry.forTenant('a/b')).rejects.toThrow('Invalid tenantId');

    const app = await createApp(registry);
    const server = app.getHttpServer();
    const list = await request(server).get('/tickets').expect(200);
    expect(list.body).toHaveLength(6);
    const created = await request(server)
      .post('/tickets')
      .send({ message: 'local mode ticket' })
      .expect(201);
    expect(created.body.message).toBe('local mode ticket');
  });

  it('resets existing tenant directories with resetRuntimeData', async () => {
    const app = await createApp(registry, authConfig);
    const server = app.getHttpServer();
    const created = await request(server)
      .post('/tickets')
      .set('Authorization', 'Bearer acme-agent-token')
      .send({ message: 'temporary tenant ticket' })
      .expect(201);
    const ticketId = created.body.id as string;
    expect(existsSync(join(runtimeDir, 'tenants', 'acme'))).toBe(true);

    const result = await resetRuntimeData({ runtimeDir, seedDir });
    expect(
      result.resetFiles.some((file) =>
        file.endsWith(join('tenants', 'acme', 'tickets.json')),
      ),
    ).toBe(true);

    const list = await request(server)
      .get('/tickets')
      .set('Authorization', 'Bearer acme-agent-token')
      .expect(200);
    expect(list.body).toHaveLength(6);
    expect(
      list.body.some((ticket: { id: string }) => ticket.id === ticketId),
    ).toBe(false);
  });

  it('keeps /health public when auth is enabled through AppModule', async () => {
    const envKeys = [
      'TRIAGELOOP_AUTH_TOKENS',
      'TRIAGELOOP_RUNTIME_DIR',
      'TRIAGELOOP_RUNTIME_STORE',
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
    process.env.TRIAGELOOP_AUTH_TOKENS = AUTH_ENV.TRIAGELOOP_AUTH_TOKENS;
    process.env.TRIAGELOOP_RUNTIME_DIR = runtimeDir;
    for (const key of envKeys.slice(2)) {
      delete process.env[key];
    }

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    const app = moduleRef.createNestApplication();
    apps.push(app);
    try {
      await app.init();
      const server = app.getHttpServer();
      await request(server)
        .get('/health')
        .expect(200)
        .expect('TriageLoop API is ready');
      await request(server).get('/tickets').expect(401);
      const authorized = await request(server)
        .get('/tickets')
        .set('Authorization', 'Bearer acme-agent-token')
        .expect(200);
      expect(authorized.body).toHaveLength(6);
    } finally {
      await app.close();
      apps.pop();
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
