import {
  createHash,
  generateKeyPairSync,
  sign,
} from 'node:crypto';
import { createOidcConfig, type OidcConfig } from './oidc-config';
import {
  OidcAuthError,
  OidcClient,
  mapOidcClaimsToPrincipal,
  type FetchLike,
  type OidcClaims,
} from './oidc-client';
import { OidcPendingStore } from './oidc-store';

const ISSUER = 'https://idp.example.test';
const CLIENT_ID = 'triageloop-web';
const CLIENT_SECRET = 'secret-client-value';
const REDIRECT_URI = 'https://app.example.test/auth/oidc/callback';
const NOW_MS = 1_800_000_000_000;
const NOW_SECONDS = Math.floor(NOW_MS / 1000);
const AUTH_ENDPOINT = `${ISSUER}/authorize`;
const TOKEN_ENDPOINT = `${ISSUER}/token`;
const JWKS_URI = `${ISSUER}/jwks`;

const { publicKey, privateKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
});
const baseJwk = {
  ...publicKey.export({ format: 'jwk' }),
  kid: 'key-1',
  use: 'sig',
  alg: 'RS256',
};

function base64url(value: string | Buffer): string {
  return Buffer.from(value)
    .toString('base64url');
}

function signJwt(
  claims: OidcClaims,
  options: { alg?: string; kid?: string; key?: typeof privateKey } = {},
): string {
  const header = {
    alg: options.alg ?? 'RS256',
    typ: 'JWT',
    ...(options.kid ? { kid: options.kid } : { kid: 'key-1' }),
  };
  const head = base64url(JSON.stringify(header));
  const payload = base64url(JSON.stringify(claims));
  const signingInput = `${head}.${payload}`;
  if (options.alg === 'none') {
    return `${signingInput}.`;
  }
  const signature = sign(
    'RSA-SHA256',
    Buffer.from(signingInput),
    options.key ?? privateKey,
  ).toString('base64url');
  return `${signingInput}.${signature}`;
}

function validClaims(overrides: OidcClaims = {}): OidcClaims {
  return {
    iss: ISSUER,
    aud: CLIENT_ID,
    exp: NOW_SECONDS + 300,
    nbf: NOW_SECONDS - 10,
    nonce: 'nonce-1',
    sub: 'alice-sub',
    tenant_id: 'acme',
    role: 'agent',
    ...overrides,
  };
}

function makeConfig(): OidcConfig {
  return createOidcConfig({
    TRIAGELOOP_OIDC_ISSUER: ISSUER,
    TRIAGELOOP_OIDC_CLIENT_ID: CLIENT_ID,
    TRIAGELOOP_OIDC_CLIENT_SECRET: CLIENT_SECRET,
    TRIAGELOOP_OIDC_REDIRECT_URI: REDIRECT_URI,
  });
}

function makeFakeFetch(options: {
  metadataOverride?: Record<string, unknown>;
  tokenStatus?: number;
  tokenBody?: Record<string, unknown>;
  jwksOverride?: () => Record<string, unknown>;
} = {}): {
  fetchFn: FetchLike;
  calls: Array<{ url: string; init?: RequestInit }>;
  setTokenBody: (body: Record<string, unknown>) => void;
} {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  let tokenBody: Record<string, unknown> = options.tokenBody ?? {};
  const metadata = {
    issuer: ISSUER,
    authorization_endpoint: AUTH_ENDPOINT,
    token_endpoint: TOKEN_ENDPOINT,
    jwks_uri: JWKS_URI,
    ...options.metadataOverride,
  };
  const fetchFn: FetchLike = async (input, init) => {
    const url = input.toString();
    calls.push({ url, init });
    if (url === `${ISSUER}/.well-known/openid-configuration`) {
      return new Response(JSON.stringify(metadata), { status: 200 });
    }
    if (url === TOKEN_ENDPOINT) {
      return new Response(JSON.stringify(tokenBody), {
        status: options.tokenStatus ?? 200,
      });
    }
    if (url === JWKS_URI) {
      const jwks = options.jwksOverride
        ? options.jwksOverride()
        : { keys: [baseJwk] };
      return new Response(JSON.stringify(jwks), { status: 200 });
    }
    return new Response('not found', { status: 404 });
  };
  return {
    fetchFn,
    calls,
    setTokenBody: (body) => {
      tokenBody = body;
    },
  };
}

