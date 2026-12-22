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
  DecideApprovalBodySchema,
  parseBodyWithSchema,
} from './dto';

@Controller('approvals')
export class ApprovalsController {
  constructor(
    @Inject(TICKET_RUNTIME_SERVICE)
    private readonly runtime: TicketRuntimeService,
  ) {}

  @Get(':id')
  getApproval(@Param('id') id: string) {
    return executeRuntimeCall(() => this.runtime.getApproval(id));
  }

  @Post(':id/decide')
  @HttpCode(HttpStatus.OK)
  decideApproval(
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    const input = parseBodyWithSchema(DecideApprovalBodySchema, body);
    return executeRuntimeCall(() =>
      this.runtime.decideApproval(id, input),
    );
  }
}
