import { useEffect, useId, useMemo, useState } from 'react';
import {
  agentStateZh,
  formatCost,
  formatDateTime,
  formatJson,
  formatLatency,
  formatNumber,
  outcomeLabel,
  outcomeSummaryFromState,
  traceEventBadgeTone,
  traceEventTypeLabel,
  usageSourceLabel,
} from '../lib/format';
import { lastEventState } from '../lib/trace';
import {
  TRACE_EVENT_TYPES,
  type AgentOutcome,
  type AgentRunResult,
  type RunOutcomeSummary,
  type RunTrace,
  type TraceEvent,
  type TraceEventType,
} from '../lib/types';
import { Icon } from './Icons';
import { Alert, Badge, Button, CopyButton, EmptyState, SELECT_CLASS } from './ui';
import type { BadgeTone } from './ui';

interface RunTraceViewerProps {
  trace: RunTrace | null;
  liveEvents?: TraceEvent[];
  result?: AgentRunResult | null;
  running?: boolean;
  onRefresh?: () => void;
  refreshing?: boolean;
  refreshError?: string | null;
  /** 外部已知的运行结果（如列表摘要推导），优先级低于 result 与终态状态 */
  outcome?: AgentOutcome | RunOutcomeSummary | null;
}

type Filter = 'all' | TraceEventType;

function stateBadgeTone(state: string | undefined): BadgeTone {
  switch (state) {
    case 'Closed':
      return 'success';
    case 'Escalated':
      return 'danger';
    case 'AwaitApproval':
      return 'warning';
    case undefined:
      return 'neutral';
    default:
      return 'info';
  }
}

