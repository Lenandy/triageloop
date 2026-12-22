import {
  Body,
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
import {
  executeRuntimeCall,
  toHttpException,
} from './api-errors';
import {
  CreateTicketBodySchema,
  parseBodyWithSchema,
} from './dto';
import {
  httpExceptionMessage,
  startSseResponse,
  writeSseEvent,
} from './sse';

@Controller('tickets')
export class TicketsController {
  constructor(
    @Inject(TICKET_RUNTIME_SERVICE)
    private readonly runtime: TicketRuntimeService,
  ) {}

  @Get()
  listTickets() {
    return executeRuntimeCall(() => this.runtime.listTickets());
  }

  @Get(':id')
  getTicket(@Param('id') id: string) {
    return executeRuntimeCall(() => this.runtime.getTicket(id));
  }

  @Post()
  createTicket(@Body() body: unknown) {
    const input = parseBodyWithSchema(CreateTicketBodySchema, body);
    return executeRuntimeCall(() => this.runtime.createTicket(input));
  }

  @Post(':id/run')
  @HttpCode(HttpStatus.OK)
  runTicket(@Param('id') id: string) {
    return executeRuntimeCall(() => this.runtime.runTicket(id));
  }

  @Get(':id/stream')
  async streamTicket(
    @Param('id') id: string,
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<void> {
    // Validate before sending SSE headers so unknown tickets return 404.
    await executeRuntimeCall(() => this.runtime.getTicket(id));

    startSseResponse(res);
    let closed = false;
    let startedRunId: string | undefined;

    const unsubscribe = this.runtime.subscribeToTicketEvents(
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
      const result = await this.runtime.runTicket(id);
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
