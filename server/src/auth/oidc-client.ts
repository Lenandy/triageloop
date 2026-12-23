import { createPublicKey, verify as cryptoVerify } from 'node:crypto';
import type { JsonWebKey } from 'node:crypto';
import {
  TENANT_ID_PATTERN,
  type AuthPrincipal,
  type AuthRole,
} from './auth-config';
import type { OidcConfig } from './oidc-config';
import type { PendingAuthorization } from './oidc-store';

export class OidcAuthError extends Error {
  constructor(message = 'OIDC authentication failed') {
    super(message);
    this.name = 'OidcAuthError';
  }
}

export interface OidcProviderMetadata {
  issuer: string;
  authorizationEndpoint: string;
  tokenEndpoint: string;
  jwksUri: string;
}

export interface OidcClaims {
  [key: string]: unknown;
}

export type FetchLike = (
  input: string | URL,
  init?: RequestInit,
) => Promise<Response>;

export interface OidcClientOptions {
  config: OidcConfig;
  fetchFn?: FetchLike;
  nowMs?: () => number;
}

const JWKS_CACHE_TTL_MS = 5 * 60 * 1000;
const ROLE_PRIORITY: Record<AuthRole, number> = {
  viewer: 1,
  agent: 2,
  admin: 3,
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim().length > 0
    ? value.trim()
    : undefined;
}

function parseEndpointUrl(value: unknown, name: string): string {
  const raw = asString(value);
  if (!raw) {
    throw new OidcAuthError(`OIDC provider metadata is missing ${name}`);
  }
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new OidcAuthError(`OIDC provider metadata has invalid ${name}`);
  }
  if (
    (url.protocol !== 'http:' && url.protocol !== 'https:') ||
    url.username.length > 0 ||
    url.password.length > 0
  ) {
    throw new OidcAuthError(`OIDC provider metadata has invalid ${name}`);
  }
  return raw;
}

function decodeJwtPart(part: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(
      Buffer.from(part, 'base64url').toString('utf8'),
    );
    if (!isRecord(parsed)) {
      throw new Error('not an object');
    }
    return parsed;
  } catch {
    throw new OidcAuthError('OIDC ID token is malformed');
  }
}

export function mapOidcClaimsToPrincipal(
  claims: OidcClaims,
  config: OidcConfig,
): AuthPrincipal {
  const userId = asString(claims.sub);
  if (!userId) {
    throw new OidcAuthError('OIDC ID token is missing sub');
  }
  const rawTenant = asString(claims[config.tenantClaim]);
  const tenantId =
    rawTenant && TENANT_ID_PATTERN.test(rawTenant)
      ? rawTenant
      : config.defaultTenant;
  const rawRole = claims[config.roleClaim];
  const roleCandidates = (
    Array.isArray(rawRole) ? rawRole : [rawRole]
  )
    .map((item) => (typeof item === 'string' ? item.trim().toLowerCase() : ''))
    .filter((item): item is AuthRole =>
      item === 'admin' || item === 'agent' || item === 'viewer',
    );
  let role: AuthRole = 'viewer';
  for (const candidate of roleCandidates) {
    if (ROLE_PRIORITY[candidate] > ROLE_PRIORITY[role]) {
      role = candidate;
    }
  }
  return { tenantId, userId, role };
}

export class OidcClient {
  private readonly config: OidcConfig;
  private readonly fetchFn: FetchLike;
  private readonly nowMs: () => number;
  private metadataPromise?: Promise<OidcProviderMetadata>;
  private jwksCache?: { keys: JsonWebKey[]; fetchedAt: number };

  constructor(options: OidcClientOptions) {
    this.config = options.config;
    this.fetchFn =
      options.fetchFn ?? ((input, init) => globalThis.fetch(input, init));
    this.nowMs = options.nowMs ?? Date.now;
  }

  private get issuer(): string {
    return this.config.issuer ?? '';
  }

  private get clientId(): string {
    return this.config.clientId ?? '';
  }

  async discover(): Promise<OidcProviderMetadata> {
    if (!this.metadataPromise) {
      this.metadataPromise = this.fetchMetadata().catch((error: unknown) => {
        this.metadataPromise = undefined;
        throw error;
      });
    }
    return this.metadataPromise;
  }

  private async fetchMetadata(): Promise<OidcProviderMetadata> {
    const url = `${this.issuer}/.well-known/openid-configuration`;
    let response: Response;
    try {
      response = await this.fetchFn(url, {
        headers: { Accept: 'application/json' },
      });
    } catch {
      throw new OidcAuthError('OIDC provider discovery failed');
    }
    if (!response.ok) {
      throw new OidcAuthError('OIDC provider discovery failed');
    }
    let body: unknown;
    try {
      body = (await response.json()) as unknown;
    } catch {
      throw new OidcAuthError('OIDC provider discovery returned invalid JSON');
    }
    if (!isRecord(body) || asString(body.issuer) !== this.issuer) {
      throw new OidcAuthError('OIDC provider issuer mismatch');
    }
    return {
      issuer: this.issuer,
      authorizationEndpoint: parseEndpointUrl(
        body.authorization_endpoint,
        'authorization_endpoint',
      ),
      tokenEndpoint: parseEndpointUrl(body.token_endpoint, 'token_endpoint'),
      jwksUri: parseEndpointUrl(body.jwks_uri, 'jwks_uri'),
    };
  }

  async buildAuthorizationUrl(
    pending: PendingAuthorization,
  ): Promise<string> {
    const metadata = await this.discover();
    const url = new URL(metadata.authorizationEndpoint);
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('client_id', this.clientId);
    url.searchParams.set('redirect_uri', this.config.redirectUri);
    url.searchParams.set('scope', this.config.scopes);
    url.searchParams.set('state', pending.state);
    url.searchParams.set('nonce', pending.nonce);
    url.searchParams.set('code_challenge', pending.codeChallenge);
    url.searchParams.set('code_challenge_method', 'S256');
    return url.toString();
  }

