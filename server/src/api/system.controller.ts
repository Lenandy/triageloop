import {
  Controller,
  ForbiddenException,
  Get,
  Inject,
  Optional,
  Req,
  ServiceUnavailableException,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import {
  SYSTEM_INFO_SERVICE,
  type SystemInfoService,
} from '../insights';
import { RateLimitGuard } from '../security';
import {
  AuthGuard,
  getRequestPrincipal,
  type RequestWithAuth,
} from './auth.guard';

@Controller('system')
@UseGuards(RateLimitGuard, AuthGuard)
export class SystemController {
  constructor(
    @Optional()
    @Inject(SYSTEM_INFO_SERVICE)
    private readonly systemInfo?: SystemInfoService,
  ) {}

  @Get('info')
  getInfo(@Req() req: Request) {
    const principal = getRequestPrincipal(req as RequestWithAuth);
    if (principal.role !== 'admin') {
      throw new ForbiddenException('Admin role required');
    }
    if (!this.systemInfo) {
      throw new ServiceUnavailableException(
        'System info service is not configured',
      );
    }
    return this.systemInfo.getInfo();
  }
}
