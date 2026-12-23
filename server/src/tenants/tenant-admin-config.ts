import { TENANT_ID_PATTERN, type AuthPrincipal } from '../auth/auth-config';

export const TENANT_ADMIN_CONFIG = 'TRIAGELOOP_TENANT_ADMIN_CONFIG';

export class TenantAdminConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TenantAdminConfigError';
  }
}

export interface TenantAdminConfig {
  platformAdmins: ReadonlySet<string>;
}

export function createTenantAdminConfig(
  env: NodeJS.ProcessEnv = process.env,
): TenantAdminConfig {
  const raw = env.TRIAGELOOP_PLATFORM_ADMINS;
  if (raw === undefined || raw.trim().length === 0) {
    return { platformAdmins: new Set() };
  }
  const platformAdmins = new Set<string>();
  const entries = raw.split(',');
  for (const entry of entries) {
    const trimmed = entry.trim();
    if (trimmed.length === 0) {
      throw new TenantAdminConfigError(
        'Invalid TRIAGELOOP_PLATFORM_ADMINS: entries must be tenantId:userId pairs',
      );
    }
    const parts = trimmed.split(':');
    if (parts.length !== 2) {
      throw new TenantAdminConfigError(
        'Invalid TRIAGELOOP_PLATFORM_ADMINS: entries must be tenantId:userId pairs',
      );
    }
    const tenantId = parts[0]?.trim() ?? '';
    const userId = parts[1]?.trim() ?? '';
    if (
      !TENANT_ID_PATTERN.test(tenantId) ||
      userId.length === 0 ||
      /[\s:]/.test(userId)
    ) {
      throw new TenantAdminConfigError(
        'Invalid TRIAGELOOP_PLATFORM_ADMINS: entries must be tenantId:userId pairs',
      );
    }
    platformAdmins.add(`${tenantId}:${userId}`);
  }
  return { platformAdmins };
}

export function isPlatformAdmin(
  principal: AuthPrincipal,
  config: TenantAdminConfig,
  authEnabled: boolean,
): boolean {
  if (principal.role !== 'admin') {
    return false;
  }
  if (!authEnabled) {
    return (
      principal.tenantId === 'default' && principal.userId === 'local'
    );
  }
  return config.platformAdmins.has(
    `${principal.tenantId}:${principal.userId}`,
  );
}
