import {
  agentStateBadgeClass,
  agentStateLabel,
  channelLabel,
  formatDateTime,
  outcomeBadgeClass,
  outcomeLabel,
  traceEventTypeBadgeClass,
  traceEventTypeLabel,
} from '../lib/format';
import { describeEvent, type SummaryTone } from '../lib/trace';
import type { AgentRunResult, Ticket, TraceEvent } from '../lib/types';

interface ConversationTimelineProps {
  ticket: Ticket | null;
  events: TraceEvent[];
  result: AgentRunResult | null;
  running: boolean;
}

const TONE_CLASS: Record<SummaryTone, string> = {
  neutral: 'border-slate-200 bg-white',
  info: 'border-sky-200 bg-sky-50/60',
  success: 'border-emerald-200 bg-emerald-50/60',
  warn: 'border-amber-200 bg-amber-50/60',
  error: 'border-rose-200 bg-rose-50/60',
};

export function ConversationTimeline({
  ticket,
  events,
  result,
  running,
}: ConversationTimelineProps) {
  if (!ticket) {
    return (
      <p className="rounded-lg border border-dashed border-slate-200 px-4 py-6 text-center text-xs text-slate-500">
        选择工单后显示对话与运行时间线。
      </p>
    );
  }

  return (
    <div className="space-y-2">
      <article className="rounded-lg border border-slate-200 bg-slate-900 px-3 py-2 text-white">
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-300">
          <span>用户 · {channelLabel(ticket.channel)}</span>
          <span>{formatDateTime(ticket.createdAt)}</span>
        </div>
        <p className="mt-1 whitespace-pre-wrap text-sm">{ticket.message}</p>
        <p className="mt-1 text-[11px] text-slate-300">
          工号：{ticket.userId ?? '—'} · 设备：{ticket.deviceId ?? '—'}
        </p>
      </article>

      {events.length === 0 && !running ? (
        <p className="rounded-lg border border-dashed border-slate-200 px-4 py-6 text-center text-xs text-slate-500">
          尚未运行。点击「运行工单」后，这里会实时显示运行摘要。
        </p>
      ) : null}

      {events.map((event) => {
        const summary = describeEvent(event);
        return (
          <article
            key={`${event.seq}-${event.at}-${event.type}`}
            className={`rounded-lg border px-3 py-2 ${TONE_CLASS[summary.tone]}`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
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
                <span className="text-sm font-medium text-slate-900">
                  {summary.title}
                </span>
              </div>
              <div className="flex items-center gap-2 text-[11px] text-slate-500">
                {event.state ? (
                  <span
                    className={`rounded-full px-2 py-0.5 ${agentStateBadgeClass(
                      event.state,
                    )}`}
                  >
                    {agentStateLabel(event.state)}
                  </span>
                ) : null}
                <span>{formatDateTime(event.at)}</span>
              </div>
            </div>
            {summary.lines.length > 0 ? (
              <ul className="mt-1 space-y-0.5 text-xs text-slate-600">
                {summary.lines.map((line, index) => (
                  <li key={`${event.seq}-line-${index}`} className="break-words">
                    {line}
                  </li>
                ))}
              </ul>
            ) : null}
          </article>
        );
      })}

      {running ? (
        <p className="px-1 text-xs text-slate-500">运行中，正在接收事件…</p>
      ) : null}

      {result ? (
        <article className="rounded-lg border border-slate-300 bg-slate-50 px-3 py-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-semibold text-slate-900">
              最终结果
            </span>
            <span
              className={`rounded-full px-2 py-0.5 text-xs font-medium ${agentStateBadgeClass(
                result.state,
              )}`}
            >
              {agentStateLabel(result.state)}
            </span>
            <span
              className={`rounded-full px-2 py-0.5 text-xs font-medium ${outcomeBadgeClass(
                result.outcome,
              )}`}
            >
              {outcomeLabel(result.outcome)}
            </span>
          </div>
          <p className="mt-1 text-xs text-slate-600">
            事件数：{result.trace.events.length} · runId：{result.runId}
            {result.pendingApprovalId
              ? ` · 待审批单：${result.pendingApprovalId}`
              : ''}
          </p>
        </article>
      ) : null}
    </div>
  );
}
