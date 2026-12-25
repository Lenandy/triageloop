import {
  agentStateZh,
  channelLabel,
  formatDateTime,
  outcomeLabel,
  ticketStatusLabel,
} from '../lib/format';
import { buildHash } from '../lib/router';
import type { AgentOutcome, AgentRunResult, AgentState, RunOutcomeSummary, Ticket, TicketStatus } from '../lib/types';
import { Icon } from './Icons';
import { Alert, Badge, Button, Card, Spinner } from './ui';
import type { BadgeTone } from './ui';

const TICKET_STATUS_TONE: Record<TicketStatus, BadgeTone> = {
  new: 'neutral',
  in_progress: 'info',
  awaiting_approval: 'warning',
  closed: 'success',
  escalated: 'danger',
};

interface TicketPanelProps {
  ticket: Ticket | null;
  selectedTicketId?: string | null;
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

function resolveOutcome(result: AgentRunResult | null, currentState: AgentState | undefined): RunOutcomeSummary | AgentOutcome | undefined {
  if (result) {
    return result.outcome;
  }
  if (currentState === 'Closed') return 'resolved';
  if (currentState === 'Escalated') return 'escalate';
  if (currentState === 'AwaitApproval') return 'awaiting_approval';
  return undefined;
}

export function TicketPanel({
  ticket,
  selectedTicketId,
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
      <Card title="工单详情" subtitle="选择左侧工单查看运行、证据与审批 Gate">
        {selectedTicketId ? (
          <p className="mb-3 font-mono text-xs text-slate-500">请求工单 ID：{selectedTicketId}</p>
        ) : null}
        {loading ? (
          <p className="flex items-center gap-2 py-4 text-sm text-slate-500" role="status">
            <Spinner size={16} className="text-blue-600" />
            正在加载工单详情…
          </p>
        ) : error ? (
          <Alert
            tone="error"
            title="加载工单详情失败"
            action={<Button size="sm" onClick={onRefresh}>重试</Button>}
          >
            {error}
          </Alert>
        ) : (
          <div className="rounded-lg border border-dashed border-gray-300 bg-slate-50/50 px-4 py-10 text-center">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-blue-50 text-blue-600">
              <Icon name="workbench" size={24} />
            </div>
            <p className="mt-3 text-sm font-semibold text-gray-900">尚未选择工单</p>
            <p className="mt-1 text-xs text-slate-500">
              从左侧列表选择一张工单，或在「新建工单」中提交新的 IT 请求。
            </p>
          </div>
        )}
      </Card>
    );
  }

  const outcome = resolveOutcome(result, currentState);
  const effectiveRunId = result?.runId ?? runId ?? null;

  return (
    <Card
      title={
        <span className="inline-flex flex-wrap items-center gap-2">
          <span>工单详情</span>
          <span className="font-mono text-sm font-semibold text-blue-700">{ticket.id}</span>
          <Badge tone={TICKET_STATUS_TONE[ticket.status] ?? 'neutral'} dot>
            {ticketStatusLabel(ticket.status)}
          </Badge>
        </span>
      }
      subtitle={`渠道：${channelLabel(ticket.channel)} · 创建：${formatDateTime(ticket.createdAt)} · 更新：${formatDateTime(ticket.updatedAt)}`}
      actions={
        <>
          <Button size="sm" onClick={onRefresh} disabled={loading || running}>
            刷新详情
          </Button>
          {running ? (
            <Button size="sm" variant="dangerOutline" icon="stop" onClick={onStop}>
              停止监听
            </Button>
          ) : null}
          <Button
            size="sm"
            variant="primary"
            icon="play"
            onClick={onRun}
            disabled={running}
          >
            {running ? '运行中…' : '运行工单'}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="rounded-lg border border-gray-200 bg-slate-50/70 p-4">
          <p className="whitespace-pre-wrap text-sm leading-relaxed text-gray-900">{ticket.message}</p>
          <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 text-xs text-slate-600 sm:grid-cols-4">
            <div>
              <dt className="text-slate-400">工号</dt>
              <dd className="mt-0.5 font-mono font-medium text-gray-800">{ticket.userId ?? '—'}</dd>
            </div>
            <div>
              <dt className="text-slate-400">设备</dt>
              <dd className="mt-0.5 font-mono font-medium text-gray-800">{ticket.deviceId ?? '—'}</dd>
            </div>
            <div>
              <dt className="text-slate-400">渠道</dt>
              <dd className="mt-0.5 font-medium text-gray-800">{channelLabel(ticket.channel)}</dd>
            </div>
            <div>
              <dt className="text-slate-400">Schema</dt>
              <dd className="mt-0.5 font-mono font-medium text-gray-800">v{ticket.schemaVersion}</dd>
            </div>
          </dl>
        </div>

        {/* 运行状态条 */}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border border-gray-200 bg-white px-3.5 py-2.5 text-xs">
          <span className="flex items-center gap-2 text-slate-500">
            {running ? <Spinner size={14} className="text-blue-600" /> : <Icon name="runs" size={14} className="text-slate-400" />}
            运行阶段
          </span>
          <Badge tone={currentState ? (currentState === 'Closed' ? 'success' : currentState === 'Escalated' ? 'danger' : currentState === 'AwaitApproval' ? 'warning' : 'info') : 'neutral'} dot>
            {currentState ? `${agentStateZh(currentState)}（${currentState}）` : '尚未运行'}
          </Badge>
          {running ? (
            <span className="text-slate-600" role="status" aria-live="polite">
              正在接收实时事件：已收 <strong className="font-semibold text-gray-900">{liveEventCount}</strong> 条
            </span>
          ) : null}
          {outcome ? (
            <Badge tone={outcome === 'resolved' ? 'success' : outcome === 'escalate' ? 'danger' : 'warning'}>
              结果：{outcomeLabel(outcome)}
            </Badge>
          ) : null}
          {effectiveRunId ? (
            <a
              href={buildHash(`/runs/${encodeURIComponent(effectiveRunId)}`)}
              className="ml-auto inline-flex items-center gap-1 font-mono text-xs font-medium text-blue-700 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2"
              title="在运行历史页面查看该 Run"
            >
              runId: {effectiveRunId.slice(0, 10)}…
              <Icon name="external" size={12} />
            </a>
          ) : null}
        </div>

        {runError ? <Alert tone="error" title="本次运行未正常完成" live>{runError}</Alert> : null}
        {notice ? <Alert tone="info" live>{notice}</Alert> : null}

        <div>
          <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">处理备注（{ticket.notes.length}）</h3>
          {ticket.notes.length > 0 ? (
            <ul className="mt-2 space-y-1.5">
              {ticket.notes.map((note, index) => (
                <li
                  key={`${ticket.id}-note-${index}`}
                  className="rounded-lg border border-gray-100 bg-slate-50 px-3 py-2 text-xs leading-relaxed text-slate-700"
                >
                  {note}
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-1.5 text-xs text-slate-400">暂无处理备注。运行工单后，诊断、审批与升级结论会记录在这里。</p>
          )}
        </div>
      </div>
    </Card>
  );
}
