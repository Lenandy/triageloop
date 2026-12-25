import {
  agentStateZh,
  channelLabel,
  formatDateTime,
  outcomeLabel,
  traceEventBadgeTone,
  traceEventTypeLabel,
} from '../lib/format';
import { describeEvent } from '../lib/trace';
import type { AgentRunResult, Ticket, TraceEvent } from '../lib/types';
import { Badge, EmptyState, Spinner } from './ui';
import type { BadgeTone } from './ui';

interface ConversationTimelineProps {
  ticket: Ticket | null;
  events: TraceEvent[];
  result: AgentRunResult | null;
  running: boolean;
}

const STATE_BADGE: Record<string, BadgeTone> = {
  Closed: 'success',
  Escalated: 'danger',
  AwaitApproval: 'warning',
};

export function ConversationTimeline({
  ticket,
  events,
  result,
  running,
}: ConversationTimelineProps) {
  if (!ticket) {
    return (
      <EmptyState
        compact
        icon="workbench"
        title="选择工单后显示对话与运行时间线"
        description="时间线按顺序展示状态迁移、知识检索、工具调用、审批决定与验证结果。"
      />
    );
  }

  return (
    <div className="space-y-4">
      {/* 用户原始消息 */}
      <article className="rounded-xl border border-blue-100 bg-blue-50/50 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-blue-800">
          <span className="inline-flex items-center gap-1.5 font-semibold">
            用户原始诉求 · {channelLabel(ticket.channel)}
          </span>
          <time className="text-slate-500">{formatDateTime(ticket.createdAt)}</time>
        </div>
        <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed text-gray-900">{ticket.message}</p>
        <p className="mt-2 text-xs text-slate-500">
          工号 <span className="font-mono text-slate-700">{ticket.userId ?? '—'}</span> · 设备{' '}
          <span className="font-mono text-slate-700">{ticket.deviceId ?? '—'}</span>
        </p>
      </article>

      {events.length === 0 && !running && !result ? (
        <EmptyState
          compact
          icon="clock"
          title="尚未运行或当前未加载 Trace"
          description="点击上方「运行工单」查看实时时间线；若已有历史运行，可切换到「RunTrace」标签刷新加载。"
        />
      ) : null}

      {events.length > 0 ? (
        <ol className="relative ml-2 space-y-3 border-l-2 border-slate-200 pl-5" aria-label="运行事件时间线">
          {events.map((event) => {
            const summary = describeEvent(event);
            return (
              <li key={`${event.seq}-${event.at}-${event.type}`} className="relative">
                <span
                  aria-hidden="true"
                  className={`absolute -left-[27px] top-4 h-2.5 w-2.5 rounded-md border-2 border-white ${
                    summary.tone === 'error'
                      ? 'bg-rose-500'
                      : summary.tone === 'warn'
                        ? 'bg-amber-500'
                        : summary.tone === 'success'
                          ? 'bg-emerald-500'
                          : 'bg-blue-500'
                  }`}
                />
                <article className="rounded-lg border border-gray-200 bg-white px-3.5 py-3 transition-colors duration-200 hover:border-gray-300">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs text-slate-400">#{event.seq}</span>
                      <Badge tone={traceEventBadgeTone(event.type)}>{traceEventTypeLabel(event.type)}</Badge>
                      <h3 className="text-sm font-medium text-gray-900">{summary.title}</h3>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                      {event.state ? (
                        <Badge tone={STATE_BADGE[event.state] ?? 'info'} title={event.state}>
                          {agentStateZh(event.state)}
                        </Badge>
                      ) : null}
                      <time>{formatDateTime(event.at)}</time>
                    </div>
                  </div>
                  {summary.lines.length > 0 ? (
                    <ul className="mt-2 space-y-1 border-t border-gray-50 pt-2 text-xs leading-relaxed text-slate-600">
                      {summary.lines.map((line, index) => (
                        <li key={`${event.seq}-line-${index}`} className="break-words">
                          {line}
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </article>
              </li>
            );
          })}
        </ol>
      ) : null}

      {running ? (
        <p role="status" className="flex items-center gap-2 pl-1 text-xs text-blue-700">
          <Spinner size={14} />
          运行中，正在实时接收后端 Trace 事件（到达终态后自动关闭流）…
        </p>
      ) : null}

      {result ? (
        <article className="rounded-xl border border-gray-200 bg-slate-50 p-4">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-semibold text-gray-900">最终结果</span>
            <Badge tone={result.state === 'Closed' ? 'success' : result.state === 'Escalated' ? 'danger' : 'info'}>
              {agentStateZh(result.state)}（{result.state}）
            </Badge>
            <Badge tone={result.outcome === 'resolved' ? 'success' : result.outcome === 'escalate' ? 'danger' : 'warning'}>
              {outcomeLabel(result.outcome)}
            </Badge>
          </div>
          <p className="mt-2 text-xs text-slate-600">
            事件数：{result.trace.events.length} · runId：<span className="font-mono">{result.runId}</span>
            {result.pendingApprovalId ? (
              <>
                {' '}· 待审批单：<span className="font-mono">{result.pendingApprovalId}</span>
              </>
            ) : null}
          </p>
        </article>
      ) : null}
    </div>
  );
}
