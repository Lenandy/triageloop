import {
  channelLabel,
  deriveCategory,
  formatDateTime,
  summarize,
  ticketStatusBadgeClass,
  ticketStatusLabel,
} from '../lib/format';
import type { Ticket } from '../lib/types';

interface TicketListProps {
  tickets: Ticket[];
  selectedId: string | null;
  loading: boolean;
  error: string | null;
  onSelect: (id: string) => void;
  onRefresh: () => void;
}

export function TicketList({
  tickets,
  selectedId,
  loading,
  error,
  onSelect,
  onRefresh,
}: TicketListProps) {
  return (
    <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-slate-900">
          工单列表
          <span className="ml-1 text-xs font-normal text-slate-500">
            （{tickets.length}）
          </span>
        </h2>
        <button
          type="button"
          onClick={onRefresh}
          disabled={loading}
          className="rounded-md border border-slate-200 px-2 py-1 text-xs text-slate-600 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {loading ? '加载中…' : '刷新'}
        </button>
      </div>

      {error ? (
        <p className="rounded-md bg-rose-50 px-3 py-2 text-xs text-rose-700">
          加载工单失败：{error}
        </p>
      ) : null}

      {!error && loading && tickets.length === 0 ? (
        <p className="px-1 py-4 text-xs text-slate-500">正在加载工单…</p>
      ) : null}

      {!error && !loading && tickets.length === 0 ? (
        <p className="px-1 py-4 text-xs text-slate-500">
          暂无工单，可在下方创建新工单。
        </p>
      ) : null}

      <ul className="space-y-2">
        {tickets.map((ticket) => {
          const selected = ticket.id === selectedId;
          return (
            <li key={ticket.id}>
              <button
                type="button"
                onClick={() => onSelect(ticket.id)}
                aria-current={selected}
                className={`w-full rounded-lg border px-3 py-2 text-left transition ${
                  selected
                    ? 'border-slate-900 bg-slate-900/5'
                    : 'border-slate-200 hover:border-slate-300 hover:bg-slate-50'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-xs text-slate-500">
                    {ticket.id}
                  </span>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${ticketStatusBadgeClass(
                      ticket.status,
                    )}`}
                  >
                    {ticketStatusLabel(ticket.status)}
                  </span>
                </div>
                <p className="mt-1 line-clamp-2 text-sm text-slate-800">
                  {summarize(ticket.message, 60)}
                </p>
                <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-slate-500">
                  <span className="rounded bg-slate-100 px-1.5 py-0.5 text-slate-600">
                    {deriveCategory(ticket.message)}
                  </span>
                  <span>{channelLabel(ticket.channel)}</span>
                  <span>更新于 {formatDateTime(ticket.updatedAt)}</span>
                </div>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
