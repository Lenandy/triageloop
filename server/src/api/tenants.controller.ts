import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Optional,
  Param,
  Post,
  Req,
  ServiceUnavailableException,
  UseGuards,
  ForbiddenException,
  BadRequestException,
} from '@nestjs/common';
import type { Request } from 'express';
import {
  AUTH_CONFIG,
  OIDC_SERVICE,
  type AuthConfig,
  type OidcService,
} from '../auth';
import { InvalidTenantIdError } from '../runtime';
import { RateLimitGuard } from '../security';
import {
  TENANT_MANAGEMENT_SERVICE,
  TenantAdminForbiddenError,
  type TenantManagementService,
} from '../tenants';
import { executeRuntimeCall } from './api-errors';
import {
  AuthGuard,
  getRequestPrincipal,
  type RequestWithAuth,
} from './auth.guard';
import {
  CreateTenantBodySchema,
  ResetTenantBodySchema,
  parseBodyWithSchema,
} from './dto';

@Controller('tenants')
@UseGuards(RateLimitGuard, AuthGuard)
export class TenantsController {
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
  ) {}

  private authEnabled(): boolean {
    return Boolean(this.authConfig?.enabled || this.oidc?.enabled);
  }

  private requireService(): TenantManagementService {
    if (!this.tenants) {
      throw new ServiceUnavailableException(
        'Tenant management is not configured',
      );
    }
    return this.tenants;
  }

  private async run<T>(
    req: Request,
    action: (service: TenantManagementService) => Promise<T>,
  ): Promise<T> {
    const service = this.requireService();
    const principal = getRequestPrincipal(req as RequestWithAuth);
    try {
      service.assertPlatformAdmin(principal, this.authEnabled());
    } catch (error) {
      if (error instanceof TenantAdminForbiddenError) {
        throw new ForbiddenException('Platform admin role required');
      }
      throw error;
    }
    return executeRuntimeCall(() => action(service));
  }

  @Get()
  async list(@Req() req: Request) {
    return this.run(req, (service) =>
      service.listTenants(getRequestPrincipal(req as RequestWithAuth)),
    );
  }

  @Post()
  async create(@Body() body: unknown, @Req() req: Request) {
    const input = parseBodyWithSchema(CreateTenantBodySchema, body);
    return this.run(req, async (service) => {
      try {
        return await service.createTenant(
          input.tenantId,
          getRequestPrincipal(req as RequestWithAuth).tenantId,
        );
      } catch (error) {
        if (error instanceof InvalidTenantIdError) {
          throw new BadRequestException('Invalid tenantId');
        }
        throw error;
      }
    });
  }

  @Post(':tenantId/reset')
  @HttpCode(HttpStatus.OK)
  async reset(
    @Param('tenantId') tenantId: string,
    @Body() body: unknown,
    @Req() req: Request,
  ) {
    const input = parseBodyWithSchema(ResetTenantBodySchema, body ?? {});
    return this.run(req, async (service) => {
      try {
        return await service.resetTenant(
          tenantId,
          input.includeRuns ?? false,
          getRequestPrincipal(req as RequestWithAuth).tenantId,
        );
      } catch (error) {
        if (error instanceof InvalidTenantIdError) {
          throw new BadRequestException('Invalid tenantId');
        }
        throw error;
      }
    });
  }
}
