import { resolve } from 'node:path';

export const SECURITY_CONFIG = 'TRIAGELOOP_SECURITY_CONFIG';

export const DEFAULT_CORS_ORIGINS = [
  'http://localhost:5173',
  'http://127.0.0.1:5173',
] as const;

export const DEFAULT_RATE_LIMIT_MAX = 120;
export const DEFAULT_RATE_LIMIT_WINDOW_MS = 60_000;
export const MIN_RATE_LIMIT_WINDOW_MS = 1_000;

export class SecurityConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SecurityConfigError';
  }
}

export interface SecurityConfig {
  rateLimitMax: number;
  rateLimitWindowMs: number;
  corsOrigins: readonly string[];
  auditLogPath: string;
}

export interface CreateSecurityConfigOptions {
  defaultAuditLogPath?: string;
}

function parsePositiveInteger(
  raw: string | undefined,
  name: string,
  fallback: number,
  minimum = 1,
): number {
  if (raw === undefined || raw.trim().length === 0) {
    return fallback;
  }
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) {
    throw new SecurityConfigError(
      `Invalid ${name}: must be an integer >= ${minimum}`,
    );
  }
  const value = Number(trimmed);
  if (!Number.isSafeInteger(value) || value < minimum) {
    throw new SecurityConfigError(
      `Invalid ${name}: must be an integer >= ${minimum}`,
    );
  }
  return value;
}

function parseCorsOrigins(raw: string | undefined): readonly string[] {
  if (raw === undefined || raw.trim().length === 0) {
    return [...DEFAULT_CORS_ORIGINS];
  }
  const origins: string[] = [];
  for (const part of raw.split(',')) {
    const candidate = part.trim();
    if (candidate.length === 0) {
      continue;
    }
    if (candidate === '*') {
      throw new SecurityConfigError(
        'Invalid TRIAGELOOP_CORS_ORIGINS: wildcard "*" is not allowed',
      );
    }
    let url: URL;
    try {
      url = new URL(candidate);
    } catch {
      throw new SecurityConfigError(
        'Invalid TRIAGELOOP_CORS_ORIGINS: origins must be valid http(s) URLs',
      );
    }
    if (
      (url.protocol !== 'http:' && url.protocol !== 'https:') ||
      url.origin !== candidate
    ) {
      throw new SecurityConfigError(
        'Invalid TRIAGELOOP_CORS_ORIGINS: origins must be exact http(s) origins',
      );
    }
    if (!origins.includes(candidate)) {
      origins.push(candidate);
    }
  }
  if (origins.length === 0) {
    return [...DEFAULT_CORS_ORIGINS];
  }
  return origins;
}

export function createSecurityConfig(
  env: NodeJS.ProcessEnv = process.env,
  options: CreateSecurityConfigOptions = {},
): SecurityConfig {
  const rateLimitMax = parsePositiveInteger(
    env.TRIAGELOOP_RATE_LIMIT_MAX,
    'TRIAGELOOP_RATE_LIMIT_MAX',
    DEFAULT_RATE_LIMIT_MAX,
  );
  const rateLimitWindowMs = parsePositiveInteger(
    env.TRIAGELOOP_RATE_LIMIT_WINDOW_MS,
    'TRIAGELOOP_RATE_LIMIT_WINDOW_MS',
    DEFAULT_RATE_LIMIT_WINDOW_MS,
    MIN_RATE_LIMIT_WINDOW_MS,
  );
  const corsOrigins = parseCorsOrigins(env.TRIAGELOOP_CORS_ORIGINS);
  const rawAuditPath = env.TRIAGELOOP_AUDIT_LOG_PATH?.trim();
  const auditLogPath = resolve(
    rawAuditPath && rawAuditPath.length > 0
      ? rawAuditPath
      : (options.defaultAuditLogPath ?? 'audit/audit.jsonl'),
  );
  return {
    rateLimitMax,
    rateLimitWindowMs,
    corsOrigins,
    auditLogPath,
  };
}
