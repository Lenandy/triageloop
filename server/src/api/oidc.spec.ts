import {
  Body,
  Controller,
  Get,
  INestApplication,
  Post,
  Req,
  UseGuards,
  type Provider,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  createHash,
  generateKeyPairSync,
  sign,
} from 'node:crypto';
import request from 'supertest';
import {
  AUTH_CONFIG,
  OIDC_CONFIG,
  OIDC_SERVICE,
  OIDC_SESSION_STORE,
  OidcClient,
  OidcPendingStore,
  OidcService,
  OidcSessionStore,
  createAuthConfig,
  createOidcConfig,
  type FetchLike,
  type OidcClaims,
  type OidcConfig,
} from '../auth';
import { AuthController } from './auth.controller';
import { AuthGuard, getRequestPrincipal } from './auth.guard';
import { OidcController } from './oidc.controller';
import {
  RATE_LIMIT_NOW,
  SECURITY_CONFIG,
  RateLimitGuard,
  createSecurityConfig,
} from '../security';

@Controller('tickets')
@UseGuards(RateLimitGuard, AuthGuard)
class OidcTicketsController {
  @Get()
  list(@Req() req: Request) {
    return { tickets: [], principal: getRequestPrincipal(req as never) };
  }

  @Post()
  create(@Body() body: unknown, @Req() req: Request) {
    return {
      created: true,
      principal: getRequestPrincipal(req as never),
      body,
    };
  }
}

const ISSUER = 'https://idp.example.test';
const CLIENT_ID = 'triageloop-web';
const AUTH_ENDPOINT = `${ISSUER}/authorize`;
const TOKEN_ENDPOINT = `${ISSUER}/token`;
const JWKS_URI = `${ISSUER}/jwks`;
const NOW_MS = 1_800_000_000_000;
const NOW_SECONDS = Math.floor(NOW_MS / 1000);
const SESSION_COOKIE = 'triageloop_session';
const STATE_COOKIE = `${SESSION_COOKIE}_oidc_state`;

const { publicKey, privateKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
});
const jwk = {
  ...publicKey.export({ format: 'jwk' }),
  kid: 'key-1',
  use: 'sig',
  alg: 'RS256',
};

function signJwt(claims: OidcClaims, key = privateKey): string {
  const header = Buffer.from(
    JSON.stringify({ alg: 'RS256', typ: 'JWT', kid: 'key-1' }),
  ).toString('base64url');
  const payload = Buffer.from(JSON.stringify(claims)).toString('base64url');
  const signingInput = `${header}.${payload}`;
  const signature = sign(
    'RSA-SHA256',
    Buffer.from(signingInput),
    key,
  ).toString('base64url');
  return `${signingInput}.${signature}`;
}

function cookiePair(
  setCookie: string | string[] | undefined,
  name: string,
): string | undefined {
  const list = Array.isArray(setCookie)
    ? setCookie
    : setCookie
      ? [setCookie]
      : [];
  for (const raw of list) {
    const [pair] = raw.split(';');
    if (pair?.startsWith(`${name}=`)) {
      return pair;
    }
  }
  return undefined;
}

function setCookieHeader(
  setCookie: string | string[] | undefined,
): string[] {
  return Array.isArray(setCookie)
    ? setCookie
    : setCookie
      ? [setCookie]
      : [];
}

function enabledConfig(overrides: NodeJS.ProcessEnv = {}): OidcConfig {
  return createOidcConfig({
    TRIAGELOOP_OIDC_ISSUER: ISSUER,
    TRIAGELOOP_OIDC_CLIENT_ID: CLIENT_ID,
    TRIAGELOOP_OIDC_CLIENT_SECRET: 'secret-client-value',
    TRIAGELOOP_OIDC_REDIRECT_URI: 'https://app.example.test/auth/oidc/callback',
    ...overrides,
  });
}

