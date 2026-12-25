import { Module } from '@nestjs/common';
import { join } from 'node:path';
import {
  AUDIT_LOG,
  AuditLog,
  RateLimitGuard,
  SECURITY_CONFIG,
  createSecurityConfig,
  type SecurityConfig,
} from '../security';
import { RuntimeModule } from './runtime.module';
import {
  RUNTIME_SETTINGS,
  type RuntimeSettings,
} from './runtime-settings';

@Module({
  imports: [RuntimeModule],
  providers: [
    {
      provide: SECURITY_CONFIG,
      inject: [RUNTIME_SETTINGS],
      useFactory: (settings: RuntimeSettings) =>
        createSecurityConfig(settings.env, {
          defaultAuditLogPath: join(
            settings.runtimeDir,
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
  ],
  exports: [SECURITY_CONFIG, AUDIT_LOG, RateLimitGuard],
})
export class SecurityModule {}
