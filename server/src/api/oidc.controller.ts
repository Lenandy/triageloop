import {
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Optional,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import {
  OIDC_SERVICE,
  OidcStateError,
  type OidcService,
} from '../auth';

function queryString(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

@Controller('auth')
export class OidcController {
  constructor(
    @Optional()
    @Inject(OIDC_SERVICE)
    private readonly oidc?: OidcService,
  ) {}

  @Get('oidc/status')
  status(): { enabled: boolean } {
    return { enabled: Boolean(this.oidc?.enabled) };
  }

  @Get('oidc/login')
  async login(@Res() res: Response): Promise<void> {
    if (!this.oidc?.enabled) {
      res.status(HttpStatus.NOT_FOUND).json({
        statusCode: HttpStatus.NOT_FOUND,
        message: 'OIDC login is not configured',
      });
      return;
    }
    try {
      const result = await this.oidc.startLogin();
      res.setHeader('Set-Cookie', result.stateCookie);
      res.setHeader('Cache-Control', 'no-store');
      res.redirect(HttpStatus.FOUND, result.authorizationUrl);
    } catch {
      res.status(HttpStatus.SERVICE_UNAVAILABLE).json({
        statusCode: HttpStatus.SERVICE_UNAVAILABLE,
        message: 'OIDC provider is unavailable',
      });
    }
  }

  @Get('oidc/callback')
  async callback(
    @Req() req: Request,
    @Query('code') code?: unknown,
    @Query('state') state?: unknown,
    @Query('error') providerError?: unknown,
    @Res() res?: Response,
  ): Promise<void> {
    if (!res) {
      return;
    }
    if (!this.oidc?.enabled) {
      res.status(HttpStatus.NOT_FOUND).json({
        statusCode: HttpStatus.NOT_FOUND,
        message: 'OIDC login is not configured',
      });
      return;
    }
    const codeValue = queryString(code);
    const stateValue = queryString(state);
    if (providerError !== undefined || !codeValue || !stateValue) {
      res.setHeader('Set-Cookie', this.oidc.clearStateCookie());
      res.setHeader('Cache-Control', 'no-store');
      res.status(HttpStatus.BAD_REQUEST).json({
        statusCode: HttpStatus.BAD_REQUEST,
        message: 'OIDC callback rejected',
      });
      return;
    }
    try {
      const result = await this.oidc.completeLogin({
        code: codeValue,
        state: stateValue,
        cookieHeader: req.headers.cookie,
      });
      res.setHeader('Set-Cookie', [
        this.oidc.clearStateCookie(),
        result.sessionCookie,
      ]);
      res.setHeader('Cache-Control', 'no-store');
      res.redirect(HttpStatus.FOUND, this.oidc.postLoginRedirect);
    } catch (error) {
      res.setHeader('Set-Cookie', this.oidc.clearStateCookie());
      res.setHeader('Cache-Control', 'no-store');
      const status =
        error instanceof OidcStateError
          ? HttpStatus.BAD_REQUEST
          : HttpStatus.UNAUTHORIZED;
      res.status(status).json({
        statusCode: status,
        message: 'OIDC login failed',
      });
    }
  }

  @Post('logout')
  @HttpCode(HttpStatus.NO_CONTENT)
  logout(@Req() req: Request, @Res() res: Response): void {
    if (this.oidc?.enabled) {
      this.oidc.revokeSession(req.headers.cookie);
      res.setHeader('Set-Cookie', this.oidc.clearSessionCookie());
    }
    res.setHeader('Cache-Control', 'no-store');
    res.status(HttpStatus.NO_CONTENT).end();
  }
}
