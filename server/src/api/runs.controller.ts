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
  UseGuards,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { summarizeRunsNewestFirst } from '../insights';
import {
  TICKET_RUNTIME_SERVICE,
  resolveTenantRuntime,
  type TicketRuntimeOperations,
} from '../runtime';
import { RateLimitGuard } from '../security';
import { executeRuntimeCall } from './api-errors';
import { AuthGuard, getRequestTenantId } from './auth.guard';
import {
  startSseResponse,
  writeSseEvent,
} from './sse';

@Controller('runs')
@UseGuards(RateLimitGuard, AuthGuard)
export class RunsController {
  constructor(
    @Inject(TICKET_RUNTIME_SERVICE)
    private readonly runtime: TicketRuntimeOperations,
  ) {}

  private async runtimeFor(req: Request): Promise<TicketRuntimeOperations> {
    return executeRuntimeCall(() =>
      resolveTenantRuntime(this.runtime, getRequestTenantId(req)),
    );
  }

  @Get()
  async listRuns(@Req() req: Request) {
    const runtime = await this.runtimeFor(req);
    return executeRuntimeCall(async () =>
      summarizeRunsNewestFirst(await runtime.listRuns()),
    );
  }

  @Get(':runId')
  async getRun(@Param('runId') runId: string, @Req() req: Request) {
    const runtime = await this.runtimeFor(req);
    return executeRuntimeCall(() => runtime.getRun(runId));
  }

  @Post(':runId/resume')
  @HttpCode(HttpStatus.OK)
  async resumeRun(@Param('runId') runId: string, @Req() req: Request) {
    const runtime = await this.runtimeFor(req);
    return executeRuntimeCall(() => runtime.resumeRun(runId));
  }

  @Get(':runId/stream')
  async streamRun(
    @Param('runId') runId: string,
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<void> {
    const runtime = await this.runtimeFor(req);
    // Validate before sending SSE headers so unknown runs return 404.
    const trace = await executeRuntimeCall(() => runtime.getRun(runId));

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
