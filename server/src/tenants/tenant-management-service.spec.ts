import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createTenantAwareTicketRuntimeService } from '../composition/app-runtime';
import { createAuthConfig } from '../auth';
import {
  getDefaultSeedDir,
  resetRuntimeData,
  resetRuntimeDataOnly,
} from '../infra';
import type { TenantRuntimeRegistry } from '../runtime';
import { createTenantAdminConfig } from './tenant-admin-config';
import {
  TenantAdminForbiddenError,
  TenantManagementService,
} from './tenant-management-service';

describe('TenantManagementService', () => {
  const tempRoots: string[] = [];
  let runtimeDir: string;
  let registry: TenantRuntimeRegistry;
  let service: TenantManagementService;
  const seedDir = getDefaultSeedDir();
  const alice = { tenantId: 'acme', userId: 'alice', role: 'admin' as const };
  const local = { tenantId: 'default', userId: 'local', role: 'admin' as const };

  beforeEach(async () => {
    const tempRoot = await mkdtemp(join(tmpdir(), 'triageloop-tenants-'));
    tempRoots.push(tempRoot);
    runtimeDir = join(tempRoot, 'runtime');
    await resetRuntimeData({ runtimeDir, seedDir, all: true });
    registry = await createTenantAwareTicketRuntimeService({
      runtimeDir,
      seedDir,
      runtimeStore: 'json',
      env: {},
      allowUnconfiguredLlm: true,
    });
    const authConfig = createAuthConfig({
      TRIAGELOOP_AUTH_TOKENS: JSON.stringify([
        {
          token: 'acme-token',
          tenantId: 'acme',
          userId: 'alice',
          role: 'admin',
        },
        {
          token: 'beta-token',
          tenantId: 'beta',
          userId: 'bob',
          role: 'admin',
        },
      ]),
    });
    service = new TenantManagementService({
      runtime: registry,
      adminConfig: createTenantAdminConfig({
        TRIAGELOOP_PLATFORM_ADMINS: 'acme:alice',
      }),
      authConfig,
      runtimeDir,
      seedDir,
      storageKind: 'json',
    });
  });

  afterEach(async () => {
    while (tempRoots.length > 0) {
      const root = tempRoots.pop();
      if (root) {
        await rm(root, { recursive: true, force: true });
      }
    }
  });

  it('lists default, configured and current tenants with summaries', async () => {
    const tenants = await service.listTenants(alice);
    expect(tenants.map((item) => item.tenantId)).toEqual([
      'acme',
      'beta',
      'default',
    ]);
    const defaultTenant = tenants.find((item) => item.tenantId === 'default');
    expect(defaultTenant).toMatchObject({
      isDefault: true,
      isCurrent: false,
      initialized: true,
      storageKind: 'json',
    });
    expect(defaultTenant?.ticketCount).toBeGreaterThan(0);
    const acme = tenants.find((item) => item.tenantId === 'acme');
    expect(acme).toEqual({
      tenantId: 'acme',
      isDefault: false,
      isCurrent: true,
      initialized: false,
      storageKind: 'json',
      ticketCount: 0,
    });
  });

  it('creates tenants idempotently without overwriting existing data', async () => {
    const created = await service.createTenant('acme', 'acme');
    expect(created).toMatchObject({
      tenantId: 'acme',
      initialized: true,
      storageKind: 'json',
    });
    const seedCount = created.ticketCount;
    expect(seedCount).toBeGreaterThan(0);

    const acmeRuntime = await registry.forTenant('acme');
    const ticket = await acmeRuntime.createTicket({
      message: 'custom tenant ticket',
    });
    expect((await acmeRuntime.listTickets()).length).toBe(seedCount + 1);

    const second = await service.createTenant('acme', 'acme');
    expect(second.ticketCount).toBe(seedCount + 1);
    expect(second.initialized).toBe(true);
    expect(
      (await acmeRuntime.listTickets()).some((item) => item.id === ticket.id),
    ).toBe(true);
  });

  it('rejects invalid tenant ids on create and reset', async () => {
    await expect(service.createTenant('../escape', 'acme')).rejects.toThrow(
      'Invalid tenantId',
    );
    await expect(service.createTenant('', 'acme')).rejects.toThrow(
      'Invalid tenantId',
    );
    await expect(
      service.resetTenant('a/b', false, 'acme'),
    ).rejects.toThrow('Invalid tenantId');
  });

  it('resets only the target tenant, refreshes runtime cache and respects includeRuns', async () => {
    await service.createTenant('acme', 'acme');
    await service.createTenant('beta', 'acme');
    const acmeRuntime = await registry.forTenant('acme');
    const betaRuntime = await registry.forTenant('beta');
    const seedCount = (await acmeRuntime.listTickets()).length;
    await acmeRuntime.createTicket({ message: 'acme custom' });
    const betaTicket = await betaRuntime.createTicket({
      message: 'beta custom',
    });

    const acmeTraces = join(runtimeDir, 'tenants', 'acme', 'traces');
    await mkdir(acmeTraces, { recursive: true });
    await writeFile(join(acmeTraces, 'keep.json'), '{}', 'utf8');
    const betaTraces = join(runtimeDir, 'tenants', 'beta', 'traces');
    await mkdir(betaTraces, { recursive: true });
    await writeFile(join(betaTraces, 'keep.json'), '{}', 'utf8');

    const reset = await service.resetTenant('acme', false, 'acme');
    expect(reset).toMatchObject({
      tenantId: 'acme',
      initialized: true,
      ticketCount: seedCount,
    });
    const refreshedAcme = await registry.forTenant('acme');
    expect(
      (await refreshedAcme.listTickets()).every(
        (item) => item.message !== 'acme custom',
      ),
    ).toBe(true);
    expect(
      (await betaRuntime.listTickets()).some(
        (item) => item.id === betaTicket.id,
      ),
    ).toBe(true);
    expect(existsSync(join(acmeTraces, 'keep.json'))).toBe(true);
    expect(existsSync(join(betaTraces, 'keep.json'))).toBe(true);

    await service.resetTenant('acme', true, 'acme');
    expect(existsSync(join(acmeTraces, 'keep.json'))).toBe(false);
    expect(existsSync(join(betaTraces, 'keep.json'))).toBe(true);
  });

  it('resets the default base runtime without touching tenant directories', async () => {
    await service.createTenant('acme', 'acme');
    const baseTraces = join(runtimeDir, 'traces');
    await mkdir(baseTraces, { recursive: true });
    await writeFile(join(baseTraces, 'base.json'), '{}', 'utf8');
    const acmeTicketCount = (
      await (await registry.forTenant('acme')).listTickets()
    ).length;

    const reset = await service.resetTenant('default', false, 'default');
    expect(reset).toMatchObject({
      tenantId: 'default',
      isDefault: true,
      isCurrent: true,
      initialized: true,
    });
    expect(existsSync(join(baseTraces, 'base.json'))).toBe(true);
    expect(
      (await (await registry.forTenant('acme')).listTickets()).length,
    ).toBe(acmeTicketCount);
  });

  it('enforces platform admin policy', () => {
    expect(() => service.assertPlatformAdmin(alice, true)).not.toThrow();
    expect(() => service.assertPlatformAdmin(local, false)).not.toThrow();
    expect(() =>
      service.assertPlatformAdmin(local, true),
    ).toThrow(TenantAdminForbiddenError);
    expect(() =>
      service.assertPlatformAdmin(
        { tenantId: 'beta', userId: 'bob', role: 'admin' },
        true,
      ),
    ).toThrow(TenantAdminForbiddenError);
    expect(() =>
      service.assertPlatformAdmin(
        { ...alice, role: 'viewer' },
        true,
      ),
    ).toThrow(TenantAdminForbiddenError);
  });

  it('resetRuntimeDataOnly leaves sibling tenant directories untouched', async () => {
    const tenantDir = join(runtimeDir, 'tenants', 'isolated');
    await resetRuntimeDataOnly({ runtimeDir: tenantDir, seedDir, all: true });
    const raw = await readFile(join(tenantDir, 'tickets.json'), 'utf8');
    expect(raw).toContain('tickets');
  });
});
