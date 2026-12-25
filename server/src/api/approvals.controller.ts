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
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import {
  TICKET_RUNTIME_SERVICE,
  resolveTenantRuntime,
  type TicketRuntimeOperations,
} from '../runtime';
import { RateLimitGuard } from '../security';
import { executeRuntimeCall } from './api-errors';
import { AuthGuard, getRequestTenantId } from './auth.guard';
import {
  DecideApprovalBodySchema,
  parseBodyWithSchema,
} from './dto';

@Controller('approvals')
@UseGuards(RateLimitGuard, AuthGuard)
export class ApprovalsController {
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
  async listApprovals(@Req() req: Request) {
    const runtime = await this.runtimeFor(req);
    return executeRuntimeCall(async () => {
      const approvals = await runtime.listApprovals();
      return [...approvals].sort((left, right) => {
        const byRequested = right.requestedAt.localeCompare(
          left.requestedAt,
        );
        return byRequested !== 0
          ? byRequested
          : right.id.localeCompare(left.id);
      });
    });
  }

  @Get(':id')
  async getApproval(@Param('id') id: string, @Req() req: Request) {
    const runtime = await this.runtimeFor(req);
    return executeRuntimeCall(() => runtime.getApproval(id));
  }

  @Post(':id/decide')
  @HttpCode(HttpStatus.OK)
  async decideApproval(
    @Param('id') id: string,
    @Body() body: unknown,
    @Req() req: Request,
  ) {
    const input = parseBodyWithSchema(DecideApprovalBodySchema, body);
    const runtime = await this.runtimeFor(req);
    return executeRuntimeCall(() =>
      runtime.decideApproval(id, input),
    );
  }
}
