import {
  AuthConfigError,
  createAuthConfig,
} from './auth-config';

const TOKEN = 'secret-token-should-not-leak';

describe('createAuthConfig', () => {
  it('is disabled and uses no tokens when TRIAGELOOP_AUTH_TOKENS is empty', () => {
    for (const env of [{}, { TRIAGELOOP_AUTH_TOKENS: '' }, { TRIAGELOOP_AUTH_TOKENS: '   ' }]) {
      const config = createAuthConfig(env);
      expect(config.enabled).toBe(false);
      expect(config.authenticate(TOKEN)).toBeUndefined();
    }
  });

  it('authenticates configured tokens and returns their principals', () => {
    const config = createAuthConfig({
      TRIAGELOOP_AUTH_TOKENS: JSON.stringify([
        {
          token: 'acme-agent',
          tenantId: 'acme',
          userId: 'alice',
          role: 'agent',
        },
        {
          token: 'acme-viewer',
          tenantId: 'acme',
          userId: 'carol',
          role: 'viewer',
        },
      ]),
    });

    expect(config.enabled).toBe(true);
    expect(config.authenticate('acme-agent')).toEqual({
      tenantId: 'acme',
      userId: 'alice',
      role: 'agent',
    });
    expect(config.authenticate('acme-viewer')).toEqual({
      tenantId: 'acme',
      userId: 'carol',
      role: 'viewer',
    });
    expect(config.authenticate('wrong-token')).toBeUndefined();
    expect(config.authenticate('')).toBeUndefined();
  });

  it('rejects malformed configuration without exposing token values', () => {
    const invalidValues = [
      'not-json',
      JSON.stringify({ token: TOKEN }),
      JSON.stringify([{ token: TOKEN, tenantId: 'acme', userId: 'u' }]),
      JSON.stringify([
        {
          token: TOKEN,
          tenantId: 'acme',
          userId: 'u',
          role: 'superadmin',
        },
      ]),
      JSON.stringify([
        {
          token: TOKEN,
          tenantId: '../escape',
          userId: 'u',
          role: 'agent',
        },
      ]),
      JSON.stringify([
        { token: TOKEN, tenantId: 'acme', userId: 'u', role: 'agent' },
        { token: TOKEN, tenantId: 'beta', userId: 'u', role: 'agent' },
      ]),
    ];

    for (const value of invalidValues) {
      try {
        createAuthConfig({ TRIAGELOOP_AUTH_TOKENS: value });
        throw new Error('expected AuthConfigError');
      } catch (error) {
        expect(error).toBeInstanceOf(AuthConfigError);
        const message = (error as Error).message;
        expect(message).toContain('TRIAGELOOP_AUTH_TOKENS');
        expect(message).not.toContain(TOKEN);
      }
    }
  });

  it('rejects expired tokens and supports overlapping token rotation', () => {
    const config = createAuthConfig({
      TRIAGELOOP_AUTH_TOKENS: JSON.stringify([
        {
          token: 'old-token',
          tenantId: 'acme',
          userId: 'alice',
          role: 'agent',
          expiresAt: '2026-12-23T10:00:00.000Z',
        },
        {
          token: 'new-token',
          tenantId: 'acme',
          userId: 'alice',
          role: 'agent',
          expiresAt: '2026-12-24T10:00:00.000Z',
        },
        {
          token: 'never-expires',
          tenantId: 'beta',
          userId: 'bob',
          role: 'viewer',
        },
      ]),
    });

    const beforeOldExpiry = Date.parse('2026-12-23T09:59:59.000Z');
    const atOldExpiry = Date.parse('2026-12-23T10:00:00.000Z');
    expect(new Set([config.authenticate('old-token', beforeOldExpiry)])).toEqual(
      new Set([
        {
          tenantId: 'acme',
          userId: 'alice',
          role: 'agent',
        },
      ]),
    );
    expect(config.authenticate('new-token', beforeOldExpiry)).toEqual({
      tenantId: 'acme',
      userId: 'alice',
      role: 'agent',
    });
    expect(config.authenticate('old-token', atOldExpiry)).toBeUndefined();
    expect(config.authenticate('new-token', atOldExpiry)).toEqual({
      tenantId: 'acme',
      userId: 'alice',
      role: 'agent',
    });
    expect(
      config.authenticate('never-expires', Date.parse('2099-01-01T00:00:00.000Z')),
    ).toEqual({
      tenantId: 'beta',
      userId: 'bob',
      role: 'viewer',
    });
  });

  it('rejects invalid expiresAt values without exposing token values', () => {
    for (const expiresAt of ['not-a-date', '2026-13-01T00:00:00Z', '']) {
      try {
        createAuthConfig({
          TRIAGELOOP_AUTH_TOKENS: JSON.stringify([
            {
              token: TOKEN,
              tenantId: 'acme',
              userId: 'u',
              role: 'agent',
              expiresAt,
            },
          ]),
        });
        throw new Error('expected AuthConfigError');
      } catch (error) {
        expect(error).toBeInstanceOf(AuthConfigError);
        const message = (error as Error).message;
        expect(message).toContain('TRIAGELOOP_AUTH_TOKENS');
        expect(message).toContain('expiresAt');
        expect(message).not.toContain(TOKEN);
      }
    }
  });
});
