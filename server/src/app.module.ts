import { Module } from '@nestjs/common';
import {
  ApprovalsController,
  RunsController,
  TicketsController,
} from './api';
import { AppController } from './app.controller';
import { createDefaultTicketRuntimeService } from './app-runtime';
import { AppService } from './app.service';
import { TICKET_RUNTIME_SERVICE } from './runtime';

@Module({
  imports: [],
  controllers: [
    AppController,
    TicketsController,
    ApprovalsController,
    RunsController,
  ],
  providers: [
    AppService,
    {
      provide: TICKET_RUNTIME_SERVICE,
      useFactory: () =>
        createDefaultTicketRuntimeService({
          allowUnconfiguredLlm: true,
        }),
    },
  ],
})
export class AppModule {}
