import { useEffect, useMemo, useState } from 'react';
import {
  agentStateBadgeClass,
  agentStateLabel,
  formatDateTime,
  formatJson,
  outcomeBadgeClass,
  outcomeLabel,
  traceEventTypeBadgeClass,
  traceEventTypeLabel,
} from '../lib/format';
import { lastEventState } from '../lib/trace';
import {
  TRACE_EVENT_TYPES,
  type AgentRunResult,
  type RunTrace,
  type TraceEvent,
  type TraceEventType,
} from '../lib/types';

interface RunTraceViewerProps {
  trace: RunTrace | null;
  liveEvents: TraceEvent[];
  result: AgentRunResult | null;
  running: boolean;
  onRefresh: () => void;
  refreshing: boolean;
  refreshError: string | null;
}

type Filter = 'all' | TraceEventType;

interface MetaEntry {
  label: string;
  value: string;
}

export function RunTraceViewer({
  trace,
  liveEvents,
  result,
  running,
  onRefresh,
  refreshing,
  refreshError,
}: RunTraceViewerProps) {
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

  const currentState = result?.state ?? lastEventState(events);
  const runIdForRefresh = trace?.runId ?? result?.runId;
  const meta: MetaEntry[] = [
    { label: 'runId', value: runIdForRefresh ?? '—' },
    { label: 'ticketId', value: trace?.ticketId ?? result?.ticketId ?? '—' },
    { label: 'state', value: currentState ?? '—' },
    { label: 'outcome', value: outcomeLabel(result?.outcome) },
    { label: 'model', value: trace?.model ?? '—' },
    { label: 'promptVersion', value: trace?.promptVersion ?? '—' },
    {
      label: 'schemaVersion',
      value: trace ? String(trace.schemaVersion) : '—',
    },
    {
      label: 'usage',
      value: trace
        ? `${trace.usage.source} · in ${trace.usage.inputTokens ?? '—'} / out ${
            trace.usage.outputTokens ?? '—'
          } · $${trace.usage.costUsd ?? '—'}`
        : '—',
    },
    {
      label: 'latencyMs',
      value: trace ? String(trace.latencyMs ?? '—') : '—',
    },
    { label: '事件数', value: String(events.length) },
  ];

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span
            className={`rounded-full px-2 py-0.5 font-medium ${agentStateBadgeClass(
              currentState,
            )}`}
          >
            {agentStateLabel(currentState)}
          </span>
          <span
            className={`rounded-full px-2 py-0.5 font-medium ${outcomeBadgeClass(
              result?.outcome,
            )}`}
          >
            {outcomeLabel(result?.outcome)}
          </span>
          <span className="text-slate-500">共 {events.length} 个事件</span>
        </div>
        <button
          type="button"
          onClick={onRefresh}
          disabled={!runIdForRefresh || refreshing || running}
          className="rounded-md border border-slate-200 px-2 py-1 text-xs text-slate-600 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {refreshing ? '刷新中…' : '刷新 Trace'}
        </button>
      </div>

      {refreshError ? (
        <p className="rounded-md bg-rose-50 px-3 py-2 text-xs text-rose-700">
          刷新 Trace 失败：{refreshError}
        </p>
      ) : null}

      {!trace && events.length === 0 ? (
        <p className="rounded-lg border border-dashed border-slate-200 px-4 py-6 text-center text-xs text-slate-500">
          {running
            ? '运行中，事件到达后实时显示。'
            : '暂无 Trace。运行工单后显示完整 RunTrace。'}
        </p>
      ) : null}

      <dl className="grid grid-cols-1 gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs sm:grid-cols-2">
        {meta.map((entry) => (
          <div key={entry.label} className="min-w-0">
            <dt className="inline text-slate-500">{entry.label}：</dt>
            <dd className="inline break-all text-slate-800">{entry.value}</dd>
          </div>
        ))}
      </dl>

      <div className="flex flex-wrap items-center gap-2">
        <label
          className="text-xs font-medium text-slate-700"
          htmlFor="trace-filter"
        >
          按类型筛选
        </label>
        <select
          id="trace-filter"
          value={effectiveFilter}
          onChange={(event) => setFilter(event.target.value as Filter)}
          className="rounded-md border border-slate-300 px-2 py-1 text-xs outline-none focus:border-slate-900"
        >
          <option value="all">全部（{events.length}）</option>
          {availableTypes.map((type) => (
            <option key={type} value={type}>
              {traceEventTypeLabel(type)}（
              {events.filter((event) => event.type === type).length}）
            </option>
          ))}
        </select>
      </div>

      <ul className="space-y-1">
        {visibleEvents.map((event) => {
          const open = expanded.has(event.seq);
          return (
            <li
              key={`${event.seq}-${event.at}`}
              className="rounded-lg border border-slate-200 bg-white"
            >
              <button
                type="button"
                onClick={() => toggle(event.seq)}
                aria-expanded={open}
                className="flex w-full flex-wrap items-center justify-between gap-2 px-3 py-2 text-left"
              >
                <span className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-[11px] text-slate-400">
                    #{event.seq}
                  </span>
                  <span
                    className={`rounded px-1.5 py-0.5 text-[11px] font-medium ${traceEventTypeBadgeClass(
                      event.type,
                    )}`}
                  >
                    {traceEventTypeLabel(event.type)}
                  </span>
                  <span className="text-[11px] text-slate-500">
                    {event.state ?? '—'}
                  </span>
                </span>
                <span className="flex items-center gap-2 text-[11px] text-slate-500">
                  <span>{formatDateTime(event.at)}</span>
                  <span className="text-slate-400">{open ? '收起' : '展开'}</span>
                </span>
              </button>
              {open ? (
                <pre className="max-h-80 overflow-auto border-t border-slate-100 bg-slate-50 p-3 text-[11px] text-slate-700">
                  {formatJson(event.payload)}
                </pre>
              ) : null}
            </li>
          );
        })}
      </ul>

      {visibleEvents.length === 0 && events.length > 0 ? (
        <p className="px-1 text-xs text-slate-500">当前筛选条件下没有事件。</p>
      ) : null}
    </div>
  );
}
