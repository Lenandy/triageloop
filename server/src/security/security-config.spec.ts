import { resolve } from 'node:path';
import {
  DEFAULT_CORS_ORIGINS,
  DEFAULT_RATE_LIMIT_MAX,
  DEFAULT_RATE_LIMIT_WINDOW_MS,
  SecurityConfigError,
  createSecurityConfig,
} from './security-config';

describe('createSecurityConfig', () => {
  it('uses safe local defaults when optional env vars are absent', () => {
    const config = createSecurityConfig({});
    expect(config.rateLimitMax).toBe(DEFAULT_RATE_LIMIT_MAX);
    expect(config.rateLimitWindowMs).toBe(DEFAULT_RATE_LIMIT_WINDOW_MS);
    expect(config.corsOrigins).toEqual([...DEFAULT_CORS_ORIGINS]);
    expect(config.auditLogPath).toBe(resolve('audit/audit.jsonl'));
  });

  it('parses overrides, deduplicates origins and resolves the audit path', () => {
    const config = createSecurityConfig(
      {
        TRIAGELOOP_RATE_LIMIT_MAX: '7',
        TRIAGELOOP_RATE_LIMIT_WINDOW_MS: '1000',
        TRIAGELOOP_CORS_ORIGINS:
          ' https://app.example.com , https://app.example.com ,http://localhost:8080 ',
        TRIAGELOOP_AUDIT_LOG_PATH: 'custom/audit.jsonl',
      },
      { defaultAuditLogPath: 'ignored.jsonl' },
    );
    expect(config.rateLimitMax).toBe(7);
    expect(config.rateLimitWindowMs).toBe(1000);
    expect(config.corsOrigins).toEqual([
      'https://app.example.com',
      'http://localhost:8080',
    ]);
    expect(config.auditLogPath).toBe(resolve('custom/audit.jsonl'));
  });

  it('fails fast on invalid rate limit values without echoing secrets', () => {
    const invalid = [
      { TRIAGELOOP_RATE_LIMIT_MAX: 'abc' },
      { TRIAGELOOP_RATE_LIMIT_MAX: '0' },
      { TRIAGELOOP_RATE_LIMIT_MAX: '-1' },
      { TRIAGELOOP_RATE_LIMIT_MAX: '1.5' },
      { TRIAGELOOP_RATE_LIMIT_WINDOW_MS: '999' },
      { TRIAGELOOP_RATE_LIMIT_WINDOW_MS: '0' },
    ];
    for (const env of invalid) {
      try {
        createSecurityConfig(env);
        throw new Error('expected SecurityConfigError');
      } catch (error) {
        expect(error).toBeInstanceOf(SecurityConfigError);
        const message = (error as Error).message;
        expect(message).toContain(
          env.TRIAGELOOP_RATE_LIMIT_MAX !== undefined
            ? 'TRIAGELOOP_RATE_LIMIT_MAX'
            : 'TRIAGELOOP_RATE_LIMIT_WINDOW_MS',
        );
      }
    }
  });

  it('rejects wildcard and malformed CORS origins', () => {
    for (const value of [
      '*',
      'https://app.example.com,*',
      'ftp://app.example.com',
      'https://app.example.com/path',
      'not-a-url',
    ]) {
      try {
        createSecurityConfig({ TRIAGELOOP_CORS_ORIGINS: value });
        throw new Error('expected SecurityConfigError');
      } catch (error) {
        expect(error).toBeInstanceOf(SecurityConfigError);
        expect((error as Error).message).toContain(
          'TRIAGELOOP_CORS_ORIGINS',
        );
      }
    }
  });
});
