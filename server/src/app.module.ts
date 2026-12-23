import { Module } from '@nestjs/common';
import { join } from 'node:path';
import {
  ApprovalsController,
  AuthController,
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
  createAuthConfig,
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
