import { existsSync } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { TENANT_ID_PATTERN, type AuthConfig, type AuthPrincipal } from '../auth';
import {
  resetRuntimeDataOnly,
  type RuntimeStoreKind,
} from '../infra';
import {
  assertValidTenantId,
  type TicketRuntimeOperations,
} from '../runtime';
import {
  isPlatformAdmin,
  type TenantAdminConfig,
} from './tenant-admin-config';

export const TENANT_MANAGEMENT_SERVICE = 'TRIAGELOOP_TENANT_MANAGEMENT_SERVICE';

export class TenantAdminForbiddenError extends Error {
  constructor() {
    super('Platform admin role required');
    this.name = 'TenantAdminForbiddenError';
  }
}

export interface TenantSummary {
  tenantId: string;
  isDefault: boolean;
  isCurrent: boolean;
  initialized: boolean;
  storageKind: RuntimeStoreKind;
  ticketCount: number;
}

type ResettableRuntime = TicketRuntimeOperations & {
  forTenant?: (tenantId: string) => Promise<TicketRuntimeOperations>;
  resetTenant?: (
    tenantId: string,
    reset: (normalizedTenantId: string) => Promise<void>,
  ) => Promise<TicketRuntimeOperations>;
};

export interface TenantManagementServiceOptions {
  runtime: TicketRuntimeOperations;
  adminConfig: TenantAdminConfig;
  runtimeDir: string;
  seedDir: string;
  storageKind: RuntimeStoreKind;
  defaultTenantId?: string;
  authConfig?: AuthConfig;
}

export class TenantManagementService {
  private readonly runtime: ResettableRuntime;
  private readonly adminConfig: TenantAdminConfig;
  private readonly runtimeDir: string;
  private readonly seedDir: string;
  private readonly storageKind: RuntimeStoreKind;
  private readonly defaultTenantId: string;
  private readonly authConfig?: AuthConfig;

  constructor(options: TenantManagementServiceOptions) {
    this.runtime = options.runtime;
    this.adminConfig = options.adminConfig;
    this.runtimeDir = options.runtimeDir;
    this.seedDir = options.seedDir;
    this.storageKind = options.storageKind;
    this.defaultTenantId = options.defaultTenantId ?? 'default';
    this.authConfig = options.authConfig;
  }

  assertPlatformAdmin(principal: AuthPrincipal, authEnabled: boolean): void {
    if (!isPlatformAdmin(principal, this.adminConfig, authEnabled)) {
      throw new TenantAdminForbiddenError();
    }
  }

  async listTenants(principal: AuthPrincipal): Promise<TenantSummary[]> {
    const tenantIds = await this.knownTenantIds(principal.tenantId);
    return Promise.all(
      tenantIds.map((tenantId) => this.summarize(tenantId, principal.tenantId)),
    );
  }

  async createTenant(
    tenantId: string,
    currentTenantId: string,
  ): Promise<TenantSummary> {
    const normalized = assertValidTenantId(tenantId);
    if (typeof this.runtime.forTenant === 'function') {
      await this.runtime.forTenant(normalized);
    }
    return this.summarize(normalized, currentTenantId);
  }

  async resetTenant(
    tenantId: string,
    includeRuns: boolean,
    currentTenantId: string,
  ): Promise<TenantSummary> {
    const normalized = assertValidTenantId(tenantId);
    const tenantDir = this.tenantDir(normalized);
    const reset = async (): Promise<void> => {
      await resetRuntimeDataOnly({
        runtimeDir: tenantDir,
        seedDir: this.seedDir,
        all: includeRuns,
      });
    };
    if (typeof this.runtime.resetTenant === 'function') {
      await this.runtime.resetTenant(normalized, reset);
    } else {
      await reset();
    }
    return this.summarize(normalized, currentTenantId);
  }

  private tenantDir(tenantId: string): string {
    return tenantId === this.defaultTenantId
      ? this.runtimeDir
      : join(this.runtimeDir, 'tenants', tenantId);
  }

  private isInitialized(tenantId: string): boolean {
    const dir = this.tenantDir(tenantId);
    return this.storageKind === 'sqlite'
      ? existsSync(join(dir, 'triageloop.sqlite'))
      : existsSync(join(dir, 'tickets.json'));
  }

  private async knownTenantIds(currentTenantId: string): Promise<string[]> {
    const ids = new Set<string>([this.defaultTenantId, currentTenantId]);
    if (TENANT_ID_PATTERN.test(currentTenantId)) {
      ids.add(currentTenantId);
    }
    for (const tenantId of this.authConfig?.tenantIds() ?? []) {
      ids.add(tenantId);
    }
    try {
      const entries = await readdir(join(this.runtimeDir, 'tenants'), {
        withFileTypes: true,
      });
      for (const entry of entries) {
        if (entry.isDirectory() && TENANT_ID_PATTERN.test(entry.name)) {
          ids.add(entry.name);
        }
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        throw error;
      }
    }
    return [...ids].sort();
  }

  private async summarize(
    tenantId: string,
    currentTenantId: string,
  ): Promise<TenantSummary> {
    const initialized = this.isInitialized(tenantId);
    let ticketCount = 0;
    if (initialized) {
      const runtime =
        typeof this.runtime.forTenant === 'function'
          ? await this.runtime.forTenant(tenantId)
          : this.runtime;
      ticketCount = (await runtime.listTickets()).length;
    }
    return {
      tenantId,
      isDefault: tenantId === this.defaultTenantId,
      isCurrent: tenantId === currentTenantId,
      initialized,
      storageKind: this.storageKind,
      ticketCount,
    };
  }
}
