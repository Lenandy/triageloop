import { Module } from '@nestjs/common';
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
import { TICKET_RUNTIME_SERVICE } from './runtime';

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
      provide: TICKET_RUNTIME_SERVICE,
      useFactory: () =>
        createTenantAwareTicketRuntimeService({
          allowUnconfiguredLlm: true,
        }),
    },
  ],
})
export class AppModule {}
