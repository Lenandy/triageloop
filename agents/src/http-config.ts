export interface HttpServerConfig {
  host: string;
  port: number;
  token?: string;
  sessionTtlMs: number;
  maxSessions: number;
  approvalTimeoutMs: number;
  maxBodyBytes: number;
  heartbeatMs: number;
}

export const DEFAULT_HTTP_CONFIG: HttpServerConfig = {
  host: '127.0.0.1',
  port: 3100,
  sessionTtlMs: 30 * 60 * 1000,
  maxSessions: 100,
  approvalTimeoutMs: 60 * 1000,
  maxBodyBytes: 64 * 1024,
  heartbeatMs: 15 * 1000,
};

export class HttpConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'HttpConfigError';
  }
}

function parseIntegerEnv(
  value: string | undefined,
  name: string,
  fallback: number,
  min: number,
  max: number,
): number {
  const trimmed = value?.trim();
  if (!trimmed) {
    return fallback;
  }
  if (!/^\d+$/.test(trimmed)) {
    throw new HttpConfigError(
      `${name} must be an integer between ${min} and ${max}`,
    );
  }
  const parsed = Number(trimmed);
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
    throw new HttpConfigError(
      `${name} must be an integer between ${min} and ${max}`,
    );
  }
  return parsed;
}

export function loadHttpConfig(
  env: NodeJS.ProcessEnv = process.env,
): HttpServerConfig {
  const token = env.AGENTS_HTTP_TOKEN?.trim();
  return {
    host: env.AGENTS_HTTP_HOST?.trim() || DEFAULT_HTTP_CONFIG.host,
    port: parseIntegerEnv(
      env.AGENTS_HTTP_PORT,
      'AGENTS_HTTP_PORT',
      DEFAULT_HTTP_CONFIG.port,
      0,
      65535,
    ),
    ...(token ? { token } : {}),
    sessionTtlMs: parseIntegerEnv(
      env.AGENTS_SESSION_TTL_MS,
      'AGENTS_SESSION_TTL_MS',
      DEFAULT_HTTP_CONFIG.sessionTtlMs,
      1,
      24 * 60 * 60 * 1000,
    ),
    maxSessions: parseIntegerEnv(
      env.AGENTS_MAX_SESSIONS,
      'AGENTS_MAX_SESSIONS',
      DEFAULT_HTTP_CONFIG.maxSessions,
      1,
      10000,
    ),
    approvalTimeoutMs: parseIntegerEnv(
      env.AGENTS_APPROVAL_TIMEOUT_MS,
      'AGENTS_APPROVAL_TIMEOUT_MS',
      DEFAULT_HTTP_CONFIG.approvalTimeoutMs,
      1,
      60 * 60 * 1000,
    ),
    maxBodyBytes: parseIntegerEnv(
      env.AGENTS_HTTP_BODY_LIMIT_BYTES,
      'AGENTS_HTTP_BODY_LIMIT_BYTES',
      DEFAULT_HTTP_CONFIG.maxBodyBytes,
      1,
      10 * 1024 * 1024,
    ),
    heartbeatMs: parseIntegerEnv(
      env.AGENTS_HTTP_HEARTBEAT_MS,
      'AGENTS_HTTP_HEARTBEAT_MS',
      DEFAULT_HTTP_CONFIG.heartbeatMs,
      1,
      60 * 60 * 1000,
    ),
  };
}
