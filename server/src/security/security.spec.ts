import {
  Body,
  Controller,
  Get,
  INestApplication,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { Request, Response } from 'express';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import { AUTH_CONFIG, createAuthConfig } from '../auth';
import { AuthGuard, getRequestPrincipal } from '../api/auth.guard';
import { AUDIT_LOG, AuditLog, type AuditRecord } from './audit-log';
import { RATE_LIMIT_NOW, RateLimitGuard } from './rate-limit.guard';
import {
  SECURITY_CONFIG,
  createSecurityConfig,
  type SecurityConfig,
} from './security-config';
import { configureHttpSecurity } from './security.middleware';

@Controller()
class TestHealthController {
  @Get('health')
  health(): string {
    return 'ok';
  }
}

@Controller('auth')
@UseGuards(RateLimitGuard, AuthGuard)
class TestAuthController {
  @Get('me')
  me(@Req() req: Request) {
    return { principal: getRequestPrincipal(req) };
  }
}

@Controller('tickets')
@UseGuards(RateLimitGuard, AuthGuard)
class TestTicketsController {
  @Get()
  list(@Req() req: Request) {
    return { tickets: [], principal: getRequestPrincipal(req) };
  }

  @Post()
  create(@Body() body: unknown, @Req() req: Request) {
    return { created: true, principal: getRequestPrincipal(req), body };
  }

  @Get(':id/stream')
  stream(@Res() res: Response): void {
    res.setHeader('Content-Type', 'text/event-stream');
    res.write('event: done\ndata: {}\n\n');
    res.end();
  }
}

@Controller('approvals')
@UseGuards(RateLimitGuard, AuthGuard)
class TestApprovalsController {
  @Post(':id/decide')
  decide(@Req() req: Request) {
    return { decided: true, principal: getRequestPrincipal(req) };
  }
}

@Controller('runs')
@UseGuards(RateLimitGuard, AuthGuard)
class TestRunsController {
  @Post(':runId/resume')
  resume(@Req() req: Request) {
    return { resumed: true, principal: getRequestPrincipal(req) };
  }
}

const ALICE_TOKEN = 'secret-alice-token';
const VIEWER_TOKEN = 'secret-viewer-token';
const EXPIRED_TOKEN = 'secret-expired-token';
const BOB_TOKEN = 'secret-bob-token';
const BODY_SECRET = 'secret-body-marker-do-not-audit';

function authTokens(includeBob = false): string {
  const entries = [
    {
      token: ALICE_TOKEN,
      tenantId: 'acme',
      userId: 'alice',
      role: 'agent',
      expiresAt: '2099-01-01T00:00:00.000Z',
    },
    {
      token: VIEWER_TOKEN,
      tenantId: 'acme',
      userId: 'carol',
      role: 'viewer',
      expiresAt: '2099-01-01T00:00:00.000Z',
    },
    {
      token: EXPIRED_TOKEN,
      tenantId: 'acme',
      userId: 'expired',
      role: 'agent',
      expiresAt: '2000-01-01T00:00:00.000Z',
    },
  ];
  if (includeBob) {
    entries.push({
      token: BOB_TOKEN,
      tenantId: 'beta',
      userId: 'bob',
      role: 'agent',
      expiresAt: '2099-01-01T00:00:00.000Z',
    });
  }
  return JSON.stringify(entries);
}

async function readAuditRecords(path: string): Promise<AuditRecord[]> {
  try {
    const raw = await readFile(path, 'utf8');
    return raw
      .trim()
      .split(/\r?\n/)
      .filter((line) => line.length > 0)
      .map((line) => JSON.parse(line) as AuditRecord);
  } catch {
    return [];
  }
}

async function settleAudit(auditLog: AuditLog): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 10));
  await auditLog.flush();
}

