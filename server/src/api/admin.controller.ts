import {
  BadRequestException,
  Controller,
  ForbiddenException,
  Get,
  Inject,
  Optional,
  Query,
  Req,
  ServiceUnavailableException,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import {
  AUTH_CONFIG,
  OIDC_SERVICE,
  type AuthConfig,
  type OidcService,
} from '../auth';
import { RateLimitGuard } from '../security';
import { AUDIT_LOG, type AuditLog } from '../security';
import {
  TENANT_MANAGEMENT_SERVICE,
  TenantAdminForbiddenError,
  type TenantManagementService,
} from '../tenants';
import {
  AuthGuard,
  getRequestPrincipal,
  type RequestWithAuth,
} from './auth.guard';

const DEFAULT_AUDIT_LIMIT = 100;
const MAX_AUDIT_LIMIT = 500;

function parseAuditLimit(raw: unknown): number {
  if (raw === undefined || raw === '') {
    return DEFAULT_AUDIT_LIMIT;
  }
  if (typeof raw !== 'string' || !/^\d+$/.test(raw)) {
    throw new BadRequestException(
      `limit must be an integer between 1 and ${MAX_AUDIT_LIMIT}`,
    );
  }
  const value = Number.parseInt(raw, 10);
  if (value < 1 || value > MAX_AUDIT_LIMIT) {
    throw new BadRequestException(
      `limit must be an integer between 1 and ${MAX_AUDIT_LIMIT}`,
    );
  }
  return value;
}

@Controller('admin')
@UseGuards(RateLimitGuard, AuthGuard)
export class AdminController {
  constructor(
    @Optional()
    @Inject(TENANT_MANAGEMENT_SERVICE)
    private readonly tenants?: TenantManagementService,
    @Optional()
    @Inject(AUTH_CONFIG)
    private readonly authConfig?: AuthConfig,
    @Optional()
    @Inject(OIDC_SERVICE)
    private readonly oidc?: OidcService,
    @Optional()
    @Inject(AUDIT_LOG)
    private readonly auditLog?: AuditLog,
  ) {}

  private authEnabled(): boolean {
    return Boolean(this.authConfig?.enabled || this.oidc?.enabled);
  }

  @Get('audit-logs')
  async listAuditLogs(
    @Query('limit') limitRaw: unknown,
    @Req() req: Request,
  ) {
    if (!this.tenants) {
      throw new ServiceUnavailableException(
        'Tenant management is not configured',
      );
    }
    const principal = getRequestPrincipal(req as RequestWithAuth);
    try {
      this.tenants.assertPlatformAdmin(principal, this.authEnabled());
    } catch (error) {
      if (error instanceof TenantAdminForbiddenError) {
        throw new ForbiddenException('Platform admin role required');
      }
      throw error;
    }
    const limit = parseAuditLimit(limitRaw);
    if (!this.auditLog) {
      throw new ServiceUnavailableException('Audit log is not configured');
    }
    return this.auditLog.readRecent(limit);
  }
}
