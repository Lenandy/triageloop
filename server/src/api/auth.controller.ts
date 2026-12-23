import {
  Controller,
  Get,
  Inject,
  Optional,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import { AUTH_CONFIG, type AuthConfig } from '../auth';
import { RateLimitGuard } from '../security';
import {
  AuthGuard,
  getRequestPrincipal,
  type RequestWithAuth,
} from './auth.guard';

@Controller('auth')
@UseGuards(RateLimitGuard, AuthGuard)
export class AuthController {
  constructor(
    @Optional()
    @Inject(AUTH_CONFIG)
    private readonly config?: AuthConfig,
  ) {}

  @Get('me')
  getMe(@Req() req: Request) {
    return {
      authEnabled: Boolean(this.config?.enabled),
      principal: getRequestPrincipal(req as RequestWithAuth),
    };
  }
}
