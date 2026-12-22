import {
  Body,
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
import {
  CreateTicketBodySchema,
  parseBodyWithSchema,
} from './dto';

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
}
