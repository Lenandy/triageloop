import {
  Controller,
  Get,
  Inject,
  Optional,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import {
  EVALUATION_REPORT_SERVICE,
  buildOverview,
  type EvaluationReport,
  type EvaluationReportService,
} from '../insights';
import {
  TICKET_RUNTIME_SERVICE,
  resolveTenantRuntime,
  type TicketRuntimeOperations,
} from '../runtime';
import { RateLimitGuard } from '../security';
import { executeRuntimeCall } from './api-errors';
import { AuthGuard, getRequestTenantId } from './auth.guard';

@Controller('overview')
@UseGuards(RateLimitGuard, AuthGuard)
export class OverviewController {
  constructor(
    @Inject(TICKET_RUNTIME_SERVICE)
    private readonly runtime: TicketRuntimeOperations,
    @Optional()
    @Inject(EVALUATION_REPORT_SERVICE)
    private readonly evaluations?: EvaluationReportService,
  ) {}

  @Get()
  async getOverview(@Req() req: Request) {
    const runtime = await executeRuntimeCall(() =>
      resolveTenantRuntime(this.runtime, getRequestTenantId(req)),
    );
    const [tickets, approvals, traces] = await executeRuntimeCall(() =>
      Promise.all([
        runtime.listTickets(),
        runtime.listApprovals(),
        runtime.listRuns(),
      ]),
    );
    let reports: EvaluationReport[] = [];
    if (this.evaluations) {
      reports = await this.evaluations.listReports();
    }
    return buildOverview({ tickets, approvals, traces, reports });
  }
}
