import {
  ForbiddenException,
  Inject,
  Injectable,
  Optional,
  UnauthorizedException,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import type { Request } from 'express';
import {
  AUTH_CONFIG,
  DEFAULT_LOCAL_PRINCIPAL,
  OIDC_SERVICE,
  type AuthConfig,
  type AuthPrincipal,
  type OidcService,
} from '../auth';

export type RequestWithAuth = Request & { auth?: AuthPrincipal };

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

function isReadOnlyRequest(req: Request): boolean {
  const method = req.method.toUpperCase();
  if (method !== 'GET' && method !== 'HEAD') {
    return false;
  }
  const path = (req.path ?? req.url ?? '').split('?')[0] ?? '';
  return !/^\/tickets\/[^/]+\/stream\/?$/i.test(path);
}

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    @Optional()
    @Inject(AUTH_CONFIG)
    private readonly config?: AuthConfig,
    @Optional()
    @Inject(OIDC_SERVICE)
    private readonly oidc?: OidcService,
  ) {}

  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<RequestWithAuth>();
    const staticEnabled = Boolean(this.config?.enabled);
    const oidcEnabled = Boolean(this.oidc?.enabled);
    if (!staticEnabled && !oidcEnabled) {
      req.auth = { ...DEFAULT_LOCAL_PRINCIPAL };
      return true;
    }

    const token = extractToken(req);
    let principal =
      staticEnabled && token
        ? this.config?.authenticate(token)
        : undefined;
    if (!principal && oidcEnabled) {
      principal = this.oidc?.readSession(req.headers.cookie);
    }
    if (!principal) {
      throw new UnauthorizedException('Missing or invalid API token');
    }
    req.auth = principal;
    if (principal.role === 'viewer' && !isReadOnlyRequest(req)) {
      throw new ForbiddenException('Viewer role is read-only');
    }
    return true;
  }
}

export function getRequestTenantId(req: RequestWithAuth): string {
  return req.auth?.tenantId ?? DEFAULT_LOCAL_PRINCIPAL.tenantId;
}

export function getRequestPrincipal(
  req: RequestWithAuth,
): AuthPrincipal {
  return req.auth ?? { ...DEFAULT_LOCAL_PRINCIPAL };
}
