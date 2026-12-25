import { Module } from '@nestjs/common';
import { createTenantAwareTicketRuntimeService } from '../composition/app-runtime';
import { TICKET_RUNTIME_SERVICE } from '../runtime';
import {
  RUNTIME_SETTINGS,
  createRuntimeSettings,
  type RuntimeSettings,
} from './runtime-settings';

@Module({
  providers: [
    {
      provide: RUNTIME_SETTINGS,
      useFactory: () => createRuntimeSettings(process.env),
    },
    {
      provide: TICKET_RUNTIME_SERVICE,
      inject: [RUNTIME_SETTINGS],
      useFactory: (settings: RuntimeSettings) =>
        createTenantAwareTicketRuntimeService({
          env: settings.env,
          runtimeDir: settings.runtimeDir,
          seedDir: settings.seedDir,
          docsDir: settings.docsDir,
          runtimeStore: settings.storageKind,
          allowUnconfiguredLlm: true,
        }),
    },
  ],
  exports: [RUNTIME_SETTINGS, TICKET_RUNTIME_SERVICE],
})
export class RuntimeModule {}
