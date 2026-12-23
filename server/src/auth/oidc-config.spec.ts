import {
  DEFAULT_OIDC_COOKIE_NAME,
  DEFAULT_OIDC_DEFAULT_TENANT,
  DEFAULT_OIDC_POST_LOGIN_REDIRECT,
  DEFAULT_OIDC_REDIRECT_URI,
  DEFAULT_OIDC_ROLE_CLAIM,
  DEFAULT_OIDC_SCOPES,
  DEFAULT_OIDC_SESSION_TTL_MS,
  DEFAULT_OIDC_TENANT_CLAIM,
  OidcConfigError,
  createOidcConfig,
} from './oidc-config';

const SECRET = 'secret-client-value-should-not-leak';

function enabledEnv(overrides: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  return {
    TRIAGELOOP_OIDC_ISSUER: 'https://idp.example.test/',
    TRIAGELOOP_OIDC_CLIENT_ID: 'triageloop-web',
    TRIAGELOOP_OIDC_CLIENT_SECRET: SECRET,
    ...overrides,
  };
}

describe('createOidcConfig', () => {
  it('is disabled by default and keeps static/local defaults intact', () => {
    const config = createOidcConfig({});
    expect(config.enabled).toBe(false);
    expect(config.issuer).toBeUndefined();
    expect(config.clientId).toBeUndefined();
    expect(config.redirectUri).toBe(DEFAULT_OIDC_REDIRECT_URI);
    expect(config.postLoginRedirect).toBe(DEFAULT_OIDC_POST_LOGIN_REDIRECT);
    expect(config.scopes).toBe(DEFAULT_OIDC_SCOPES);
    expect(config.tenantClaim).toBe(DEFAULT_OIDC_TENANT_CLAIM);
    expect(config.roleClaim).toBe(DEFAULT_OIDC_ROLE_CLAIM);
    expect(config.defaultTenant).toBe(DEFAULT_OIDC_DEFAULT_TENANT);
    expect(config.sessionTtlMs).toBe(DEFAULT_OIDC_SESSION_TTL_MS);
    expect(config.cookieName).toBe(DEFAULT_OIDC_COOKIE_NAME);
    expect(config.cookieSecure).toBe(false);
  });

  it('parses enabled configuration, trims issuer trailing slash and defaults', () => {
    const config = createOidcConfig(
      enabledEnv({
        TRIAGELOOP_OIDC_SCOPES: 'openid email profile',
        TRIAGELOOP_OIDC_SESSION_TTL_MS: '120000',
        TRIAGELOOP_OIDC_POST_LOGIN_REDIRECT: '/workbench',
        TRIAGELOOP_OIDC_COOKIE_SECURE: 'true',
      }),
    );
    expect(config).toMatchObject({
      enabled: true,
      issuer: 'https://idp.example.test',
      clientId: 'triageloop-web',
      clientSecret: SECRET,
      scopes: 'openid email profile',
      sessionTtlMs: 120000,
      postLoginRedirect: '/workbench',
      cookieSecure: true,
    });

    const httpsRedirect = createOidcConfig(
      enabledEnv({
        TRIAGELOOP_OIDC_REDIRECT_URI: 'https://app.example.test/auth/callback',
      }),
    );
    expect(httpsRedirect.cookieSecure).toBe(true);
  });

  it('rejects partial or invalid configuration without exposing client secrets', () => {
    const invalid: NodeJS.ProcessEnv[] = [
      { TRIAGELOOP_OIDC_ISSUER: 'https://idp.example.test' },
      { TRIAGELOOP_OIDC_CLIENT_ID: 'triageloop-web' },
      enabledEnv({ TRIAGELOOP_OIDC_ISSUER: 'not-a-url' }),
      enabledEnv({ TRIAGELOOP_OIDC_REDIRECT_URI: 'ftp://app.example.test' }),
      enabledEnv({ TRIAGELOOP_OIDC_POST_LOGIN_REDIRECT: '//evil.test' }),
      enabledEnv({ TRIAGELOOP_OIDC_SCOPES: 'profile email' }),
      enabledEnv({ TRIAGELOOP_OIDC_SESSION_TTL_MS: '999' }),
      enabledEnv({ TRIAGELOOP_OIDC_SESSION_TTL_MS: 'abc' }),
      enabledEnv({ TRIAGELOOP_OIDC_COOKIE_NAME: 'bad name;' }),
      enabledEnv({ TRIAGELOOP_OIDC_COOKIE_SECURE: 'maybe' }),
      enabledEnv({ TRIAGELOOP_OIDC_DEFAULT_TENANT: '../escape' }),
      enabledEnv({ TRIAGELOOP_OIDC_TENANT_CLAIM: 'bad claim' }),
    ];
    for (const env of invalid) {
      try {
        createOidcConfig(env);
        throw new Error('expected OidcConfigError');
      } catch (error) {
        expect(error).toBeInstanceOf(OidcConfigError);
        const message = (error as Error).message;
        expect(message).not.toContain(SECRET);
        expect(message).toMatch(/TRIAGELOOP_OIDC_/);
      }
    }
  });
});