describe('OIDC API integration', () => {
  const apps: INestApplication[] = [];

  afterEach(async () => {
    while (apps.length > 0) {
      const app = apps.pop();
      if (app) {
        await app.close();
      }
    }
  });

  async function createApp(options: {
    config: OidcConfig;
    staticTokens?: string;
    rateLimitMax?: number;
  }): Promise<{
    app: INestApplication;
    sessions: OidcSessionStore;
    tokenBodies: string[];
    setTokenBody: (body: Record<string, unknown>) => void;
  }> {
    const tokenBodies: string[] = [];
    let tokenBody: Record<string, unknown> = {};
    const fetchFn: FetchLike = async (input, init) => {
      const url = input.toString();
      if (url === `${ISSUER}/.well-known/openid-configuration`) {
        return new Response(
          JSON.stringify({
            issuer: ISSUER,
            authorization_endpoint: AUTH_ENDPOINT,
            token_endpoint: TOKEN_ENDPOINT,
            jwks_uri: JWKS_URI,
          }),
          { status: 200 },
        );
      }
      if (url === TOKEN_ENDPOINT) {
        tokenBodies.push(
          typeof init?.body === 'string' ? init.body : '',
        );
        return new Response(JSON.stringify(tokenBody), { status: 200 });
      }
      if (url === JWKS_URI) {
        return new Response(JSON.stringify({ keys: [jwk] }), { status: 200 });
      }
      return new Response('not found', { status: 404 });
    };
    const sessions = new OidcSessionStore(options.config.sessionTtlMs);
    const service = new OidcService({
      config: options.config,
      client: new OidcClient({
        config: options.config,
        fetchFn,
        nowMs: () => NOW_MS,
      }),
      sessions,
      pending: new OidcPendingStore(options.config.pendingTtlMs),
      nowMs: () => NOW_MS,
    });
    const providers: Provider[] = [
      { provide: OIDC_CONFIG, useValue: options.config },
      { provide: OIDC_SESSION_STORE, useValue: sessions },
      { provide: OIDC_SERVICE, useValue: service },
      { provide: RATE_LIMIT_NOW, useValue: () => NOW_MS },
    ];
    if (options.staticTokens !== undefined) {
      providers.push({
        provide: AUTH_CONFIG,
        useValue: createAuthConfig({
          TRIAGELOOP_AUTH_TOKENS: options.staticTokens,
        }),
      });
    }
    if (options.rateLimitMax !== undefined) {
      providers.push({
        provide: SECURITY_CONFIG,
        useValue: createSecurityConfig({
          TRIAGELOOP_RATE_LIMIT_MAX: String(options.rateLimitMax),
          TRIAGELOOP_RATE_LIMIT_WINDOW_MS: '60000',
        }),
      });
    }
    const moduleRef = await Test.createTestingModule({
      controllers: [AuthController, OidcController, OidcTicketsController],
      providers,
    }).compile();
    const app = moduleRef.createNestApplication();
    await app.init();
    apps.push(app);
    return {
      app,
      sessions,
      tokenBodies,
      setTokenBody: (body) => {
        tokenBody = body;
      },
    };
  }

  async function startLogin(
    app: INestApplication,
  ): Promise<{ state: string; nonce: string; challenge: string; cookie: string }> {
    const response = await request(app.getHttpServer())
      .get('/auth/oidc/login')
      .expect(302);
    const location = new URL(String(response.headers.location));
    const state = location.searchParams.get('state') ?? '';
    const nonce = location.searchParams.get('nonce') ?? '';
    const challenge = location.searchParams.get('code_challenge') ?? '';
    expect(location.origin + location.pathname).toBe(AUTH_ENDPOINT);
    expect(location.searchParams.get('response_type')).toBe('code');
    expect(location.searchParams.get('client_id')).toBe(CLIENT_ID);
    expect(location.searchParams.get('code_challenge_method')).toBe('S256');
    const stateCookie = setCookieHeader(response.headers['set-cookie']).find(
      (cookie) => cookie.startsWith(`${STATE_COOKIE}=`),
    );
    expect(stateCookie).toContain('HttpOnly');
    expect(stateCookie).toContain('SameSite=Lax');
    const pair = cookiePair(response.headers['set-cookie'], STATE_COOKIE);
    expect(pair).toBeDefined();
    return {
      state,
      nonce,
      challenge,
      cookie: pair ?? '',
    };
  }

  function claims(nonce: string, overrides: OidcClaims = {}): OidcClaims {
    return {
      iss: ISSUER,
      aud: CLIENT_ID,
      exp: NOW_SECONDS + 300,
      nonce,
      sub: 'alice-sub',
      tenant_id: 'acme',
      role: 'agent',
      ...overrides,
    };
  }

  it('completes login, maps principal, supports logout and rejects state replay', async () => {
    const { app, setTokenBody, tokenBodies } = await createApp({
      config: enabledConfig(),
    });
    const server = app.getHttpServer();

    const statusResponse = await request(server)
      .get('/auth/oidc/status')
      .expect(200);
    expect(statusResponse.body).toEqual({ enabled: true });

    const start = await startLogin(app);
    setTokenBody({
      id_token: signJwt(claims(start.nonce)),
    });
    const callback = await request(server)
      .get('/auth/oidc/callback')
      .query({ code: 'auth-code-1', state: start.state })
      .set('Cookie', start.cookie)
      .expect(302);
    expect(callback.headers.location).toBe('http://localhost:5173/');
    const setCookies = setCookieHeader(callback.headers['set-cookie']);
    const sessionCookie = setCookies.find((cookie) =>
      cookie.startsWith(`${SESSION_COOKIE}=`),
    );
    expect(sessionCookie).toContain('HttpOnly');
    expect(sessionCookie).toContain('SameSite=Lax');
    expect(
      setCookies.some((cookie) =>
        cookie.startsWith(`${STATE_COOKIE}=;`) && cookie.includes('Max-Age=0'),
      ),
    ).toBe(true);
    const sessionPair = cookiePair(
      callback.headers['set-cookie'],
      SESSION_COOKIE,
    );
    expect(sessionPair).toBeDefined();
    const cookieHeader = sessionPair ?? '';

    const exchanged = new URLSearchParams(
      tokenBodies[0] ?? '',
    );
    const verifier = exchanged.get('code_verifier') ?? '';
    expect(
      createHash('sha256').update(verifier, 'ascii').digest('base64url'),
    ).toBe(start.challenge);
    expect(exchanged.get('client_secret')).toBe('secret-client-value');

    const me = await request(server)
      .get('/auth/me')
      .set('Cookie', cookieHeader)
      .expect(200);
    expect(me.body).toEqual({
      authEnabled: true,
      principal: { tenantId: 'acme', userId: 'alice-sub', role: 'agent' },
    });

    const tickets = await request(server)
      .get('/tickets')
      .set('Cookie', cookieHeader)
      .expect(200);
    expect(tickets.body.principal).toEqual({
      tenantId: 'acme',
      userId: 'alice-sub',
      role: 'agent',
    });
    await request(server)
      .post('/tickets')
      .set('Cookie', cookieHeader)
      .send({ message: 'hello' })
      .expect(201);

    await request(server)
      .get('/auth/oidc/callback')
      .query({ code: 'auth-code-1', state: start.state })
      .set('Cookie', start.cookie)
      .expect(400);

    const logout = await request(server)
      .post('/auth/logout')
      .set('Cookie', cookieHeader)
      .expect(204);
    const cleared = setCookieHeader(logout.headers['set-cookie']).find(
      (cookie) =>
        cookie.startsWith(`${SESSION_COOKIE}=;`) && cookie.includes('Max-Age=0'),
    );
    expect(cleared).toBeDefined();
    await request(server)
      .get('/auth/me')
      .set('Cookie', cookieHeader)
      .expect(401);
  });

  it('rejects callback errors and invalid tokens without creating sessions', async () => {
    const { app, setTokenBody } = await createApp({
      config: enabledConfig(),
    });
    const server = app.getHttpServer();

    const missing = await request(server)
      .get('/auth/oidc/callback')
      .query({ state: 'state' })
      .expect(400);
    expect(
      cookiePair(missing.headers['set-cookie'], SESSION_COOKIE),
    ).toBeUndefined();

    await request(server)
      .get('/auth/oidc/callback')
      .query({ error: 'access_denied' })
      .expect(400);

    const start = await startLogin(app);
    await request(server)
      .get('/auth/oidc/callback')
      .query({ code: 'code', state: start.state })
      .set('Cookie', `${STATE_COOKIE}=wrong`)
      .expect(400);

    const second = await startLogin(app);
    setTokenBody({
      id_token: signJwt(claims(second.nonce, { role: 'viewer' })),
    });
    const first = await request(server)
      .get('/auth/oidc/callback')
      .query({ code: 'code', state: second.state })
      .set('Cookie', second.cookie)
      .expect(302);
    expect(cookiePair(first.headers['set-cookie'], SESSION_COOKIE)).toBeDefined();

    const third = await startLogin(app);
    setTokenBody({
      id_token: signJwt(claims(third.nonce, { nonce: 'tampered' })),
    });
    const failed = await request(server)
      .get('/auth/oidc/callback')
      .query({ code: 'code', state: third.state })
      .set('Cookie', third.cookie)
      .expect(401);
    expect(
      cookiePair(failed.headers['set-cookie'], SESSION_COOKIE),
    ).toBeUndefined();
    expect(failed.text).not.toContain('code');
    expect(failed.text).not.toContain('id_token');
  });

  it('maps unknown role tenant defaults to viewer and default tenant', async () => {
    const { app, setTokenBody } = await createApp({
      config: enabledConfig(),
    });
    const server = app.getHttpServer();
    const start = await startLogin(app);
    setTokenBody({
      id_token: signJwt(
        claims(start.nonce, {
          role: 'superadmin',
          tenant_id: '../escape',
        }),
      ),
    });
    const callback = await request(server)
      .get('/auth/oidc/callback')
      .query({ code: 'code', state: start.state })
      .set('Cookie', start.cookie)
      .expect(302);
    const cookie = cookiePair(
      callback.headers['set-cookie'],
      SESSION_COOKIE,
    );
    expect(cookie).toBeDefined();

    const me = await request(server)
      .get('/auth/me')
      .set('Cookie', cookie ?? '')
      .expect(200);
    expect(me.body.principal).toEqual({
      tenantId: 'default',
      userId: 'alice-sub',
      role: 'viewer',
    });
    await request(server)
      .post('/tickets')
      .set('Cookie', cookie ?? '')
      .send({ message: 'blocked' })
      .expect(403);
    await request(server)
      .get('/tickets')
      .set('Cookie', cookie ?? '')
      .expect(200);
  });

  it('remains disabled by default and supports static tokens alongside OIDC', async () => {
    const disabledApp = await createApp({ config: createOidcConfig({}) });
    const disabledServer = disabledApp.app.getHttpServer();
    await request(disabledServer)
      .get('/auth/oidc/status')
      .expect(200, { enabled: false });
    await request(disabledServer).get('/auth/oidc/login').expect(404);
    await request(disabledServer)
      .get('/auth/oidc/callback')
      .query({ code: 'code', state: 'state' })
      .expect(404);
    const localMe = await request(disabledServer)
      .get('/auth/me')
      .expect(200);
    expect(localMe.body).toEqual({
      authEnabled: false,
      principal: { tenantId: 'default', userId: 'local', role: 'admin' },
    });

    const staticTokens = JSON.stringify([
      {
        token: 'static-token',
        tenantId: 'beta',
        userId: 'bob',
        role: 'agent',
      },
    ]);
    const mixed = await createApp({
      config: enabledConfig(),
      staticTokens,
    });
    const mixedServer = mixed.app.getHttpServer();
    const staticResponse = await request(mixedServer)
      .get('/auth/me')
      .set('Authorization', 'Bearer static-token')
      .expect(200);
    expect(staticResponse.body).toEqual({
      authEnabled: true,
      principal: { tenantId: 'beta', userId: 'bob', role: 'agent' },
    });

    const sessionToken = mixed.sessions.create(
      { tenantId: 'acme', userId: 'carol', role: 'agent' },
      NOW_MS,
    );
    const cookie = `${SESSION_COOKIE}=${sessionToken}`;
    const cookieResponse = await request(mixedServer)
      .get('/tickets')
      .set('Cookie', cookie)
      .expect(200);
    expect(cookieResponse.body.principal).toEqual({
      tenantId: 'acme',
      userId: 'carol',
      role: 'agent',
    });
    await request(mixedServer)
      .get('/tickets')
      .set('Authorization', 'Bearer bad-token')
      .set('Cookie', cookie)
      .expect(200);
    await request(mixedServer).get('/tickets').expect(401);
  });

  it('rate limits authenticated OIDC sessions by principal', async () => {
    const { app, sessions } = await createApp({
      config: enabledConfig(),
      rateLimitMax: 1,
    });
    const tokenA = sessions.create(
      { tenantId: 'acme', userId: 'alice', role: 'agent' },
      NOW_MS,
    );
    const tokenB = sessions.create(
      { tenantId: 'beta', userId: 'bob', role: 'agent' },
      NOW_MS,
    );
    const server = app.getHttpServer();
    await request(server)
      .get('/tickets')
      .set('Cookie', `${SESSION_COOKIE}=${tokenA}`)
      .expect(200);
    await request(server)
      .get('/tickets')
      .set('Cookie', `${SESSION_COOKIE}=${tokenA}`)
      .expect(429);
    await request(server)
      .get('/tickets')
      .set('Cookie', `${SESSION_COOKIE}=${tokenB}`)
      .expect(200);
  });
});
