import { TENANT_ID_PATTERN } from './auth-config';

export const OIDC_CONFIG = 'TRIAGELOOP_OIDC_CONFIG';
export const OIDC_SESSION_STORE = 'TRIAGELOOP_OIDC_SESSION_STORE';
export const OIDC_SERVICE = 'TRIAGELOOP_OIDC_SERVICE';

export const DEFAULT_OIDC_REDIRECT_URI =
  'http://localhost:3000/auth/oidc/callback';
export const DEFAULT_OIDC_POST_LOGIN_REDIRECT = 'http://localhost:5173/';
export const DEFAULT_OIDC_SCOPES = 'openid profile email';
export const DEFAULT_OIDC_TENANT_CLAIM = 'tenant_id';
export const DEFAULT_OIDC_ROLE_CLAIM = 'role';
export const DEFAULT_OIDC_DEFAULT_TENANT = 'default';
export const DEFAULT_OIDC_SESSION_TTL_MS = 8 * 60 * 60 * 1000;
export const DEFAULT_OIDC_PENDING_TTL_MS = 10 * 60 * 1000;
export const DEFAULT_OIDC_COOKIE_NAME = 'triageloop_session';
export const MIN_OIDC_SESSION_TTL_MS = 60_000;

export class OidcConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'OidcConfigError';
  }
}

export interface OidcConfig {
  enabled: boolean;
  issuer?: string;
  clientId?: string;
  clientSecret?: string;
  redirectUri: string;
  postLoginRedirect: string;
  scopes: string;
  tenantClaim: string;
  defaultTenant: string;
  roleClaim: string;
  sessionTtlMs: number;
  pendingTtlMs: number;
  cookieName: string;
  cookieSecure: boolean;
}

function parseHttpUrl(
  value: string,
  name: string,
  options: { allowRelativePath?: boolean } = {},
): string {
  if (
    options.allowRelativePath &&
    value.startsWith('/') &&
    !value.startsWith('//')
  ) {
    return value;
  }
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new OidcConfigError(
      `Invalid ${name}: must be an absolute http(s) URL`,
    );
  }
  if (
    (url.protocol !== 'http:' && url.protocol !== 'https:') ||
    !url.hostname ||
    url.username.length > 0 ||
    url.password.length > 0 ||
    url.hash.length > 0
  ) {
    throw new OidcConfigError(
      `Invalid ${name}: must be an absolute http(s) URL`,
    );
  }
  return value;
}

function parseClaimName(
  raw: string | undefined,
  name: string,
  fallback: string,
): string {
  if (raw === undefined || raw.trim().length === 0) {
    return fallback;
  }
  const value = raw.trim();
  if (!/^[A-Za-z0-9_.:-]+$/.test(value)) {
    throw new OidcConfigError(
      `Invalid ${name}: must be a simple claim name`,
    );
  }
  return value;
}

function parsePositiveInteger(
  raw: string | undefined,
  name: string,
  fallback: number,
  minimum: number,
): number {
  if (raw === undefined || raw.trim().length === 0) {
    return fallback;
  }
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) {
    throw new OidcConfigError(
      `Invalid ${name}: must be an integer >= ${minimum}`,
    );
  }
  const value = Number(trimmed);
  if (!Number.isSafeInteger(value) || value < minimum) {
    throw new OidcConfigError(
      `Invalid ${name}: must be an integer >= ${minimum}`,
    );
  }
  return value;
}

function parseBooleanEnv(
  raw: string | undefined,
  name: string,
  fallback: boolean,
): boolean {
  if (raw === undefined || raw.trim().length === 0) {
    return fallback;
  }
  const value = raw.trim().toLowerCase();
  if (value === 'true' || value === '1') {
    return true;
  }
  if (value === 'false' || value === '0') {
    return false;
  }
  throw new OidcConfigError(
    `Invalid ${name}: must be true or false`,
  );
}

