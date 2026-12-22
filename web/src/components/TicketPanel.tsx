import {
  agentStateBadgeClass,
  agentStateLabel,
  channelLabel,
  formatDateTime,
  outcomeBadgeClass,
  outcomeLabel,
  ticketStatusBadgeClass,
  ticketStatusLabel,
} from '../lib/format';
import type { AgentRunResult, AgentState, Ticket } from '../lib/types';

interface TicketPanelProps {
  ticket: Ticket | null;
  loading: boolean;
  error: string | null;
  running: boolean;
  runId: string | null;
  liveEventCount: number;
  currentState: AgentState | undefined;
  result: AgentRunResult | null;
  runError: string | null;
  notice: string | null;
  onRun: () => void;
  onStop: () => void;
  onRefresh: () => void;
}

export function TicketPanel({
  ticket,
  loading,
  error,
  running,
  runId,
  liveEventCount,
  currentState,
  result,
  runError,
  notice,
  onRun,
  onStop,
  onRefresh,
}: TicketPanelProps) {
  if (!ticket) {
    return (
      <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
        <h2 className="text-sm font-semibold text-slate-900">工单详情</h2>
        {loading ? (
          <p className="mt-2 text-xs text-slate-500">正在加载工单详情…</p>
        ) : error ? (
          <p className="mt-2 rounded-md bg-rose-50 px-3 py-2 text-xs text-rose-700">
            加载工单详情失败：{error}
          </p>
        ) : (
          <p className="mt-2 text-xs text-slate-500">
            请在左侧选择一个工单，或创建新工单。
          </p>
        )}
      </section>
    );
  }

  return (
    <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-sm font-semibold text-slate-900">工单详情</h2>
            <span className="font-mono text-xs text-slate-500">
              {ticket.id}
            </span>
            <span
              className={`rounded-full px-2 py-0.5 text-xs font-medium ${ticketStatusBadgeClass(
                ticket.status,
              )}`}
            >
              {ticketStatusLabel(ticket.status)}
            </span>
          </div>
          <p className="mt-2 whitespace-pre-wrap text-sm text-slate-800">
            {ticket.message}
          </p>
          <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-500">
            <span>工号：{ticket.userId ?? '—'}</span>
            <span>设备：{ticket.deviceId ?? '—'}</span>
            <span>渠道：{channelLabel(ticket.channel)}</span>
            <span>创建：{formatDateTime(ticket.createdAt)}</span>
            <span>更新：{formatDateTime(ticket.updatedAt)}</span>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            onClick={onRefresh}
            disabled={loading || running}
            className="rounded-md border border-slate-200 px-3 py-1.5 text-xs text-slate-600 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
          >
            刷新详情
          </button>
          {running ? (
            <button
              type="button"
              onClick={onStop}
              className="rounded-md border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-medium text-rose-700 transition hover:bg-rose-100"
            >
              停止监听
            </button>
          ) : null}
          <button
            type="button"
            onClick={onRun}
            disabled={running}
            className="rounded-md bg-slate-900 px-3 py-1.5 text-xs font-medium text-white transition hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {running ? '运行中…' : '运行工单'}
          </button>
        </div>
      </div>

      {ticket.notes.length > 0 ? (
        <div className="mt-3 border-t border-slate-100 pt-3">
          <h3 className="text-xs font-medium text-slate-600">处理备注</h3>
          <ul className="mt-1 space-y-1">
            {ticket.notes.map((note, index) => (
              <li
                key={`${ticket.id}-note-${index}`}
                className="rounded bg-slate-50 px-2 py-1 text-xs text-slate-700"
              >
                {note}
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <p className="mt-3 border-t border-slate-100 pt-3 text-xs text-slate-400">
          暂无处理备注
        </p>
      )}

      <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3 text-xs">
        <span className="text-slate-500">运行状态：</span>
        <span
          className={`rounded-full px-2 py-0.5 font-medium ${agentStateBadgeClass(
            currentState,
          )}`}
        >
          {agentStateLabel(currentState)}
        </span>
        {running ? (
          <span className="text-slate-500">
            已接收 {liveEventCount} 条事件
            {runId ? `（runId：${runId}）` : ''}
          </span>
        ) : null}
        {result ? (
          <>
            <span
              className={`rounded-full px-2 py-0.5 font-medium ${outcomeBadgeClass(
                result.outcome,
              )}`}
            >
              {outcomeLabel(result.outcome)}
            </span>
            <span className="font-mono text-slate-400">
              runId：{result.runId}
            </span>
          </>
        ) : null}
      </div>

      {runError ? (
        <p className="mt-3 rounded-md bg-rose-50 px-3 py-2 text-xs text-rose-700">
          {runError}
        </p>
      ) : null}

      {notice ? (
        <p className="mt-3 rounded-md bg-slate-100 px-3 py-2 text-xs text-slate-600">
          {notice}
        </p>
      ) : null}
    </section>
  );
}
