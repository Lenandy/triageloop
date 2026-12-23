import { Module } from '@nestjs/common';
import { join } from 'node:path';
import {
  ApprovalsController,
  AuthController,
  OidcController,
  RunsController,
  TicketsController,
} from './api';
import { AppController } from './app.controller';
import {
  createTenantAwareTicketRuntimeService,
} from './app-runtime';
import { AppService } from './app.service';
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
  type OidcConfig,
} from './auth';
import { getDefaultRuntimeDir } from './infra';
import { TICKET_RUNTIME_SERVICE } from './runtime';
import {
  AUDIT_LOG,
  AuditLog,
  RateLimitGuard,
  SECURITY_CONFIG,
  createSecurityConfig,
  type SecurityConfig,
} from './security';

@Module({
  imports: [],
  controllers: [
    AppController,
    AuthController,
    OidcController,
    TicketsController,
    ApprovalsController,
    RunsController,
  ],
  providers: [
    AppService,
    {
      provide: AUTH_CONFIG,
      useFactory: () => createAuthConfig(process.env),
    },
    {
      provide: OIDC_CONFIG,
      useFactory: () => createOidcConfig(process.env),
    },
    {
      provide: OIDC_SESSION_STORE,
      inject: [OIDC_CONFIG],
      useFactory: (config: OidcConfig) =>
        new OidcSessionStore(config.sessionTtlMs),
    },
    {
      provide: OIDC_SERVICE,
      inject: [OIDC_CONFIG, OIDC_SESSION_STORE],
      useFactory: (config: OidcConfig, sessions: OidcSessionStore) =>
        new OidcService({
          config,
          client: new OidcClient({ config }),
          sessions,
          pending: new OidcPendingStore(config.pendingTtlMs),
        }),
    },
    {
      provide: SECURITY_CONFIG,
      useFactory: () =>
        createSecurityConfig(process.env, {
          defaultAuditLogPath: join(
            getDefaultRuntimeDir(),
            'audit',
            'audit.jsonl',
          ),
        }),
    },
    {
      provide: AUDIT_LOG,
      inject: [SECURITY_CONFIG],
      useFactory: (config: SecurityConfig) =>
        new AuditLog(config.auditLogPath),
    },
    RateLimitGuard,
    {
      provide: TICKET_RUNTIME_SERVICE,
      useFactory: () =>
        createTenantAwareTicketRuntimeService({
          allowUnconfiguredLlm: true,
        }),
    },
  ],
})
export class AppModule {}
