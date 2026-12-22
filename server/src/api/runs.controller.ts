import {
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import {
  TICKET_RUNTIME_SERVICE,
  type TicketRuntimeService,
} from '../runtime';
import { executeRuntimeCall } from './api-errors';
import {
  startSseResponse,
  writeSseEvent,
} from './sse';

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

  @Get(':runId/stream')
  async streamRun(
    @Param('runId') runId: string,
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<void> {
    // Validate before sending SSE headers so unknown runs return 404.
    const trace = await executeRuntimeCall(() =>
      this.runtime.getRun(runId),
    );

    startSseResponse(res);
    let closed = false;
    const onClose = (): void => {
      closed = true;
    };
    req.on('close', onClose);

    try {
      for (const event of trace.events) {
        if (closed || res.writableEnded) {
          return;
        }
        writeSseEvent(res, 'trace', {
          runId: trace.runId,
          ticketId: trace.ticketId,
          event,
        });
      }
      if (!closed && !res.writableEnded) {
        writeSseEvent(res, 'done', {
          runId: trace.runId,
          ticketId: trace.ticketId,
        });
        res.end();
      }
    } finally {
      req.removeListener('close', onClose);
    }
  }
}
