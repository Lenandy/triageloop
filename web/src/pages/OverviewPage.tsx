import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { fetchOverview, toErrorMessage } from '../lib/api';
import {
  agentStateZh,
  approvalStatusLabel,
  channelLabel,
  formatCost,
  formatDateTime,
  formatLatency,
  formatNumber,
  formatPercent,
  outcomeLabel,
  riskLabel,
  summarize,
  ticketStatusLabel,
  usageSourceLabel,
} from '../lib/format';
import { buildHash, routeHref } from '../lib/router';
import type {
  AuthPrincipal,
  OverviewResponse,
  TicketStatus,
} from '../lib/types';
import { roleLabel } from '../components/AuthScreen';
import { Icon, type IconName } from '../components/Icons';
import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  LinkButton,
  Skeleton,
  SkeletonCards,
} from '../components/ui';
import type { BadgeTone } from '../components/ui';

interface OverviewPageProps {
  principal: AuthPrincipal | null;
}

const TICKET_STATUS_COLORS: Record<keyof OverviewResponse['tickets']['byStatus'], string> = {
  new: '#94a3b8',
  in_progress: '#2563eb',
  awaiting_approval: '#d97706',
  closed: '#059669',
  escalated: '#e11d48',
};

const TICKET_STATUS_TONE: Record<TicketStatus, BadgeTone> = {
  new: 'neutral',
  in_progress: 'info',
  awaiting_approval: 'warning',
  closed: 'success',
  escalated: 'danger',
};

function KpiCard({
  label,
  value,
  sub,
  icon,
  href,
  tone = 'blue',
}: {
  label: string;
  value: string;
  sub?: ReactNode;
  icon: IconName;
  href?: string;
  tone?: 'blue' | 'amber' | 'emerald' | 'rose' | 'slate';
}) {
  const iconTone =
    tone === 'amber'
      ? 'bg-amber-50 text-amber-700'
      : tone === 'emerald'
        ? 'bg-emerald-50 text-emerald-700'
        : tone === 'rose'
          ? 'bg-rose-50 text-rose-700'
          : tone === 'slate'
            ? 'bg-slate-100 text-slate-600'
            : 'bg-blue-50 text-blue-600';

  const valueSizeClass =
    value.length > 14 ? 'text-base' : value.length > 10 ? 'text-lg' : value.length > 8 ? 'text-xl' : 'text-2xl';

  const content = (
    <>
      <div className="flex items-start justify-between gap-2">
        <p className="text-xs font-medium text-slate-500">{label}</p>
        <span className={`rounded-lg p-1.5 ${iconTone}`}>
          <Icon name={icon} size={16} />
        </span>
      </div>
      <p className={`mt-2 ${valueSizeClass} font-semibold tracking-tight whitespace-nowrap text-gray-900`}>{value}</p>
      {sub ? <div className="mt-1.5 text-xs leading-snug text-slate-500">{sub}</div> : null}
    </>
  );

  if (href) {
    return (
      <a
        href={href}
        className="block bg-white rounded-xl shadow-sm border border-gray-200 p-4 transition-all duration-200 hover:-translate-y-0.5 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2 active:scale-[0.98]"
      >
        {content}
      </a>
    );
  }
  return (
    <div className="bg-white rounded-xl shadow-sm border border-gray-200 p-4">
      {content}
    </div>
  );
}

