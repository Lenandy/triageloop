import {
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { summarizeRunsNewestFirst } from '../insights';
import { RateLimitGuard } from '../security';
import { AuthGuard } from './auth.guard';
import {
  startSseResponse,
  writeSseEvent,
} from './sse';
import { TenantRuntimeResolver } from './tenant-runtime.resolver';

@Controller('runs')
@UseGuards(RateLimitGuard, AuthGuard)
export class RunsController {
  constructor(private readonly tenantRuntime: TenantRuntimeResolver) {}

  @Get()
  async listRuns(@Req() req: Request) {
    const runtime = await this.tenantRuntime.forRequest(req);
    return summarizeRunsNewestFirst(await runtime.listRuns());
  }

  @Get(':runId')
  async getRun(@Param('runId') runId: string, @Req() req: Request) {
    const runtime = await this.tenantRuntime.forRequest(req);
    return runtime.getRun(runId);
  }

  @Post(':runId/resume')
  @HttpCode(HttpStatus.OK)
  async resumeRun(@Param('runId') runId: string, @Req() req: Request) {
    const runtime = await this.tenantRuntime.forRequest(req);
    return runtime.resumeRun(runId);
  }

  @Get(':runId/stream')
  async streamRun(
    @Param('runId') runId: string,
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<void> {
    const runtime = await this.tenantRuntime.forRequest(req);
    // Validate before sending SSE headers so unknown runs return 404.
    const trace = await runtime.getRun(runId);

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