export function RunTraceViewer({
  trace,
  liveEvents = [],
  result = null,
  running = false,
  onRefresh,
  refreshing = false,
  refreshError = null,
  outcome,
}: RunTraceViewerProps) {
  const filterId = useId();
  const events = trace?.events ?? liveEvents;
  const [filter, setFilter] = useState<Filter>('all');
  const [expanded, setExpanded] = useState<ReadonlySet<number>>(new Set());

  useEffect(() => {
    setFilter('all');
    setExpanded(new Set());
  }, [trace?.runId]);

  const availableTypes = useMemo(() => {
    const present = new Set(events.map((event) => event.type));
    return TRACE_EVENT_TYPES.filter((type) => present.has(type));
  }, [events]);

  const effectiveFilter: Filter =
    filter === 'all' || availableTypes.includes(filter) ? filter : 'all';

  const visibleEvents = useMemo(
    () =>
      effectiveFilter === 'all'
        ? events
        : events.filter((event) => event.type === effectiveFilter),
    [events, effectiveFilter],
  );

  function toggle(seq: number) {
    setExpanded((previous) => {
      const next = new Set(previous);
      if (next.has(seq)) {
        next.delete(seq);
      } else {
        next.add(seq);
      }
      return next;
    });
  }

  function expandAllVisible() {
    setExpanded(new Set(visibleEvents.map((event) => event.seq)));
  }

  function collapseAll() {
    setExpanded(new Set());
  }

  const currentState = result?.state ?? traceState(trace) ?? lastEventState(events);
  const resolvedOutcome =
    result?.outcome ??
    outcomeSummaryFromState(currentState) ??
    outcome ??
    (running ? 'in_progress' : undefined);
  const runIdForRefresh = trace?.runId ?? result?.runId;
  const ticketId = trace?.ticketId ?? result?.ticketId ?? '—';
  const usage = trace?.usage ?? result?.trace.usage;
  const latencyMs = trace?.latencyMs ?? result?.trace.latencyMs ?? null;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <Badge tone={stateBadgeTone(currentState)} dot>
            {currentState ? `${agentStateZh(currentState)}（${currentState}）` : '未知状态'}
          </Badge>
          <Badge
            tone={
              resolvedOutcome === 'resolved'
                ? 'success'
                : resolvedOutcome === 'escalate'
                  ? 'danger'
                  : resolvedOutcome === 'awaiting_approval'
                    ? 'warning'
                    : resolvedOutcome === 'in_progress'
                      ? 'info'
                      : 'neutral'
            }
          >
            结果：{outcomeLabel(resolvedOutcome)}
          </Badge>
          <span className="text-slate-500">共 {events.length} 个事件</span>
        </div>
        {onRefresh ? (
          <Button
            size="sm"
            icon="refresh"
            onClick={onRefresh}
            disabled={!runIdForRefresh || refreshing || running}
            loading={refreshing}
          >
            {refreshing ? '刷新中…' : '刷新 Trace'}
          </Button>
        ) : null}
      </div>

      {refreshError ? (
        <Alert tone="error" title="刷新 Trace 失败">{refreshError}</Alert>
      ) : null}

      {!trace && events.length === 0 ? (
        <EmptyState
          compact
          icon="layers"
          title={running ? '运行中，事件到达后实时显示' : '暂无 Trace 数据'}
          description={
            running
              ? 'SSE 流正在推送事件，收到 result 后会自动拉取完整元数据。'
              : '选择一张工单点击「运行工单」，或在下方选择历史运行查看完整 RunTrace。'
          }
        />
      ) : null}

      <dl className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 xl:grid-cols-3">
        <div className="rounded-lg border border-gray-100 bg-slate-50 p-3">
          <dt className="text-xs text-slate-500">runId</dt>
          <dd className="mt-1 flex items-center gap-1 font-mono text-xs font-medium text-gray-900">
            <span className="break-all">{runIdForRefresh ?? '—'}</span>
            {runIdForRefresh ? <CopyButton text={runIdForRefresh} label="复制 runId" /> : null}
          </dd>
        </div>
        <div className="rounded-lg border border-gray-100 bg-slate-50 p-3">
          <dt className="text-xs text-slate-500">ticketId</dt>
          <dd className="mt-1 font-mono text-xs font-medium text-gray-900">{ticketId}</dd>
        </div>
        <div className="rounded-lg border border-gray-100 bg-slate-50 p-3">
          <dt className="text-xs text-slate-500">模型 / Prompt 版本</dt>
          <dd className="mt-1 font-mono text-xs font-medium text-gray-900">
            {trace?.model ?? '—'} / {trace?.promptVersion ?? '—'}
          </dd>
        </div>
        <div className="rounded-lg border border-gray-100 bg-slate-50 p-3">
          <dt className="text-xs text-slate-500">用量（usage）· {usageSourceLabel(usage?.source)}</dt>
          <dd className="mt-1 font-mono text-xs text-gray-900">
            输入 {formatNumber(usage?.inputTokens ?? null)} · 输出 {formatNumber(usage?.outputTokens ?? null)} · 成本 {formatCost(usage?.costUsd ?? null)}
          </dd>
        </div>
        <div className="rounded-lg border border-gray-100 bg-slate-50 p-3">
          <dt className="text-xs text-slate-500">延迟（latencyMs）/ Schema</dt>
          <dd className="mt-1 font-mono text-xs text-gray-900">
            {formatLatency(latencyMs)}（{latencyMs ?? '—'} ms） · schema v{trace?.schemaVersion ?? '—'}
          </dd>
        </div>
        <div className="rounded-lg border border-gray-100 bg-slate-50 p-3">
          <dt className="text-xs text-slate-500">开始 / 结束时间</dt>
          <dd className="mt-1 text-xs text-gray-800">
            {formatDateTime(trace?.startedAt)}
            <span className="block text-slate-500">{trace?.endedAt ? formatDateTime(trace.endedAt) : '未结束 / 运行中'}</span>
          </dd>
        </div>
      </dl>

      {events.length > 0 ? (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-gray-100 pt-3">
            <div className="flex flex-wrap items-center gap-2">
              <label className="text-xs font-medium text-gray-700" htmlFor={filterId}>
                按事件类型筛选
              </label>
              <select
                id={filterId}
                value={effectiveFilter}
                onChange={(event) => setFilter(event.target.value as Filter)}
                className={`${SELECT_CLASS} w-auto py-1.5 text-xs`}
              >
                <option value="all">全部类型（{events.length}）</option>
                {availableTypes.map((type) => (
                  <option key={type} value={type}>
                    {traceEventTypeLabel(type)}（{events.filter((event) => event.type === type).length}）
                  </option>
                ))}
              </select>
            </div>
            <div className="flex items-center gap-2">
              <Button size="sm" variant="ghost" onClick={expandAllVisible} disabled={visibleEvents.length === 0}>
                全部展开
              </Button>
              <Button size="sm" variant="ghost" onClick={collapseAll} disabled={expanded.size === 0}>
                全部折叠
              </Button>
            </div>
          </div>

          <ul className="space-y-2" aria-label="Trace 事件列表">
            {visibleEvents.map((event) => {
              const open = expanded.has(event.seq);
              return (
                <li
                  key={`${event.seq}-${event.at}`}
                  className="overflow-hidden rounded-lg border border-gray-200 bg-white transition-colors duration-200 hover:border-gray-300"
                >
                  <button
                    type="button"
                    onClick={() => toggle(event.seq)}
                    aria-expanded={open}
                    className="flex w-full flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-left transition-all duration-200 hover:bg-gray-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-inset active:scale-[0.99]"
                  >
                    <span className="flex flex-wrap items-center gap-2">
                      <Icon name={open ? 'chevronDown' : 'chevronRight'} size={14} className="text-slate-400" />
                      <span className="font-mono text-xs text-slate-400">#{event.seq}</span>
                      <Badge tone={traceEventBadgeTone(event.type)}>{traceEventTypeLabel(event.type)}</Badge>
                      {event.state ? (
                        <span className="font-mono text-xs text-slate-500">{event.state}</span>
                      ) : null}
                    </span>
                    <span className="flex items-center gap-2 text-xs text-slate-500">
                      <span>{formatDateTime(event.at)}</span>
                      <span className="font-medium text-blue-700">{open ? '收起' : '展开'}</span>
                    </span>
                  </button>
                  {open ? (
                    <pre className="max-h-80 overflow-auto border-t border-gray-100 bg-slate-50 p-3.5 font-mono text-xs leading-relaxed text-slate-800">
                      {formatJson(event.payload)}
                    </pre>
                  ) : null}
                </li>
              );
            })}
          </ul>

          {visibleEvents.length === 0 ? (
            <p className="rounded-lg bg-slate-50 px-3 py-4 text-center text-xs text-slate-500">
              当前筛选条件下没有事件。
              <button
                type="button"
                onClick={() => setFilter('all')}
                className="ml-2 rounded-lg font-medium text-blue-700 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2"
              >
                重置为全部
              </button>
            </p>
          ) : null}
        </>
      ) : null}
    </div>
  );
}

function traceState(trace: RunTrace | null): TraceEvent['state'] | undefined {
  if (!trace || trace.events.length === 0) {
    return undefined;
  }
  return trace.events.at(-1)?.state ?? lastEventState(trace.events);
}
