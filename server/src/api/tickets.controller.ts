import {
  Body,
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
import { RateLimitGuard } from '../security';
import { AuthGuard } from './auth.guard';
import { toHttpException } from './api-errors';
import {
  CreateTicketBodySchema,
  parseBodyWithSchema,
} from './dto';
import {
  httpExceptionMessage,
  startSseResponse,
  writeSseEvent,
} from './sse';
import { TenantRuntimeResolver } from './tenant-runtime.resolver';

@Controller('tickets')
@UseGuards(RateLimitGuard, AuthGuard)
export class TicketsController {
  constructor(private readonly tenantRuntime: TenantRuntimeResolver) {}

  @Get()
  async listTickets(@Req() req: Request) {
    const runtime = await this.tenantRuntime.forRequest(req);
    return runtime.listTickets();
  }

  @Get(':id')
  async getTicket(@Param('id') id: string, @Req() req: Request) {
    const runtime = await this.tenantRuntime.forRequest(req);
    return runtime.getTicket(id);
  }

  @Post()
  async createTicket(@Body() body: unknown, @Req() req: Request) {
    const input = parseBodyWithSchema(CreateTicketBodySchema, body);
    const runtime = await this.tenantRuntime.forRequest(req);
    return runtime.createTicket(input);
  }

  @Post(':id/run')
  @HttpCode(HttpStatus.OK)
  async runTicket(@Param('id') id: string, @Req() req: Request) {
    const runtime = await this.tenantRuntime.forRequest(req);
    return runtime.runTicket(id);
  }

  @Get(':id/stream')
  async streamTicket(
    @Param('id') id: string,
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<void> {
    const runtime = await this.tenantRuntime.forRequest(req);
    // Validate before sending SSE headers so unknown tickets return 404.
    await runtime.getTicket(id);

    startSseResponse(res);
    let closed = false;
    let startedRunId: string | undefined;

    const unsubscribe = runtime.subscribeToTicketEvents(
      id,
      (notification) => {
        if (closed || res.writableEnded) {
          return;
        }
        if (startedRunId !== notification.runId) {
          startedRunId = notification.runId;
          writeSseEvent(res, 'run_started', {
            runId: notification.runId,
            ticketId: notification.ticketId,
          });
        }
        writeSseEvent(res, 'trace', {
          runId: notification.runId,
          ticketId: notification.ticketId,
          event: notification.event,
        });
      },
    );

    const onClose = (): void => {
      if (closed) {
        return;
      }
      closed = true;
      unsubscribe();
    };
    req.on('close', onClose);

    try {
      const result = await runtime.runTicket(id);
      if (!closed) {
        writeSseEvent(res, 'result', result);
        res.end();
      }
    } catch (error) {
      if (!closed) {
        const httpError = toHttpException(error);
        writeSseEvent(res, 'run_error', {
          statusCode: httpError.getStatus(),
          message: httpExceptionMessage(httpError),
        });
        res.end();
      }
    } finally {
      req.removeListener('close', onClose);
      unsubscribe();
      closed = true;
    }
  }
}
