import type { INestApplication } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import type { AuditLog, AuditAction } from './audit-log';
import type { SecurityConfig } from './security-config';
import type { AuthPrincipal } from '../auth';

const SECURITY_HEADERS: Record<string, string> = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
  'Permissions-Policy':
    'accelerometer=(), camera=(), geolocation=(), microphone=(), payment=(), usb=()',
  'Cross-Origin-Resource-Policy': 'same-site',
};

type RequestWithMaybeAuth = Request & { auth?: AuthPrincipal };

function requestPath(req: Request): string {
  return (req.path ?? req.url ?? '/').split('?')[0] ?? '/';
}

function routeAction(method: string, path: string): AuditAction | undefined {
  const upper = method.toUpperCase();
  if (upper === 'POST' && /^\/tickets\/?$/.test(path)) {
    return 'ticket.create';
  }
  if (upper === 'POST' && /^\/tickets\/[^/]+\/run\/?$/.test(path)) {
    return 'ticket.run';
  }
  if (upper === 'GET' && /^\/tickets\/[^/]+\/stream\/?$/.test(path)) {
    return 'ticket.stream';
  }
  if (upper === 'POST' && /^\/approvals\/[^/]+\/decide\/?$/.test(path)) {
    return 'approval.decide';
  }
  if (upper === 'POST' && /^\/runs\/[^/]+\/resume\/?$/.test(path)) {
    return 'run.resume';
  }
  if (upper === 'POST' && /^\/tenants\/?$/.test(path)) {
    return 'tenant.create';
  }
  if (upper === 'POST' && /^\/tenants\/[^/]+\/reset\/?$/.test(path)) {
    return 'tenant.reset';
  }
  return undefined;
}

function resolveAuditAction(
  method: string,
  path: string,
  statusCode: number,
): AuditAction | undefined {
  if (statusCode === 401) {
    return 'auth.failure';
  }
  if (statusCode === 403) {
    return 'auth.forbidden';
  }
  if (statusCode === 429) {
    return 'rate.limited';
  }
  return routeAction(method, path);
}

export function createSecurityMiddleware(
  config: SecurityConfig,
  auditLog: AuditLog,
) {
  const allowedOrigins = new Set(config.corsOrigins);
  return (req: Request, res: Response, next: NextFunction): void => {
    const startedAt = Date.now();
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
      res.setHeader(name, value);
    }
    res.removeHeader('X-Powered-By');

    const origin =
      typeof req.headers.origin === 'string'
        ? req.headers.origin.trim()
        : undefined;
    const originAllowed = origin !== undefined && allowedOrigins.has(origin);
    if (origin !== undefined) {
      res.setHeader('Vary', 'Origin');
      if (originAllowed) {
        res.setHeader('Access-Control-Allow-Origin', origin);
      }
    }

    if (req.method.toUpperCase() === 'OPTIONS') {
      if (originAllowed) {
        res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
        res.setHeader(
          'Access-Control-Allow-Headers',
          'Authorization,X-API-Key,Content-Type',
        );
        res.setHeader('Access-Control-Max-Age', '600');
      }
      res.statusCode = 204;
      res.end();
      return;
    }

    res.on('finish', () => {
      try {
        const statusCode = res.statusCode;
        const path = requestPath(req);
        const action = resolveAuditAction(req.method, path, statusCode);
        if (!action) {
          return;
        }
        const principal = (req as RequestWithMaybeAuth).auth;
        auditLog.record({
          timestamp: new Date().toISOString(),
          action,
          method: req.method.toUpperCase(),
          path,
          statusCode,
          durationMs: Math.max(0, Date.now() - startedAt),
          ...(principal
            ? {
                tenantId: principal.tenantId,
                userId: principal.userId,
                role: principal.role,
              }
            : {}),
        });
      } catch {
        // Auditing must never break an API response or leak request data.
      }
    });
    next();
  };
}

export function configureHttpSecurity(
  app: INestApplication,
  config: SecurityConfig,
  auditLog: AuditLog,
): void {
  app.use(createSecurityMiddleware(config, auditLog));
}