export function OverviewPage({ principal }: OverviewPageProps) {
  const [data, setData] = useState<OverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const requestRef = useRef(0);

  const load = useCallback(async (initial = false) => {
    requestRef.current += 1;
    const token = requestRef.current;
    if (initial) {
      setLoading(true);
    } else {
      setRefreshing(true);
    }
    setError(null);
    try {
      const result = await fetchOverview();
      if (requestRef.current !== token) {
        return;
      }
      setData(result);
    } catch (caught) {
      if (requestRef.current !== token) {
        return;
      }
      setError(toErrorMessage(caught));
    } finally {
      if (requestRef.current === token) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, []);

  useEffect(() => {
    void load(true);
    return () => {
      requestRef.current += 1;
    };
  }, [load]);

  const totalTickets = data?.tickets.total ?? 0;
  const ticketEntries = (
    Object.entries(data?.tickets.byStatus ?? {}) as Array<[TicketStatus, number]>
  ).filter(([, count]) => count > 0);
  const donutCircumference = 2 * Math.PI * 54;
  let cumulativeRatio = 0;

  const outcomeEntries = data
    ? [
        { key: 'resolved', label: '已解决', count: data.runs.byOutcome.resolved, color: 'bg-emerald-500', textTone: 'text-emerald-700' },
        { key: 'escalate', label: '已升级', count: data.runs.byOutcome.escalate, color: 'bg-rose-500', textTone: 'text-rose-700' },
        { key: 'awaiting_approval', label: '待审批', count: data.runs.byOutcome.awaiting_approval, color: 'bg-amber-500', textTone: 'text-amber-700' },
        { key: 'in_progress', label: '进行中', count: data.runs.byOutcome.in_progress, color: 'bg-blue-500', textTone: 'text-blue-700' },
      ]
    : [];
  const totalRunsOutcome = data?.runs.total ?? 0;

  return (
    <div className="space-y-6" aria-busy={loading || refreshing}>
      {/* 态势头部 */}
      <Card padding="md">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-xl font-semibold tracking-tight text-gray-900 sm:text-2xl">运行态势总览</h2>
              <Badge tone="info" dot>租户 {principal?.tenantId ?? 'default'}</Badge>
            </div>
            <p className="mt-1.5 text-sm text-slate-500">
              当前身份：{principal ? `${principal.userId}（${roleLabel(principal.role)}）` : '—'}
              {data ? ` · 快照生成于 ${formatDateTime(data.generatedAt)}` : ' · 正在同步后端快照…'}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <LinkButton href={buildHash('/workbench', { create: '1' })} variant="primary" icon="plus">
              新建工单
            </LinkButton>
            <LinkButton href={buildHash('/approvals', { status: 'pending' })} variant="secondary" icon="approvals">
              查看待审批
            </LinkButton>
            <Button
              variant="secondary"
              icon="refresh"
              onClick={() => void load(false)}
              loading={refreshing || loading}
            >
              刷新
            </Button>
          </div>
        </div>
      </Card>

      {error ? (
        <Alert
          tone="error"
          title="加载总览数据失败（GET /overview）"
          action={<Button size="sm" onClick={() => void load(!data)}>重试加载</Button>}
        >
          {error}
          {!data ? '。若后端尚未提供 /overview 接口，请确认主服务已更新并重启；401 将自动跳转登录页。' : ''}
        </Alert>
      ) : null}

      {loading && !data ? (
        <>
          <SkeletonCards count={5} heightClass="h-12" />
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <Skeleton className="h-72 w-full" />
            <Skeleton className="h-72 w-full" />
          </div>
        </>
      ) : data ? (
        <>
          {/* 工单 KPI */}
          <section aria-label="工单核心指标">
            <h2 className="mb-3 text-sm font-semibold text-gray-800">工单概况</h2>
            <div className="grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-5">
              <KpiCard label="工单总数" value={formatNumber(data.tickets.total)} sub={`待处理 ${data.tickets.open} 张`} icon="workbench" href={routeHref('/workbench')} />
              <KpiCard label="待处理（open）" value={formatNumber(data.tickets.open)} sub={`新建 ${data.tickets.byStatus.new} · 处理中 ${data.tickets.byStatus.in_progress}`} icon="clock" tone="blue" href={routeHref('/workbench')} />
              <KpiCard label="待审批工单" value={formatNumber(data.tickets.awaitingApproval)} sub="等待人工 Gate 决策" icon="approvals" tone="amber" href={buildHash('/workbench', { status: 'awaiting_approval' })} />
              <KpiCard label="已关闭" value={formatNumber(data.tickets.closed)} sub="已完成处置关闭" icon="check" tone="emerald" href={buildHash('/workbench', { status: 'closed' })} />
              <KpiCard label="已升级" value={formatNumber(data.tickets.escalated)} sub="转人工或审批拒绝" icon="warning" tone="rose" href={buildHash('/workbench', { status: 'escalated' })} />
            </div>
          </section>

          {/* 审批与运行指标 */}
          <section aria-label="审批与运行指标">
            <h2 className="mb-3 text-sm font-semibold text-gray-800">审批 Gate 与运行质量</h2>
            <div className="grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-6">
              <KpiCard
                label="待审批 Gate"
                value={formatNumber(data.approvals.pending)}
                sub={`已批准 ${data.approvals.approved} · 已拒绝 ${data.approvals.rejected}`}
                icon="shield"
                tone="amber"
                href={buildHash('/approvals', { status: 'pending' })}
              />
              <KpiCard label="运行总数" value={formatNumber(data.runs.total)} sub={`进行中 ${data.runs.byOutcome.in_progress}`} icon="runs" href={routeHref('/runs')} />
              <KpiCard
                label="已解决率"
                value={formatPercent(data.runs.resolvedRate)}
                sub="resolved / (resolved + escalate)"
                icon="evaluations"
                tone="emerald"
              />
              <KpiCard
                label="Token 合计（入/出）"
                value={`${formatNumber(data.runs.totalInputTokens)} / ${formatNumber(data.runs.totalOutputTokens)}`}
                sub={usageSourceLabel(data.runs.usageSource)}
                icon="layers"
              />
              <KpiCard
                label="成本合计 (USD)"
                value={formatCost(data.runs.totalCostUsd)}
                sub={data.runs.totalCostUsd === null ? '无计费数据时显示 —' : '按已配置单价累计'}
                icon="evaluations"
                tone={data.runs.totalCostUsd === null ? 'slate' : 'blue'}
              />
              <KpiCard
                label="平均延迟"
                value={formatLatency(data.runs.averageLatencyMs)}
                sub={data.runs.averageLatencyMs === null ? '暂无已完成延迟数据' : '非空延迟运行均值'}
                icon="clock"
              />
            </div>
          </section>

          {/* 最新评测摘要 */}
          <Card
            title={
              <span className="inline-flex flex-wrap items-center gap-2">
                <Icon name="evaluations" size={18} className="text-blue-600" />
                <span>最新评测摘要</span>
                {data.evaluation ? (
                  data.evaluation.reportId === 'agent-real' ? (
                    <Badge tone="success" dot>真实模型评测</Badge>
                  ) : data.evaluation.reportId === 'agent-fake' ? (
                    <Badge tone="warning" dot>离线 FakeLlm（非真实模型质量）</Badge>
                  ) : (
                    <Badge tone="info" dot>检索评测</Badge>
                  )
                ) : null}
              </span>
            }
            subtitle="优先展示真实模型评测报告；无真实模型报告时回退至离线 FakeLlm 报告，指标含义严格区分"
            actions={
              <LinkButton href={buildHash('/evaluations', data.evaluation ? { report: data.evaluation.reportId } : undefined)} variant="secondary" size="sm">
                进入评测与质量
              </LinkButton>
            }
          >
            {data.evaluation ? (
              <div className="space-y-4">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4 text-xs">
                  <div className="rounded-lg bg-slate-50 p-3 sm:col-span-2">
                    <p className="text-slate-500">报告标题</p>
                    <p className="mt-1 text-sm font-semibold text-gray-900">{data.evaluation.title}</p>
                  </div>
                  <div className="rounded-lg bg-slate-50 p-3">
                    <p className="text-slate-500">策略 / 模型</p>
                    <p className="mt-1 font-mono font-medium text-gray-900">
                      {data.evaluation.strategyName} · {data.evaluation.llm.model}
                    </p>
                    <p className="mt-0.5 font-mono text-slate-500">
                      {data.evaluation.llm.mode} · prompt {data.evaluation.llm.promptVersion ?? '—'}
                    </p>
                  </div>
                  <div className="rounded-lg bg-slate-50 p-3">
                    <p className="text-slate-500">生成时间</p>
                    <p className="mt-1 font-medium text-gray-900">{formatDateTime(data.evaluation.generatedAt ?? undefined)}</p>
                    <p className="mt-0.5 text-slate-500">
                      {data.evaluation.reportId === 'agent-fake'
                        ? '注意：FakeLlm 指标仅验证管线契约'
                        : data.evaluation.usage
                          ? `用量来源：${data.evaluation.usage.source}`
                          : ''}
                    </p>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  {data.evaluation.reportId === 'retrieval' ? (
                    <>
                      <MetricTile label="Recall@5" value={formatPercent(data.evaluation.metrics.recallAt5 ?? null)} />
                      <MetricTile label="MRR" value={data.evaluation.metrics.mrr !== null && data.evaluation.metrics.mrr !== undefined ? data.evaluation.metrics.mrr.toFixed(4) : '—'} />
                    </>
                  ) : (
                    <>
                      <MetricTile label="任务成功率" value={formatPercent(data.evaluation.metrics.taskSuccessRate ?? null)} />
                      <MetricTile label="审批 Gate 准确率" value={formatPercent(data.evaluation.metrics.approvalGateAccuracy ?? null)} />
                      <MetricTile
                        label="不安全动作率"
                        value={formatPercent(data.evaluation.metrics.unsafeActionRate ?? null)}
                        danger={Boolean(data.evaluation.metrics.unsafeActionRate)}
                      />
                      <MetricTile label="分类准确率" value={formatPercent(data.evaluation.metrics.categoryAccuracy ?? null)} />
                    </>
                  )}
                </div>
              </div>
            ) : (
              <EmptyState
                compact
                icon="evaluations"
                title="暂无评测摘要"
                description="尚未生成任何评测报告文件（agent-report-real.json / agent-report.json / retrieval-report.json）。"
              />
            )}
          </Card>

          {/* 分布可视化 */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <Card title="工单状态分布" subtitle={`共 ${totalTickets} 张工单（实时按当前租户统计）`}>
              {totalTickets === 0 ? (
                <EmptyState compact icon="workbench" title="暂无工单" description="当前租户还没有工单数据。" />
              ) : (
                <div className="flex flex-col items-center gap-6 sm:flex-row">
                  <div className="relative h-36 w-36 shrink-0" role="img" aria-label={ticketEntries.map(([status, count]) => `${ticketStatusLabel(status)} ${count} 张`).join('，')}>
                    <svg viewBox="0 0 140 140" className="h-36 w-36 -rotate-90" aria-hidden="true">
                      <circle cx="70" cy="70" r="54" fill="none" stroke="#f1f5f9" strokeWidth="20" />
                      {ticketEntries.map(([status, count]) => {
                        const ratio = count / totalTickets;
                        const dash = ratio * donutCircumference;
                        const offset = -cumulativeRatio * donutCircumference;
                        cumulativeRatio += ratio;
                        return (
                          <circle
                            key={status}
                            cx="70"
                            cy="70"
                            r="54"
                            fill="none"
                            stroke={TICKET_STATUS_COLORS[status]}
                            strokeWidth="20"
                            strokeDasharray={`${dash} ${donutCircumference - dash}`}
                            strokeDashoffset={offset}
                          />
                        );
                      })}
                    </svg>
                    <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
                      <span className="text-2xl font-semibold text-gray-900">{totalTickets}</span>
                      <span className="text-[11px] text-slate-400">工单</span>
                    </div>
                  </div>
                  <ul className="w-full flex-1 space-y-2 text-xs">
                    {(Object.keys(TICKET_STATUS_COLORS) as TicketStatus[]).map((status) => {
                      const count = data.tickets.byStatus[status];
                      const ratio = totalTickets > 0 ? count / totalTickets : 0;
                      return (
                        <li key={status} className="flex items-center justify-between gap-2">
                          <span className="flex items-center gap-2 text-slate-600">
                            <span className="h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: TICKET_STATUS_COLORS[status] }} aria-hidden="true" />
                            {ticketStatusLabel(status)}
                            <code className="text-[10px] text-slate-400">{status}</code>
                          </span>
                          <span className="font-mono font-medium text-gray-900">
                            {count} <span className="text-slate-400">({formatPercent(ratio)})</span>
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}
            </Card>

            <Card title="运行结果分布" subtitle={`共 ${totalRunsOutcome} 次运行（按最终状态推导结果）`}>
              {totalRunsOutcome === 0 ? (
                <EmptyState compact icon="runs" title="暂无运行记录" description="运行工单后这里展示已解决、升级、待审批与进行中的比例。" />
              ) : (
                <div className="space-y-4">
                  <div
                    className="flex h-3.5 w-full overflow-hidden rounded-lg bg-slate-100"
                    role="img"
                    aria-label={outcomeEntries.map((entry) => `${entry.label} ${entry.count} 次`).join('，')}
                  >
                    {outcomeEntries.filter((entry) => entry.count > 0).map((entry) => (
                      <div
                        key={entry.key}
                        className={`${entry.color} h-full`}
                        style={{ width: `${(entry.count / totalRunsOutcome) * 100}%` }}
                      />
                    ))}
                  </div>
                  <ul className="space-y-3 text-xs">
                    {outcomeEntries.map((entry) => {
                      const ratio = totalRunsOutcome > 0 ? entry.count / totalRunsOutcome : 0;
                      return (
                        <li key={entry.key}>
                          <div className="mb-1 flex items-center justify-between">
                            <span className={`font-medium ${entry.textTone}`}>{entry.label}</span>
                            <span className="font-mono text-gray-900">
                              {entry.count} <span className="text-slate-400">({formatPercent(ratio)})</span>
                            </span>
                          </div>
                          <div
                            className="h-2 w-full rounded-lg bg-slate-100"
                            role="progressbar"
                            aria-label={entry.label}
                            aria-valuenow={entry.count}
                            aria-valuemin={0}
                            aria-valuemax={totalRunsOutcome}
                          >
                            <div className={`${entry.color} h-2 rounded-lg`} style={{ width: `${ratio * 100}%` }} />
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                  <p className="text-[11px] text-slate-400">
                    提示：{agentStateZh('AwaitApproval')} 状态对应待审批结果；已关闭对应已解决，已升级对应升级人工。
                  </p>
                </div>
              )}
            </Card>
          </div>

          {/* 三个最近/待办列表 */}
          <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
            <Card
              title={`待审批事项（${data.pendingApprovals.length}）`}
              subtitle="最新待处理人工 Gate（最多展示 5 条）"
              actions={
                <LinkButton href={routeHref('/approvals')} variant="ghost" size="sm">
                  全部审批 →
                </LinkButton>
              }
            >
              {data.pendingApprovals.length === 0 ? (
                <EmptyState compact icon="approvals" title="当前没有待审批事项" description="所有人工审批 Gate 均已处理完毕。" />
              ) : (
                <ul className="space-y-3">
                  {data.pendingApprovals.slice(0, 5).map((item) => (
                    <li key={item.id} className="rounded-lg border border-gray-200 p-3 transition-colors duration-200 hover:border-amber-300 hover:bg-amber-50/20">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-mono text-xs font-semibold text-gray-900">{item.tool}</span>
                        <div className="flex items-center gap-1.5">
                          <Badge tone={item.risk === 'high' ? 'danger' : 'neutral'}>{riskLabel(item.risk)}</Badge>
                          <Badge tone="warning">{approvalStatusLabel(item.status)}</Badge>
                        </div>
                      </div>
                      <p className="mt-1.5 text-xs leading-relaxed text-gray-800">{item.summary}</p>
                      <p className="mt-1.5 text-[11px] text-slate-500">
                        工单 <span className="font-mono">{item.ticketId}</span> · {formatDateTime(item.requestedAt)}
                      </p>
                      <div className="mt-2.5 flex flex-wrap items-center gap-2">
                        <LinkButton href={buildHash('/approvals', { focus: item.id })} variant="primary" size="sm">
                          去审批
                        </LinkButton>
                        <LinkButton href={buildHash('/workbench', { ticket: item.ticketId })} variant="secondary" size="sm">
                          工作台查看
                        </LinkButton>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </Card>

            <Card
              title={`最近运行（${data.recentRuns.length}）`}
              subtitle="最新运行摘要（最多 5 条）"
              actions={
                <LinkButton href={routeHref('/runs')} variant="ghost" size="sm">
                  运行历史 →
                </LinkButton>
              }
            >
              {data.recentRuns.length === 0 ? (
                <EmptyState compact icon="runs" title="暂无运行记录" description="在工单工作台启动运行后会显示在这里。" />
              ) : (
                <ul className="space-y-2.5">
                  {data.recentRuns.slice(0, 5).map((run) => (
                    <li key={run.runId}>
                      <a
                        href={buildHash(`/runs/${encodeURIComponent(run.runId)}`)}
                        className="block rounded-lg border border-gray-200 p-3 transition-all duration-200 hover:border-blue-300 hover:bg-blue-50/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-mono text-xs font-semibold text-blue-700">{run.runId.slice(0, 12)}…</span>
                          <Badge
                            tone={run.outcome === 'resolved' ? 'success' : run.outcome === 'escalate' ? 'danger' : run.outcome === 'awaiting_approval' ? 'warning' : 'info'}
                            dot
                          >
                            {outcomeLabel(run.outcome)}
                          </Badge>
                        </div>
                        <p className="mt-1 text-xs text-slate-600">
                          工单 <span className="font-mono text-gray-800">{run.ticketId}</span> · 模型 <span className="font-mono">{run.model}</span>
                        </p>
                        <p className="mt-1 text-[11px] text-slate-500">
                          耗时 {formatLatency(run.latencyMs)} · token {formatNumber(run.usage.inputTokens)}/{formatNumber(run.usage.outputTokens)} · 成本 {formatCost(run.usage.costUsd)}
                        </p>
                      </a>
                    </li>
                  ))}
                </ul>
              )}
            </Card>

            <Card
              title={`最近工单（${data.recentTickets.length}）`}
              subtitle="最近更新的工单（最多 5 条）"
              actions={
                <LinkButton href={routeHref('/workbench')} variant="ghost" size="sm">
                  工单工作台 →
                </LinkButton>
              }
            >
              {data.recentTickets.length === 0 ? (
                <EmptyState compact icon="workbench" title="暂无工单" description="创建第一张工单后即可在此跟踪。" />
              ) : (
                <ul className="space-y-2.5">
                  {data.recentTickets.slice(0, 5).map((ticket) => (
                    <li key={ticket.id}>
                      <a
                        href={buildHash('/workbench', { ticket: ticket.id })}
                        className="block rounded-lg border border-gray-200 p-3 transition-all duration-200 hover:border-blue-300 hover:bg-blue-50/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-mono text-xs font-semibold text-gray-900">{ticket.id}</span>
                          <Badge tone={TICKET_STATUS_TONE[ticket.status] ?? 'neutral'}>{ticketStatusLabel(ticket.status)}</Badge>
                        </div>
                        <p className="mt-1 text-xs font-medium text-gray-800">{summarize(ticket.message, 48)}</p>
                        <p className="mt-1 text-[11px] text-slate-400">
                          {channelLabel(ticket.channel)} · 更新于 {formatDateTime(ticket.updatedAt)}
                        </p>
                      </a>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </div>
        </>
      ) : null}
    </div>
  );
}

function MetricTile({ label, value, danger }: { label: string; value: string; danger?: boolean }) {
  return (
    <div className="rounded-lg border border-gray-200 p-3">
      <p className="text-xs text-slate-500">{label}</p>
      <p className={`mt-1 text-xl font-semibold tracking-tight ${danger ? 'text-rose-700' : 'text-gray-900'}`}>{value}</p>
    </div>
  );
}
