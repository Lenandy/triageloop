import {
  Controller,
  Get,
  Inject,
  Optional,
  UseGuards,
} from '@nestjs/common';
import {
  EVALUATION_REPORT_SERVICE,
  type EvaluationReportService,
} from '../insights';
import { RateLimitGuard } from '../security';
import { AuthGuard } from './auth.guard';

@Controller('evaluations')
@UseGuards(RateLimitGuard, AuthGuard)
export class EvaluationsController {
  constructor(
    @Optional()
    @Inject(EVALUATION_REPORT_SERVICE)
    private readonly evaluations?: EvaluationReportService,
  ) {}

  @Get()
  async listReports() {
    if (!this.evaluations) {
      return [];
    }
    return this.evaluations.listReports();
  }
}
