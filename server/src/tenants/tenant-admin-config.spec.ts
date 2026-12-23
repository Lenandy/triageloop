import {
  TenantAdminConfigError,
  createTenantAdminConfig,
  isPlatformAdmin,
} from './tenant-admin-config';

const PRINCIPAL = {
  tenantId: 'acme',
  userId: 'alice',
  role: 'admin' as const,
};

describe('tenant admin config', () => {
  it('defaults to no platform admins when env is empty', () => {
    for (const env of [
      {},
      { TRIAGELOOP_PLATFORM_ADMINS: '' },
      { TRIAGELOOP_PLATFORM_ADMINS: '   ' },
    ]) {
      const config = createTenantAdminConfig(env);
      expect([...config.platformAdmins]).toEqual([]);
    }
  });

  it('parses tenantId:userId pairs and allows only listed admins when auth is enabled', () => {
    const config = createTenantAdminConfig({
      TRIAGELOOP_PLATFORM_ADMINS: 'acme:alice, beta:bob, acme:alice',
    });
    expect([...config.platformAdmins].sort()).toEqual([
      'acme:alice',
      'beta:bob',
    ]);
    expect(isPlatformAdmin(PRINCIPAL, config, true)).toBe(true);
    expect(
      isPlatformAdmin(
        { tenantId: 'beta', userId: 'alice', role: 'admin' },
        config,
        true,
      ),
    ).toBe(false);
    expect(
      isPlatformAdmin({ ...PRINCIPAL, role: 'agent' }, config, true),
    ).toBe(false);
    expect(
      isPlatformAdmin({ ...PRINCIPAL, role: 'viewer' }, config, true),
    ).toBe(false);
  });

  it('allows only default local admin in unauthenticated local mode', () => {
    const config = createTenantAdminConfig({});
    expect(
      isPlatformAdmin(
        { tenantId: 'default', userId: 'local', role: 'admin' },
        config,
        false,
      ),
    ).toBe(true);
    expect(isPlatformAdmin(PRINCIPAL, config, false)).toBe(false);
    expect(
      isPlatformAdmin({ ...PRINCIPAL, role: 'viewer' }, config, false),
    ).toBe(false);
  });

  it('rejects malformed platform admin entries without leaking other env values', () => {
    const invalid = [
      'acme',
      'acme:',
      ':alice',
      'acme:alice:extra',
      'acme:alice,',
      'acme:alice,,beta:bob',
      '../escape:alice',
      'acme:bad user',
      'acme:bad:user',
    ];
    for (const value of invalid) {
      try {
        createTenantAdminConfig({
          TRIAGELOOP_PLATFORM_ADMINS: value,
          TRIAGELOOP_AUTH_TOKENS: 'super-secret-token-value',
        });
        throw new Error('expected TenantAdminConfigError');
      } catch (error) {
        expect(error).toBeInstanceOf(TenantAdminConfigError);
        const message = (error as Error).message;
        expect(message).toContain('TRIAGELOOP_PLATFORM_ADMINS');
        expect(message).not.toContain('super-secret-token-value');
      }
    }
  });
});