describe('security middleware and guards', () => {
  const tempRoots: string[] = [];
  const apps: INestApplication[] = [];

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
    env: NodeJS.ProcessEnv;
    now?: { value: number };
    auditPath?: string;
  }): Promise<{
    app: INestApplication;
    auditLog: AuditLog;
    auditPath: string;
    securityConfig: SecurityConfig;
    setNow: (value: number) => void;
  }> {
    const tempRoot = await mkdtemp(join(tmpdir(), 'triageloop-security-'));
    tempRoots.push(tempRoot);
    const auditPath =
      options.auditPath ?? join(tempRoot, 'audit', 'audit.jsonl');
    const env: NodeJS.ProcessEnv = {
      ...options.env,
      TRIAGELOOP_AUDIT_LOG_PATH: auditPath,
    };
    const securityConfig = createSecurityConfig(env);
    const authConfig = createAuthConfig(env);
    const auditLog = new AuditLog(
      options.auditPath ?? securityConfig.auditLogPath,
    );
    const nowState = options.now ?? { value: Date.now() };
    const moduleRef = await Test.createTestingModule({
      controllers: [
        TestHealthController,
        TestAuthController,
        TestTicketsController,
        TestApprovalsController,
        TestRunsController,
      ],
      providers: [
        { provide: SECURITY_CONFIG, useValue: securityConfig },
        { provide: AUTH_CONFIG, useValue: authConfig },
        { provide: AUDIT_LOG, useValue: auditLog },
        { provide: RATE_LIMIT_NOW, useValue: () => nowState.value },
      ],
    }).compile();
    const app = moduleRef.createNestApplication();
    configureHttpSecurity(app, securityConfig, auditLog);
    await app.init();
    apps.push(app);
    return {
      app,
      auditLog,
      auditPath,
      securityConfig,
      setNow: (value: number) => {
        nowState.value = value;
      },
    };
  }

  it('sets security headers/CORS, rejects expired tokens and audits without secrets', async () => {
    const { app, auditLog, auditPath } = await createApp({
      env: {
        TRIAGELOOP_AUTH_TOKENS: authTokens(),
        TRIAGELOOP_RATE_LIMIT_MAX: '100',
        TRIAGELOOP_RATE_LIMIT_WINDOW_MS: '60000',
        TRIAGELOOP_CORS_ORIGINS: 'https://app.example.com',
      },
    });
    const server = app.getHttpServer();
    const assertHeaders = (headers: Record<string, string>) => {
      expect(headers['x-content-type-options']).toBe('nosniff');
      expect(headers['x-frame-options']).toBe('DENY');
      expect(headers['referrer-policy']).toBe('no-referrer');
      expect(headers['content-security-policy']).toBe(
        "default-src 'none'; frame-ancestors 'none'",
      );
      expect(headers['permissions-policy']).toContain('camera=()');
      expect(headers['cross-origin-resource-policy']).toBe('same-site');
      expect(headers['x-powered-by']).toBeUndefined();
    };

    const health = await request(server).get('/health').expect(200);
    assertHeaders(health.headers);

    const preflight = await request(server)
      .options('/tickets')
      .set('Origin', 'https://app.example.com')
      .set('Access-Control-Request-Method', 'POST')
      .set('Access-Control-Request-Headers', 'authorization')
      .expect(204);
    expect(preflight.headers['access-control-allow-origin']).toBe(
      'https://app.example.com',
    );
    expect(preflight.headers['access-control-allow-methods']).toContain(
      'POST',
    );
    expect(preflight.headers['access-control-allow-headers']).toContain(
      'Authorization',
    );
    expect(preflight.headers.vary).toBe('Origin');

    const disallowedPreflight = await request(server)
      .options('/tickets')
      .set('Origin', 'https://evil.example.com')
      .expect(204);
    expect(
      disallowedPreflight.headers['access-control-allow-origin'],
    ).toBeUndefined();

    const unauthorized = await request(server)
      .get('/tickets')
      .set('Origin', 'https://app.example.com')
      .expect(401);
    assertHeaders(unauthorized.headers);
    expect(unauthorized.headers['access-control-allow-origin']).toBe(
      'https://app.example.com',
    );

    await request(server)
      .get('/tickets')
      .set('Authorization', `Bearer ${EXPIRED_TOKEN}`)
      .expect(401);

    const created = await request(server)
      .post('/tickets')
      .set('Authorization', `Bearer ${ALICE_TOKEN}`)
      .send({ message: BODY_SECRET })
      .expect(201);
    expect(created.body).toMatchObject({
      created: true,
      principal: { tenantId: 'acme', userId: 'alice', role: 'agent' },
    });

    const forbidden = await request(server)
      .post('/tickets')
      .set('Authorization', `Bearer ${VIEWER_TOKEN}`)
      .send({ message: BODY_SECRET })
      .expect(403);
    assertHeaders(forbidden.headers);

    const sse = await request(server)
      .get('/tickets/T-1/stream')
      .set('Authorization', `Bearer ${ALICE_TOKEN}`)
      .expect(200)
      .expect('Content-Type', /text\/event-stream/);
    assertHeaders(sse.headers);

    await request(server)
      .post('/approvals/APR-1/decide')
      .set('Authorization', `Bearer ${ALICE_TOKEN}`)
      .send({ decision: 'approved' })
      .expect(201);
    await request(server)
      .post('/runs/run-1/resume')
      .set('Authorization', `Bearer ${ALICE_TOKEN}`)
      .expect(201);

    await settleAudit(auditLog);
    const records = await readAuditRecords(auditPath);
    const actions = records.map((record) => record.action);
    expect(actions).toEqual(
      expect.arrayContaining([
        'auth.failure',
        'ticket.create',
        'auth.forbidden',
        'ticket.stream',
        'approval.decide',
        'run.resume',
      ]),
    );
    const createdRecord = records.find(
      (record) => record.action === 'ticket.create',
    );
    expect(createdRecord).toMatchObject({
      method: 'POST',
      path: '/tickets',
      statusCode: 201,
      tenantId: 'acme',
      userId: 'alice',
      role: 'agent',
    });
    expect(typeof createdRecord?.durationMs).toBe('number');
    expect(typeof createdRecord?.timestamp).toBe('string');
    const forbiddenRecord = records.find(
      (record) => record.action === 'auth.forbidden',
    );
    expect(forbiddenRecord).toMatchObject({
      statusCode: 403,
      tenantId: 'acme',
      userId: 'carol',
      role: 'viewer',
    });
    const rawAudit = await readFile(auditPath, 'utf8');
    for (const secret of [
      ALICE_TOKEN,
      VIEWER_TOKEN,
      EXPIRED_TOKEN,
      BOB_TOKEN,
      BODY_SECRET,
    ]) {
      expect(rawAudit).not.toContain(secret);
    }
  });

  it('limits per principal and per IP with Retry-After, excluding health and preflight', async () => {
    const now = { value: 1_700_000_000_000 };
    const { app, auditLog, auditPath, setNow } = await createApp({
      env: {
        TRIAGELOOP_AUTH_TOKENS: authTokens(true),
        TRIAGELOOP_RATE_LIMIT_MAX: '2',
        TRIAGELOOP_RATE_LIMIT_WINDOW_MS: '60000',
        TRIAGELOOP_CORS_ORIGINS: 'https://app.example.com',
      },
      now,
    });
    const server = app.getHttpServer();

    await request(server)
      .get('/tickets')
      .set('Authorization', `Bearer ${ALICE_TOKEN}`)
      .expect(200);
    await request(server)
      .get('/tickets')
      .set('Authorization', `Bearer ${ALICE_TOKEN}`)
      .expect(200);
    const limited = await request(server)
      .get('/tickets')
      .set('Authorization', `Bearer ${ALICE_TOKEN}`)
      .expect(429);
    expect(limited.headers['retry-after']).toBeDefined();
    expect(Number(limited.headers['retry-after'])).toBeGreaterThanOrEqual(1);
    expect(limited.headers['x-content-type-options']).toBe('nosniff');

    await request(server)
      .get('/tickets')
      .set('Authorization', `Bearer ${BOB_TOKEN}`)
      .expect(200);
    await request(server)
      .get('/auth/me')
      .set('Authorization', `Bearer ${BOB_TOKEN}`)
      .expect(200);

    for (let index = 0; index < 3; index += 1) {
      await request(server)
        .options('/tickets')
        .set('Origin', 'https://app.example.com')
        .expect(204);
    }
    await request(server).get('/health').expect(200);

    await request(server)
      .get('/tickets')
      .set('Authorization', `Bearer ${BOB_TOKEN}`)
      .expect(429);

    setNow(now.value + 60_000);
    await request(server)
      .get('/tickets')
      .set('Authorization', `Bearer ${ALICE_TOKEN}`)
      .expect(200);

    await request(server).get('/tickets').set('Authorization', 'Bearer bad-1').expect(401);
    await request(server).get('/tickets').set('Authorization', 'Bearer bad-2').expect(401);
    await request(server).get('/tickets').set('Authorization', 'Bearer bad-3').expect(429);

    await settleAudit(auditLog);
    const records = await readAuditRecords(auditPath);
    expect(
      records.some(
        (record) =>
          record.action === 'rate.limited' && record.statusCode === 429,
      ),
    ).toBe(true);
    expect(
      records.some(
        (record) =>
          record.action === 'auth.failure' && record.statusCode === 401,
      ),
    ).toBe(true);
    const rawAudit = await readFile(auditPath, 'utf8');
    expect(rawAudit).not.toContain('bad-1');
    expect(rawAudit).not.toContain('bad-2');
  });

  it('limits local unauthenticated mode by client IP and keeps health public', async () => {
    const { app } = await createApp({
      env: {
        TRIAGELOOP_AUTH_TOKENS: '',
        TRIAGELOOP_RATE_LIMIT_MAX: '1',
        TRIAGELOOP_RATE_LIMIT_WINDOW_MS: '60000',
      },
    });
    const server = app.getHttpServer();
    await request(server).get('/tickets').expect(200);
    await request(server).get('/tickets').expect(429);
    await request(server).get('/health').expect(200);
  });

  it('keeps API responses working when audit log writes fail', async () => {
    const tempRoot = await mkdtemp(join(tmpdir(), 'triageloop-audit-fail-'));
    tempRoots.push(tempRoot);
    const directoryAsLogPath = tempRoot;
    const { app, auditLog } = await createApp({
      env: {
        TRIAGELOOP_AUTH_TOKENS: authTokens(),
        TRIAGELOOP_RATE_LIMIT_MAX: '100',
        TRIAGELOOP_RATE_LIMIT_WINDOW_MS: '60000',
      },
      auditPath: directoryAsLogPath,
    });
    const server = app.getHttpServer();
    await request(server)
      .post('/tickets')
      .set('Authorization', `Bearer ${ALICE_TOKEN}`)
      .send({ message: BODY_SECRET })
      .expect(201);
    await request(server).get('/tickets').expect(401);
    await settleAudit(auditLog);
  });
});
