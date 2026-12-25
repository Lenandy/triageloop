import { Module } from '@nestjs/common';
import {
  AUTH_CONFIG,
  type AuthConfig,
} from '../auth';
import {
  TICKET_RUNTIME_SERVICE,
  type TicketRuntimeOperations,
} from '../runtime';
import {
  TENANT_ADMIN_CONFIG,
  TENANT_MANAGEMENT_SERVICE,
  TenantManagementService,
  createTenantAdminConfig,
  type TenantAdminConfig,
} from '../tenants';
import { AuthModule } from './auth.module';
import { RuntimeModule } from './runtime.module';
import {
  RUNTIME_SETTINGS,
  type RuntimeSettings,
} from './runtime-settings';

@Module({
  imports: [RuntimeModule, AuthModule],
  providers: [
    {
      provide: TENANT_ADMIN_CONFIG,
      inject: [RUNTIME_SETTINGS],
      useFactory: (settings: RuntimeSettings) =>
        createTenantAdminConfig(settings.env),
    },
    {
      provide: TENANT_MANAGEMENT_SERVICE,
      inject: [
        TICKET_RUNTIME_SERVICE,
        TENANT_ADMIN_CONFIG,
        AUTH_CONFIG,
        RUNTIME_SETTINGS,
      ],
      useFactory: (
        runtime: TicketRuntimeOperations,
        adminConfig: TenantAdminConfig,
        authConfig: AuthConfig,
        settings: RuntimeSettings,
      ) =>
        new TenantManagementService({
          runtime,
          adminConfig,
          authConfig,
          runtimeDir: settings.runtimeDir,
          seedDir: settings.seedDir,
          storageKind: settings.storageKind,
        }),
    },
  ],
  exports: [TENANT_ADMIN_CONFIG, TENANT_MANAGEMENT_SERVICE],
})
export class TenantModule {}
