import { useId } from 'react';
import {
  channelLabel,
  deriveCategory,
  formatDateTime,
  summarize,
  ticketStatusLabel,
} from '../lib/format';
import type { Ticket, TicketStatus } from '../lib/types';
import { Icon } from './Icons';
import { Alert, Badge, Button, Card, INPUT_CLASS, SELECT_CLASS, Skeleton } from './ui';
import type { BadgeTone } from './ui';

const STATUS_TONES: Record<TicketStatus, BadgeTone> = {
  new: 'neutral',
  in_progress: 'info',
  awaiting_approval: 'warning',
  closed: 'success',
  escalated: 'danger',
};

const STATUS_FILTER_OPTIONS: ReadonlyArray<{ value: TicketStatus | 'all'; label: string }> = [
  { value: 'all', label: '全部状态' },
  { value: 'new', label: 'new · 新建' },
  { value: 'in_progress', label: 'in_progress · 处理中' },
  { value: 'awaiting_approval', label: 'awaiting_approval · 待审批' },
  { value: 'closed', label: 'closed · 已关闭' },
  { value: 'escalated', label: 'escalated · 已升级' },
];

interface TicketListProps {
  tickets: Ticket[];
  totalCount: number;
  selectedId: string | null;
  loading: boolean;
  error: string | null;
  search: string;
  onSearchChange: (value: string) => void;
  statusFilter: TicketStatus | 'all';
  onStatusFilterChange: (value: TicketStatus | 'all') => void;
  onSelect: (id: string) => void;
  onRefresh: () => void;
}

export function TicketList({
  tickets,
  totalCount,
  selectedId,
  loading,
  error,
  search,
  onSearchChange,
  statusFilter,
  onStatusFilterChange,
  onSelect,
  onRefresh,
}: TicketListProps) {
  const searchId = useId();
  const statusId = useId();
  const hasFilter = search.trim() !== '' || statusFilter !== 'all';

  return (
    <Card
      title={
        <span className="inline-flex items-center gap-2">
          工单列表
          <Badge tone="neutral">{totalCount}</Badge>
        </span>
      }
      subtitle={hasFilter ? `筛选命中 ${tickets.length} 张工单` : '点击工单查看详情、运行与 Trace'}
      actions={
        <Button size="sm" variant="ghost" icon="refresh" onClick={onRefresh} disabled={loading}>
          {loading ? '刷新中' : '刷新'}
        </Button>
      }
      padding="none"
    >
      <div className="space-y-2.5 border-b border-gray-100 p-4">
        <div>
          <label htmlFor={searchId} className="sr-only">搜索工单</label>
          <div className="relative">
            <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-slate-400">
              <Icon name="search" size={16} />
            </span>
            <input
              id={searchId}
              type="search"
              value={search}
              onChange={(event) => onSearchChange(event.target.value)}
              placeholder="搜索 ID、摘要、工号或设备…"
              className={`${INPUT_CLASS} pl-9`}
            />
          </div>
        </div>
        <div>
          <label htmlFor={statusId} className="sr-only">按状态筛选工单</label>
          <select
            id={statusId}
            value={statusFilter}
            onChange={(event) => onStatusFilterChange(event.target.value as TicketStatus | 'all')}
            className={SELECT_CLASS}
          >
            {STATUS_FILTER_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="p-4 pt-3">
        {error ? (
          <Alert
            tone="error"
            title="加载工单失败"
            action={<Button size="sm" onClick={onRefresh}>重试</Button>}
          >
            {error}
          </Alert>
        ) : null}

        {loading && tickets.length === 0 && !error ? (
          <div className="space-y-2.5 py-1" role="status" aria-label="正在加载工单列表">
            <span className="sr-only">正在加载工单…</span>
            {Array.from({ length: 4 }, (_, index) => (
              <div key={index} className="rounded-lg border border-gray-200 p-3">
                <Skeleton className="h-4 w-2/5" />
                <Skeleton className="mt-2 h-4 w-full" />
                <Skeleton className="mt-2 h-3 w-3/5" />
              </div>
            ))}
          </div>
        ) : null}

        {!error && !loading && tickets.length === 0 ? (
          <p className="rounded-lg border border-dashed border-gray-300 px-3 py-6 text-center text-xs text-slate-500">
            {totalCount === 0
              ? '暂无工单，可通过下方「新建工单」创建第一张工单。'
              : '没有符合搜索或状态筛选条件的工单。'}
            {hasFilter && totalCount > 0 ? (
              <span className="mt-2 block">
                <button
                  type="button"
                  onClick={() => {
                    onSearchChange('');
                    onStatusFilterChange('all');
                  }}
                  className="rounded-lg px-2 py-1 font-medium text-blue-700 transition-all duration-200 hover:bg-blue-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2"
                >
                  清除筛选条件
                </button>
              </span>
            ) : null}
          </p>
        ) : null}

        {tickets.length > 0 ? (
          <ul className="max-h-[540px] space-y-2 overflow-y-auto pr-1" aria-label="工单列表">
            {tickets.map((ticket) => {
              const selected = ticket.id === selectedId;
              return (
                <li key={ticket.id}>
                  <button
                    type="button"
                    onClick={() => onSelect(ticket.id)}
                    aria-current={selected ? 'true' : undefined}
                    className={`w-full rounded-lg border px-3 py-2.5 text-left transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2 active:scale-[0.98] ${
                      selected
                        ? 'border-blue-500 bg-blue-50/60 ring-1 ring-blue-200'
                        : 'border-gray-200 bg-white hover:border-gray-300 hover:bg-gray-50'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-xs font-semibold text-gray-900">
                        {ticket.id}
                      </span>
                      <Badge tone={STATUS_TONES[ticket.status] ?? 'neutral'} dot>
                        {ticketStatusLabel(ticket.status)}
                      </Badge>
                    </div>
                    <p className="mt-1.5 line-clamp-2 text-sm leading-snug text-gray-800">
                      {summarize(ticket.message, 64)}
                    </p>
                    <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-slate-500">
                      <span className="rounded-md bg-slate-100 px-1.5 py-0.5 text-slate-600">
                        {deriveCategory(ticket.message)}
                      </span>
                      <span>{channelLabel(ticket.channel)}</span>
                      <span>·</span>
                      <span>{formatDateTime(ticket.updatedAt)}</span>
                    </div>
                  </button>
                </li>
              );
            })}
          </ul>
        ) : null}
      </div>
    </Card>
  );
}
