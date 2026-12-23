import {
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  Optional,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import {
  AUTH_CONFIG,
  OIDC_SERVICE,
  type AuthConfig,
  type AuthPrincipal,
  type OidcService,
} from '../auth';
import { SECURITY_CONFIG, type SecurityConfig } from './security-config';

export const RATE_LIMIT_NOW = 'TRIAGELOOP_RATE_LIMIT_NOW';

type RequestWithMaybeAuth = Request & { auth?: AuthPrincipal };

interface RateLimitBucket {
  count: number;
  resetAt: number;
}

function extractToken(req: Request): string | undefined {
  const authorization = req.headers.authorization;
  if (typeof authorization === 'string') {
    const match = /^Bearer\s+(.+)$/i.exec(authorization.trim());
    if (match?.[1]) {
      return match[1].trim();
    }
  }
  const apiKey = req.headers['x-api-key'];
  if (typeof apiKey === 'string' && apiKey.trim().length > 0) {
    return apiKey.trim();
  }
  return undefined;
}

@Injectable()
export class RateLimitGuard implements CanActivate {
  private readonly buckets = new Map<string, RateLimitBucket>();
  private pruneCounter = 0;

  constructor(
    @Optional()
    @Inject(SECURITY_CONFIG)
    private readonly config?: SecurityConfig,
    @Optional()
    @Inject(AUTH_CONFIG)
    private readonly authConfig?: AuthConfig,
    @Optional()
    @Inject(RATE_LIMIT_NOW)
    private readonly now: () => number = Date.now,
    @Optional()
    @Inject(OIDC_SERVICE)
    private readonly oidc?: OidcService,
  ) {}

  canActivate(context: ExecutionContext): boolean {
    if (!this.config) {
      return true;
    }
    const req = context.switchToHttp().getRequest<RequestWithMaybeAuth>();
    if (req.method.toUpperCase() === 'OPTIONS') {
      return true;
    }
    const now = this.now();
    const key = this.resolveKey(req);
    let bucket = this.buckets.get(key);
    if (!bucket || bucket.resetAt <= now) {
      bucket = { count: 0, resetAt: now + this.config.rateLimitWindowMs };
      this.buckets.set(key, bucket);
    }
    bucket.count += 1;
    this.pruneCounter += 1;
    if (this.pruneCounter % 256 === 0) {
      this.pruneExpired(now);
    }
    if (bucket.count > this.config.rateLimitMax) {
      const retryAfter = Math.max(
        1,
        Math.ceil((bucket.resetAt - now) / 1000),
      );
      const res = context.switchToHttp().getResponse<Response>();
      res.setHeader('Retry-After', String(retryAfter));
      throw new HttpException(
        'Too many requests',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    return true;
  }

  private resolveKey(req: RequestWithMaybeAuth): string {
    let principal =
      req.auth ??
      (this.authConfig?.enabled
        ? (() => {
            const token = extractToken(req);
            return token ? this.authConfig?.authenticate(token) : undefined;
          })()
        : undefined);
    if (!principal && this.oidc?.enabled) {
      principal = this.oidc.readSession(req.headers.cookie);
    }
    if (principal) {
      return `principal:${principal.tenantId}:${principal.userId}:${principal.role}`;
    }
    return `ip:${req.ip ?? req.socket.remoteAddress ?? 'unknown'}`;
  }

  private pruneExpired(now: number): void {
    for (const [key, bucket] of this.buckets) {
      if (bucket.resetAt <= now) {
        this.buckets.delete(key);
      }
    }
  }
}
