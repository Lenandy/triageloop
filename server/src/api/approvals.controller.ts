import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import { RateLimitGuard } from '../security';
import { AuthGuard } from './auth.guard';
import {
  DecideApprovalBodySchema,
  parseBodyWithSchema,
} from './dto';
import { TenantRuntimeResolver } from './tenant-runtime.resolver';

@Controller('approvals')
@UseGuards(RateLimitGuard, AuthGuard)
export class ApprovalsController {
  constructor(private readonly tenantRuntime: TenantRuntimeResolver) {}

  @Get()
  async listApprovals(@Req() req: Request) {
    const runtime = await this.tenantRuntime.forRequest(req);
    const approvals = await runtime.listApprovals();
    return [...approvals].sort((left, right) => {
      const byRequested = right.requestedAt.localeCompare(
        left.requestedAt,
      );
      return byRequested !== 0
        ? byRequested
        : right.id.localeCompare(left.id);
    });
  }

  @Get(':id')
  async getApproval(@Param('id') id: string, @Req() req: Request) {
    const runtime = await this.tenantRuntime.forRequest(req);
    return runtime.getApproval(id);
  }

  @Post(':id/decide')
  @HttpCode(HttpStatus.OK)
  async decideApproval(
    @Param('id') id: string,
    @Body() body: unknown,
    @Req() req: Request,
  ) {
    const input = parseBodyWithSchema(DecideApprovalBodySchema, body);
    const runtime = await this.tenantRuntime.forRequest(req);
    return runtime.decideApproval(id, input);
  }
}
