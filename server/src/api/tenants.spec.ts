import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import { createTenantAwareTicketRuntimeService } from '../composition/app-runtime';
import {
  AUTH_CONFIG,
  createAuthConfig,
} from '../auth';
import {
  AUDIT_LOG,
  AuditLog,
  SECURITY_CONFIG,
  configureHttpSecurity,
  createSecurityConfig,
  type AuditRecord,
} from '../security';
import {
  getDefaultSeedDir,
  resetRuntimeData,
  resolveRuntimeStoreKind,
} from '../infra';
import type { TenantRuntimeRegistry } from '../runtime';
import {
  TENANT_ADMIN_CONFIG,
  TENANT_MANAGEMENT_SERVICE,
  TenantManagementService,
  createTenantAdminConfig,
} from '../tenants';
import { ApiExceptionFilter } from './api-exception.filter';
import { TenantsController } from './tenants.controller';

describe('TenantsController API', () => {
  const apps: INestApplication[] = [];
  const tempRoots: string[] = [];
  const seedDir = getDefaultSeedDir();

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
    platformAdmins?: string;
    staticTokens?: string;
    auditLog?: AuditLog;
    securityConfig?: ReturnType<typeof createSecurityConfig>;
  }): Promise<{
    app: INestApplication;
    registry: TenantRuntimeRegistry;
    runtimeDir: string;
    auditPath: string;
  }> {
    const tempRoot = await mkdtemp(join(tmpdir(), 'triageloop-tenant-api-'));
    tempRoots.push(tempRoot);
    const runtimeDir = join(tempRoot, 'runtime');
    const auditPath = join(tempRoot, 'audit', 'audit.jsonl');
    await resetRuntimeData({ runtimeDir, seedDir, all: true });
    const registry = await createTenantAwareTicketRuntimeService({
      runtimeDir,
      seedDir,
      runtimeStore: 'json',
      env: {},
      allowUnconfiguredLlm: true,
    });
    const adminEnv: NodeJS.ProcessEnv =
      options.platformAdmins !== undefined
        ? { TRIAGELOOP_PLATFORM_ADMINS: options.platformAdmins }
        : {};
    const authEnv: NodeJS.ProcessEnv =
      options.staticTokens !== undefined
        ? { TRIAGELOOP_AUTH_TOKENS: options.staticTokens }
        : {};
    const adminConfig = createTenantAdminConfig(adminEnv);
    const authConfig = createAuthConfig(authEnv);
    const service = new TenantManagementService({
      runtime: registry,
      adminConfig,
      authConfig,
      runtimeDir,
      seedDir,
      storageKind: resolveRuntimeStoreKind({}),
    });
    const auditLog = options.auditLog ?? new AuditLog(auditPath);
    const securityConfig =
      options.securityConfig ??
      createSecurityConfig({
        TRIAGELOOP_AUDIT_LOG_PATH: auditPath,
      });
    const moduleRef = await Test.createTestingModule({
      controllers: [TenantsController],
      providers: [
        { provide: TENANT_ADMIN_CONFIG, useValue: adminConfig },
        { provide: TENANT_MANAGEMENT_SERVICE, useValue: service },
        { provide: AUTH_CONFIG, useValue: authConfig },
        { provide: AUDIT_LOG, useValue: auditLog },
        { provide: SECURITY_CONFIG, useValue: securityConfig },
      ],
    }).compile();
    const app = moduleRef.createNestApplication();
    app.useGlobalFilters(new ApiExceptionFilter());
    configureHttpSecurity(app, securityConfig, auditLog);
    await app.init();
    apps.push(app);
    return { app, registry, runtimeDir, auditPath };
  }

  it('supports local admin list/create/reset and audits tenant operations', async () => {
    const { app, auditPath, registry } = await createApp({});
    const server = app.getHttpServer();

    const list = await request(server).get('/tenants').expect(200);
    expect(Array.isArray(list.body)).toBe(true);
    expect(list.body.some((item: { tenantId: string }) => item.tenantId === 'default')).toBe(true);

    const created = await request(server)
      .post('/tenants')
      .send({ tenantId: 'acme' })
      .expect(201);
    expect(created.body).toMatchObject({
      tenantId: 'acme',
      initialized: true,
      ticketCount: expect.any(Number),
    });
    const seedCount = created.body.ticketCount as number;
    const acmeRuntime = await registry.forTenant('acme');
    await acmeRuntime.createTicket({ message: 'custom' });
    const reset = await request(server)
      .post('/tenants/acme/reset')
      .send({ includeRuns: false })
      .expect(200);
    expect(reset.body).toMatchObject({
      tenantId: 'acme',
      initialized: true,
      ticketCount: seedCount,
    });

    await request(server)
      .post('/tenants')
      .send({ tenantId: '../escape' })
      .expect(400);
    await request(server)
      .post('/tenants')
      .send({ tenantId: '' })
      .expect(400);
    await request(server)
      .post('/tenants/a%2Fb/reset')
      .send({})
      .expect(400);

    const auditLog = app.get<AuditLog>(AUDIT_LOG);
    await new Promise((resolve) => setTimeout(resolve, 10));
    await auditLog.flush();
    const records = (await readFile(auditPath, 'utf8'))
      .trim()
      .split(/\r?\n/)
      .map((line) => JSON.parse(line) as AuditRecord);
    expect(records.map((record) => record.action)).toEqual(
      expect.arrayContaining(['tenant.create', 'tenant.reset']),
    );
    const createRecord = records.find(
      (record) => record.action === 'tenant.create',
    );
    expect(createRecord).toMatchObject({
      method: 'POST',
      path: '/tenants',
      statusCode: 201,
      tenantId: 'default',
      userId: 'local',
      role: 'admin',
    });
  });

  it('requires platform admin when authentication is enabled', async () => {
    const staticTokens = JSON.stringify([
      {
        token: 'alice-admin-token',
        tenantId: 'acme',
        userId: 'alice',
        role: 'admin',
      },
      {
        token: 'bob-admin-token',
        tenantId: 'beta',
        userId: 'bob',
        role: 'admin',
      },
      {
        token: 'viewer-token',
        tenantId: 'acme',
        userId: 'carol',
        role: 'viewer',
      },
    ]);
    const { app, auditPath } = await createApp({
      platformAdmins: 'acme:alice',
      staticTokens,
    });
    const server = app.getHttpServer();

    await request(server).get('/tenants').expect(401);
    await request(server)
      .get('/tenants')
      .set('Authorization', 'Bearer bob-admin-token')
      .expect(403);
    await request(server)
      .get('/tenants')
      .set('Authorization', 'Bearer viewer-token')
      .expect(403);
    const list = await request(server)
      .get('/tenants')
      .set('Authorization', 'Bearer alice-admin-token')
      .expect(200);
    expect(
      list.body.find((item: { tenantId: string }) => item.tenantId === 'acme'),
    ).toMatchObject({ isCurrent: true });
    await request(server)
      .post('/tenants')
      .set('Authorization', 'Bearer alice-admin-token')
      .send({ tenantId: 'gamma' })
      .expect(201);
    await request(server)
      .post('/tenants')
      .set('Authorization', 'Bearer bob-admin-token')
      .send({ tenantId: 'gamma' })
      .expect(403);

    const auditLog = app.get<AuditLog>(AUDIT_LOG);
    await new Promise((resolve) => setTimeout(resolve, 10));
    await auditLog.flush();
    const rawAudit = await readFile(auditPath, 'utf8');
    expect(rawAudit).not.toContain('alice-admin-token');
    expect(rawAudit).not.toContain('bob-admin-token');
  });
});