describe('OidcClient', () => {
  it('discovers metadata, caches it and builds an Authorization Code + PKCE URL', async () => {
    const fake = makeFakeFetch();
    const client = new OidcClient({
      config: makeConfig(),
      fetchFn: fake.fetchFn,
      nowMs: () => NOW_MS,
    });
    const pending = new OidcPendingStore(600_000).create(NOW_MS);
    const url = new URL(await client.buildAuthorizationUrl(pending));
    const second = new URL(await client.buildAuthorizationUrl(pending));
    expect(second.toString()).toBe(url.toString());
    expect(url.origin + url.pathname).toBe(AUTH_ENDPOINT);
    expect(url.searchParams.get('response_type')).toBe('code');
    expect(url.searchParams.get('client_id')).toBe(CLIENT_ID);
    expect(url.searchParams.get('redirect_uri')).toBe(REDIRECT_URI);
    expect(url.searchParams.get('scope')).toContain('openid');
    expect(url.searchParams.get('state')).toBe(pending.state);
    expect(url.searchParams.get('nonce')).toBe(pending.nonce);
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(url.searchParams.get('code_challenge')).toBe(
      createHash('sha256')
        .update(pending.codeVerifier, 'ascii')
        .digest('base64url'),
    );
    expect(
      fake.calls.filter((call) => call.url.endsWith('openid-configuration')),
    ).toHaveLength(1);
  });

  it('rejects discovery with mismatched issuer or invalid endpoints', async () => {
    const mismatch = new OidcClient({
      config: makeConfig(),
      fetchFn: makeFakeFetch({
        metadataOverride: { issuer: 'https://other.test' },
      }).fetchFn,
    });
    await expect(mismatch.discover()).rejects.toBeInstanceOf(OidcAuthError);

    const invalidEndpoint = new OidcClient({
      config: makeConfig(),
      fetchFn: makeFakeFetch({
        metadataOverride: { token_endpoint: 'ftp://idp.test/token' },
      }).fetchFn,
    });
    await expect(invalidEndpoint.discover()).rejects.toBeInstanceOf(
      OidcAuthError,
    );
  });

  it('exchanges the authorization code with PKCE verifier and client secret', async () => {
    const fake = makeFakeFetch();
    const client = new OidcClient({
      config: makeConfig(),
      fetchFn: fake.fetchFn,
      nowMs: () => NOW_MS,
    });
    const pending = new OidcPendingStore(600_000).create(NOW_MS);
    const idToken = signJwt(validClaims({ nonce: pending.nonce }));
    fake.setTokenBody({ id_token: idToken });
    const returned = await client.exchangeCode('auth-code-1', pending.codeVerifier);
    expect(returned).toBe(idToken);
    const tokenCall = fake.calls.find((call) => call.url === TOKEN_ENDPOINT);
    expect(tokenCall?.init?.method).toBe('POST');
    const rawBody = tokenCall?.init?.body;
    const form = new URLSearchParams(
      typeof rawBody === 'string' ? rawBody : '',
    );
    expect(form.get('grant_type')).toBe('authorization_code');
    expect(form.get('code')).toBe('auth-code-1');
    expect(form.get('code_verifier')).toBe(pending.codeVerifier);
    expect(form.get('client_secret')).toBe(CLIENT_SECRET);
    expect(form.get('redirect_uri')).toBe(REDIRECT_URI);

    fake.setTokenBody({ error: 'invalid_grant' });
    await expect(
      client.exchangeCode('auth-code-2', pending.codeVerifier),
    ).rejects.toThrow(new OidcAuthError('OIDC token response is missing id_token'));
  });

  it('surfaces generic errors on failed token exchange without provider body', async () => {
    const fake = makeFakeFetch({ tokenStatus: 400 });
    const client = new OidcClient({
      config: makeConfig(),
      fetchFn: fake.fetchFn,
      nowMs: () => NOW_MS,
    });
    await expect(client.exchangeCode('code', 'verifier')).rejects.toThrow(
      'OIDC token exchange failed',
    );
  });

  it('verifies RS256 ID tokens via JWKS and maps claims to principal', async () => {
    const fake = makeFakeFetch();
    const client = new OidcClient({
      config: makeConfig(),
      fetchFn: fake.fetchFn,
      nowMs: () => NOW_MS,
    });
    const claims = await client.verifyIdToken(
      signJwt(validClaims()),
      'nonce-1',
    );
    expect(mapOidcClaimsToPrincipal(claims, makeConfig())).toEqual({
      tenantId: 'acme',
      userId: 'alice-sub',
      role: 'agent',
    });
  });

  it('rejects bad signatures, disallowed algorithms and bad claims', async () => {
    const fake = makeFakeFetch();
    const client = new OidcClient({
      config: makeConfig(),
      fetchFn: fake.fetchFn,
      nowMs: () => NOW_MS,
    });
    const cases: Array<{ token: string; nonce?: string }> = [
      { token: signJwt(validClaims(), { alg: 'none' }), nonce: 'nonce-1' },
      { token: signJwt(validClaims({ nonce: 'other' })), nonce: 'nonce-1' },
      { token: signJwt(validClaims({ aud: 'other-client' })), nonce: 'nonce-1' },
      { token: signJwt(validClaims({ iss: 'https://other.test' })), nonce: 'nonce-1' },
      { token: signJwt(validClaims({ exp: NOW_SECONDS - 1 })), nonce: 'nonce-1' },
      { token: signJwt(validClaims({ nbf: NOW_SECONDS + 60 })), nonce: 'nonce-1' },
      { token: signJwt(validClaims({ sub: '' })), nonce: 'nonce-1' },
      {
        token: `${signJwt(validClaims())}x`,
        nonce: 'nonce-1',
      },
      { token: 'not-a-jwt', nonce: 'nonce-1' },
    ];
    for (const item of cases) {
      await expect(
        client.verifyIdToken(item.token, item.nonce ?? 'nonce-1'),
      ).rejects.toBeInstanceOf(OidcAuthError);
    }
  });

  it('refreshes JWKS once for an unknown kid and rejects unknown keys', async () => {
    const otherPair = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const unknownKidToken = signJwt(validClaims(), { kid: 'missing-key' });
    const fake = makeFakeFetch({
      jwksOverride: () => ({ keys: [baseJwk] }),
    });
    const client = new OidcClient({
      config: makeConfig(),
      fetchFn: fake.fetchFn,
      nowMs: () => NOW_MS,
    });
    await expect(
      client.verifyIdToken(unknownKidToken, 'nonce-1'),
    ).rejects.toBeInstanceOf(OidcAuthError);
    expect(fake.calls.filter((call) => call.url === JWKS_URI)).toHaveLength(2);

    const wrongKey = new OidcClient({
      config: makeConfig(),
      fetchFn: makeFakeFetch({
        jwksOverride: () => ({
          keys: [
            {
              ...otherPair.publicKey.export({ format: 'jwk' }),
              kid: 'key-1',
              use: 'sig',
              alg: 'RS256',
            },
          ],
        }),
      }).fetchFn,
      nowMs: () => NOW_MS,
    });
    await expect(
      wrongKey.verifyIdToken(signJwt(validClaims()), 'nonce-1'),
    ).rejects.toBeInstanceOf(OidcAuthError);
  });

  it('maps roles to highest recognized value and falls back to viewer/default tenant', () => {
    const config = makeConfig();
    expect(
      mapOidcClaimsToPrincipal(
        {
          sub: 'u1',
          tenant_id: '../escape',
          role: ['viewer', 'admin', 'unknown'],
        },
        config,
      ),
    ).toEqual({ tenantId: 'default', userId: 'u1', role: 'admin' });
    expect(
      mapOidcClaimsToPrincipal({ sub: 'u2', role: 'superadmin' }, config),
    ).toEqual({ tenantId: 'default', userId: 'u2', role: 'viewer' });
    expect(
      mapOidcClaimsToPrincipal(
        { sub: 'u3', tenant_id: 'acme', role: 'agent' },
        config,
      ),
    ).toEqual({ tenantId: 'acme', userId: 'u3', role: 'agent' });
    expect(() => mapOidcClaimsToPrincipal({}, config)).toThrow(
      OidcAuthError,
    );
  });
});