  async exchangeCode(code: string, codeVerifier: string): Promise<string> {
    const metadata = await this.discover();
    const form = new URLSearchParams();
    form.set('grant_type', 'authorization_code');
    form.set('code', code);
    form.set('redirect_uri', this.config.redirectUri);
    form.set('client_id', this.clientId);
    form.set('code_verifier', codeVerifier);
    if (this.config.clientSecret) {
      form.set('client_secret', this.config.clientSecret);
    }
    let response: Response;
    try {
      response = await this.fetchFn(metadata.tokenEndpoint, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: form.toString(),
      });
    } catch {
      throw new OidcAuthError('OIDC token exchange failed');
    }
    if (!response.ok) {
      throw new OidcAuthError('OIDC token exchange failed');
    }
    let body: unknown;
    try {
      body = (await response.json()) as unknown;
    } catch {
      throw new OidcAuthError('OIDC token exchange returned invalid JSON');
    }
    if (!isRecord(body)) {
      throw new OidcAuthError('OIDC token exchange returned invalid JSON');
    }
    const idToken = asString(body.id_token);
    if (!idToken) {
      throw new OidcAuthError('OIDC token response is missing id_token');
    }
    return idToken;
  }

  private async getJwks(forceRefresh: boolean): Promise<JsonWebKey[]> {
    const now = this.nowMs();
    if (
      !forceRefresh &&
      this.jwksCache &&
      now - this.jwksCache.fetchedAt < JWKS_CACHE_TTL_MS
    ) {
      return this.jwksCache.keys;
    }
    const metadata = await this.discover();
    let response: Response;
    try {
      response = await this.fetchFn(metadata.jwksUri, {
        headers: { Accept: 'application/json' },
      });
    } catch {
      throw new OidcAuthError('OIDC JWKS fetch failed');
    }
    if (!response.ok) {
      throw new OidcAuthError('OIDC JWKS fetch failed');
    }
    let body: unknown;
    try {
      body = (await response.json()) as unknown;
    } catch {
      throw new OidcAuthError('OIDC JWKS returned invalid JSON');
    }
    if (!isRecord(body) || !Array.isArray(body.keys)) {
      throw new OidcAuthError('OIDC JWKS returned invalid keys');
    }
    const keys = body.keys.filter(
      (key): key is JsonWebKey =>
        isRecord(key) && typeof key.kty === 'string',
    );
    if (keys.length === 0) {
      throw new OidcAuthError('OIDC JWKS contains no usable keys');
    }
    this.jwksCache = { keys, fetchedAt: now };
    return keys;
  }

  private async findVerificationKey(kid: string | undefined): Promise<JsonWebKey> {
    const matches = (keys: JsonWebKey[]) =>
      keys.find(
        (key) =>
          key.kty === 'RSA' &&
          (key.alg === undefined || key.alg === 'RS256') &&
          (key.use === undefined || key.use === 'sig') &&
          (kid === undefined || key.kid === kid) &&
          (kid !== undefined || keys.length === 1),
      );
    let keys = await this.getJwks(false);
    let key = matches(keys);
    if (!key) {
      keys = await this.getJwks(true);
      key = matches(keys);
    }
    if (!key) {
      throw new OidcAuthError('OIDC signing key not found');
    }
    return key;
  }

  async verifyIdToken(
    idToken: string,
    expectedNonce: string,
  ): Promise<OidcClaims> {
    const parts = idToken.split('.');
    if (parts.length !== 3 || parts.some((part) => part.length === 0)) {
      throw new OidcAuthError('OIDC ID token is malformed');
    }
    const [headerPart, payloadPart, signaturePart] = parts as [
      string,
      string,
      string,
    ];
    const header = decodeJwtPart(headerPart);
    if (header.alg !== 'RS256') {
      throw new OidcAuthError('OIDC ID token algorithm is not allowed');
    }
    const kid = asString(header.kid);
    const jwk = await this.findVerificationKey(kid);
    let verified = false;
    try {
      const publicKey = createPublicKey({ key: jwk, format: 'jwk' });
      verified = cryptoVerify(
        'RSA-SHA256',
        Buffer.from(`${headerPart}.${payloadPart}`, 'utf8'),
        publicKey,
        Buffer.from(signaturePart, 'base64url'),
      );
    } catch {
      verified = false;
    }
    if (!verified) {
      throw new OidcAuthError('OIDC ID token signature is invalid');
    }
    const claims = decodeJwtPart(payloadPart);
    if (asString(claims.iss) !== this.issuer) {
      throw new OidcAuthError('OIDC ID token issuer mismatch');
    }
    const audience = claims.aud;
    const audienceMatches =
      typeof audience === 'string'
        ? audience === this.clientId
        : Array.isArray(audience) &&
          audience.some((item) => item === this.clientId);
    if (!audienceMatches) {
      throw new OidcAuthError('OIDC ID token audience mismatch');
    }
    const nowSeconds = Math.floor(this.nowMs() / 1000);
    if (typeof claims.exp !== 'number' || claims.exp <= nowSeconds) {
      throw new OidcAuthError('OIDC ID token is expired');
    }
    if (typeof claims.nbf === 'number' && claims.nbf > nowSeconds) {
      throw new OidcAuthError('OIDC ID token is not valid yet');
    }
    if (claims.nonce !== expectedNonce) {
      throw new OidcAuthError('OIDC ID token nonce mismatch');
    }
    if (!asString(claims.sub)) {
      throw new OidcAuthError('OIDC ID token is missing sub');
    }
    return claims;
  }
}