export function createOidcConfig(
  env: NodeJS.ProcessEnv = process.env,
): OidcConfig {
  const rawIssuer = env.TRIAGELOOP_OIDC_ISSUER?.trim() ?? '';
  const rawClientId = env.TRIAGELOOP_OIDC_CLIENT_ID?.trim() ?? '';
  const defaults = {
    redirectUri: DEFAULT_OIDC_REDIRECT_URI,
    postLoginRedirect: DEFAULT_OIDC_POST_LOGIN_REDIRECT,
    scopes: DEFAULT_OIDC_SCOPES,
    tenantClaim: DEFAULT_OIDC_TENANT_CLAIM,
    defaultTenant: DEFAULT_OIDC_DEFAULT_TENANT,
    roleClaim: DEFAULT_OIDC_ROLE_CLAIM,
    sessionTtlMs: DEFAULT_OIDC_SESSION_TTL_MS,
    pendingTtlMs: DEFAULT_OIDC_PENDING_TTL_MS,
    cookieName: DEFAULT_OIDC_COOKIE_NAME,
    cookieSecure: false,
  };

  if (rawIssuer.length === 0 && rawClientId.length === 0) {
    return { enabled: false, ...defaults };
  }
  if (rawIssuer.length === 0 || rawClientId.length === 0) {
    throw new OidcConfigError(
      'Invalid OIDC configuration: TRIAGELOOP_OIDC_ISSUER and TRIAGELOOP_OIDC_CLIENT_ID must both be set',
    );
  }

  const issuerUrl = parseHttpUrl(rawIssuer, 'TRIAGELOOP_OIDC_ISSUER');
  const issuer = issuerUrl.replace(/\/+$/, '');
  const clientId = rawClientId;
  const clientSecret = env.TRIAGELOOP_OIDC_CLIENT_SECRET?.trim();

  const redirectUri = parseHttpUrl(
    env.TRIAGELOOP_OIDC_REDIRECT_URI?.trim() ||
      DEFAULT_OIDC_REDIRECT_URI,
    'TRIAGELOOP_OIDC_REDIRECT_URI',
  );
  const postLoginRedirect = parseHttpUrl(
    env.TRIAGELOOP_OIDC_POST_LOGIN_REDIRECT?.trim() ||
      DEFAULT_OIDC_POST_LOGIN_REDIRECT,
    'TRIAGELOOP_OIDC_POST_LOGIN_REDIRECT',
    { allowRelativePath: true },
  );
  const rawScopes =
    env.TRIAGELOOP_OIDC_SCOPES?.trim() || DEFAULT_OIDC_SCOPES;
  const scopeTokens = rawScopes.split(/\s+/).filter((part) => part.length > 0);
  if (scopeTokens.length === 0 || !scopeTokens.includes('openid')) {
    throw new OidcConfigError(
      'Invalid TRIAGELOOP_OIDC_SCOPES: must include "openid"',
    );
  }
  const scopes = scopeTokens.join(' ');
  const tenantClaim = parseClaimName(
    env.TRIAGELOOP_OIDC_TENANT_CLAIM,
    'TRIAGELOOP_OIDC_TENANT_CLAIM',
    DEFAULT_OIDC_TENANT_CLAIM,
  );
  const roleClaim = parseClaimName(
    env.TRIAGELOOP_OIDC_ROLE_CLAIM,
    'TRIAGELOOP_OIDC_ROLE_CLAIM',
    DEFAULT_OIDC_ROLE_CLAIM,
  );
  const defaultTenant =
    env.TRIAGELOOP_OIDC_DEFAULT_TENANT?.trim() ||
    DEFAULT_OIDC_DEFAULT_TENANT;
  if (!TENANT_ID_PATTERN.test(defaultTenant)) {
    throw new OidcConfigError(
      'Invalid TRIAGELOOP_OIDC_DEFAULT_TENANT: must match tenantId pattern',
    );
  }
  const sessionTtlMs = parsePositiveInteger(
    env.TRIAGELOOP_OIDC_SESSION_TTL_MS,
    'TRIAGELOOP_OIDC_SESSION_TTL_MS',
    DEFAULT_OIDC_SESSION_TTL_MS,
    MIN_OIDC_SESSION_TTL_MS,
  );
  const cookieName =
    env.TRIAGELOOP_OIDC_COOKIE_NAME?.trim() || DEFAULT_OIDC_COOKIE_NAME;
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(cookieName)) {
    throw new OidcConfigError(
      'Invalid TRIAGELOOP_OIDC_COOKIE_NAME: must contain only letters, digits, "_" or "-"',
    );
  }
  const cookieSecure = parseBooleanEnv(
    env.TRIAGELOOP_OIDC_COOKIE_SECURE,
    'TRIAGELOOP_OIDC_COOKIE_SECURE',
    redirectUri.startsWith('https://'),
  );

  return {
    enabled: true,
    issuer,
    clientId,
    ...(clientSecret && clientSecret.length > 0 ? { clientSecret } : {}),
    redirectUri,
    postLoginRedirect,
    scopes,
    tenantClaim,
    defaultTenant,
    roleClaim,
    sessionTtlMs,
    pendingTtlMs: DEFAULT_OIDC_PENDING_TTL_MS,
    cookieName,
    cookieSecure,
  };
}
