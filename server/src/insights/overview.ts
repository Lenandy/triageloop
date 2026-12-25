import type {
  ApprovalRequest,
  RunTrace,
  Ticket,
  TicketStatus,
} from '../contracts';
import type {
  EvaluationReport,
  EvaluationReportId,
  EvaluationUsage,
} from './evaluation-report-service';
import {
  summarizeRunsNewestFirst,
  type RunOutcomeSummary,
  type RunSummary,
} from './run-summary';

export interface EvaluationHeadline {
  reportId: EvaluationReportId;
  title: string;
  generatedAt: string | null;
  llm: {
    mode: string;
    model: string;
    promptVersion: string | null;
  };
  strategyName: string;
  metrics: Record<string, number | null>;
  usage: EvaluationUsage | null;
}

export interface OverviewTicketStats {
  total: number;
  byStatus: Record<TicketStatus, number>;
  open: number;
  awaitingApproval: number;
  closed: number;
  escalated: number;
}

export interface OverviewApprovalStats {
  total: number;
  pending: number;
  approved: number;
  rejected: number;
}

export type OverviewUsageSource =
  | 'none'
  | 'fake'
  | 'provider'
  | 'unavailable'
  | 'mixed';

export interface OverviewRunStats {
  total: number;
  byOutcome: Record<RunOutcomeSummary, number>;
  resolvedRate: number | null;
  totalInputTokens: number;
  totalOutputTokens: number;
  totalCostUsd: number | null;
  averageLatencyMs: number | null;
  usageSource: OverviewUsageSource;
}

export interface OverviewResponse {
  generatedAt: string;
  tickets: OverviewTicketStats;
  approvals: OverviewApprovalStats;
  runs: OverviewRunStats;
  recentRuns: RunSummary[];
  pendingApprovals: ApprovalRequest[];
  recentTickets: Ticket[];
  evaluation: EvaluationHeadline | null;
}

const USAGE_SOURCES: ReadonlySet<string> = new Set([
  'fake',
  'provider',
  'unavailable',
]);

const TICKET_STATUSES: ReadonlyArray<TicketStatus> = [
  'new',
  'in_progress',
  'awaiting_approval',
  'closed',
  'escalated',
];

export interface BuildOverviewInput {
  tickets: Ticket[];
  approvals: ApprovalRequest[];
  traces: RunTrace[];
  reports?: EvaluationReport[];
  now?: Date;
}

function buildTicketStats(tickets: Ticket[]): OverviewTicketStats {
  const byStatus = Object.fromEntries(
    TICKET_STATUSES.map((status) => [status, 0]),
  ) as Record<TicketStatus, number>;
  for (const ticket of tickets) {
    byStatus[ticket.status] += 1;
  }
  return {
    total: tickets.length,
    byStatus,
    open:
      byStatus.new + byStatus.in_progress + byStatus.awaiting_approval,
    awaitingApproval: byStatus.awaiting_approval,
    closed: byStatus.closed,
    escalated: byStatus.escalated,
  };
}

function buildApprovalStats(
  approvals: ApprovalRequest[],
): OverviewApprovalStats {
  let pending = 0;
  let approved = 0;
  let rejected = 0;
  for (const approval of approvals) {
    if (approval.status === 'pending') {
      pending += 1;
    } else if (approval.status === 'approved') {
      approved += 1;
    } else {
      rejected += 1;
    }
  }
  return { total: approvals.length, pending, approved, rejected };
}

function buildRunStats(traces: RunTrace[]): OverviewRunStats {
  const byOutcome: Record<RunOutcomeSummary, number> = {
    resolved: 0,
    escalate: 0,
    awaiting_approval: 0,
    in_progress: 0,
  };
  const summaries = summarizeRunsNewestFirst(traces);
  for (const summary of summaries) {
    byOutcome[summary.outcome] += 1;
  }

  let totalInputTokens = 0;
  let totalOutputTokens = 0;
  let totalCostUsd = 0;
  let costCount = 0;
  let latencySum = 0;
  let latencyCount = 0;
  const sources = new Set<string>();
  for (const trace of traces) {
    totalInputTokens += trace.usage.inputTokens ?? 0;
    totalOutputTokens += trace.usage.outputTokens ?? 0;
    if (trace.usage.costUsd !== null) {
      totalCostUsd += trace.usage.costUsd;
      costCount += 1;
    }
    if (trace.latencyMs !== null) {
      latencySum += trace.latencyMs;
      latencyCount += 1;
    }
    sources.add(trace.usage.source);
  }

  const ended = byOutcome.resolved + byOutcome.escalate;
  let usageSource: OverviewUsageSource = 'none';
  if (sources.size === 1) {
    const [only] = [...sources];
    usageSource = USAGE_SOURCES.has(only)
      ? (only as OverviewUsageSource)
      : 'mixed';
  } else if (sources.size > 1) {
    usageSource = 'mixed';
  }

  return {
    total: traces.length,
    byOutcome,
    resolvedRate: ended > 0 ? byOutcome.resolved / ended : null,
    totalInputTokens,
    totalOutputTokens,
    totalCostUsd: costCount > 0 ? totalCostUsd : null,
    averageLatencyMs: latencyCount > 0 ? latencySum / latencyCount : null,
    usageSource,
  };
}

function newestPendingApprovals(
  approvals: ApprovalRequest[],
): ApprovalRequest[] {
  return approvals
    .filter((approval) => approval.status === 'pending')
    .sort((left, right) => {
      const byRequested = right.requestedAt.localeCompare(
        left.requestedAt,
      );
      return byRequested !== 0
        ? byRequested
        : right.id.localeCompare(left.id);
    })
    .slice(0, 5);
}

function recentTickets(tickets: Ticket[]): Ticket[] {
  return [...tickets]
    .sort((left, right) => {
      const byUpdated = right.updatedAt.localeCompare(left.updatedAt);
      return byUpdated !== 0 ? byUpdated : right.id.localeCompare(left.id);
    })
    .slice(0, 5);
}

export function buildEvaluationHeadline(
  reports: EvaluationReport[],
): EvaluationHeadline | null {
  const preferred =
    reports.find(
      (report) => report.id === 'agent-real' && report.strategies.length > 0,
    ) ??
    reports.find(
      (report) => report.id === 'agent-fake' && report.strategies.length > 0,
    );
  if (!preferred) {
    return null;
  }
  const strategy = preferred.strategies[0];
  if (!strategy) {
    return null;
  }
  return {
    reportId: preferred.id,
    title: preferred.title,
    generatedAt: preferred.generatedAt,
    llm: {
      mode: preferred.llm?.mode ?? 'unknown',
      model: preferred.llm?.model ?? 'unknown',
      promptVersion: preferred.llm?.promptVersion ?? null,
    },
    strategyName: strategy.name,
    metrics: { ...strategy.metrics },
    usage: strategy.usage,
  };
}

export function buildOverview(input: BuildOverviewInput): OverviewResponse {
  const summaries = summarizeRunsNewestFirst(input.traces);
  return {
    generatedAt: (input.now ?? new Date()).toISOString(),
    tickets: buildTicketStats(input.tickets),
    approvals: buildApprovalStats(input.approvals),
    runs: buildRunStats(input.traces),
    recentRuns: summaries.slice(0, 5),
    pendingApprovals: newestPendingApprovals(input.approvals),
    recentTickets: recentTickets(input.tickets),
    evaluation: buildEvaluationHeadline(input.reports ?? []),
  };
}
