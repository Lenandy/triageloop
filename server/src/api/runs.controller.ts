import {
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Post,
} from '@nestjs/common';
import {
  TICKET_RUNTIME_SERVICE,
  type TicketRuntimeService,
} from '../runtime';
import { executeRuntimeCall } from './api-errors';

@Controller('runs')
export class RunsController {
  constructor(
    @Inject(TICKET_RUNTIME_SERVICE)
    private readonly runtime: TicketRuntimeService,
  ) {}

  @Get(':runId')
  getRun(@Param('runId') runId: string) {
    return executeRuntimeCall(() => this.runtime.getRun(runId));
  }

  @Post(':runId/resume')
  @HttpCode(HttpStatus.OK)
  resumeRun(@Param('runId') runId: string) {
    return executeRuntimeCall(() => this.runtime.resumeRun(runId));
  }
}
