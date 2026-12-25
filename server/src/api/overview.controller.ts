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
import { RateLimitGuard } from '../security';
import { AuthGuard } from './auth.guard';
import { TenantRuntimeResolver } from './tenant-runtime.resolver';

@Controller('overview')
@UseGuards(RateLimitGuard, AuthGuard)
export class OverviewController {
  constructor(
    private readonly tenantRuntime: TenantRuntimeResolver,
    @Optional()
    @Inject(EVALUATION_REPORT_SERVICE)
    private readonly evaluations?: EvaluationReportService,
  ) {}

  @Get()
  async getOverview(@Req() req: Request) {
    const runtime = await this.tenantRuntime.forRequest(req);
    const [tickets, approvals, traces] = await Promise.all([
      runtime.listTickets(),
      runtime.listApprovals(),
      runtime.listRuns(),
    ]);
    let reports: EvaluationReport[] = [];
    if (this.evaluations) {
      reports = await this.evaluations.listReports();
    }
    return buildOverview({ tickets, approvals, traces, reports });
  }
}
