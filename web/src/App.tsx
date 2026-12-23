import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ApprovalPanel } from './components/ApprovalPanel';
import { ConversationTimeline } from './components/ConversationTimeline';
import { EvidencePanel } from './components/EvidencePanel';
import { RunTraceViewer } from './components/RunTraceViewer';
import { TicketCreateForm } from './components/TicketCreateForm';
import { TicketList } from './components/TicketList';
import { TicketPanel } from './components/TicketPanel';
import { SupervisorChat } from './components/SupervisorChat';
import {
  fetchHealth,
  getRun,
  getTicket,
  listTickets,
  toErrorMessage,
} from './lib/api';
import { isPlainObject, readString } from './lib/format';
import { subscribeTicketRun } from './lib/sse';
import { findPendingApprovalId, lastEventState } from './lib/trace';
import type {
  AgentRunResult,
  RunTrace,
  Ticket,
  TraceEvent,
} from './lib/types';

const STORAGE_KEY = 'triageloop.workbench.selection';

interface StoredSelection {
  ticketId: string;
  runId?: string;
}

type TabKey = 'timeline' | 'evidence' | 'trace';

const TABS: ReadonlyArray<{ key: TabKey; label: string }> = [
  { key: 'timeline', label: '对话 / 时间线' },
  { key: 'evidence', label: '证据引用' },
  { key: 'trace', label: 'RunTrace' },
];

type HealthState = 'checking' | 'ok' | 'down';

function healthBadgeClass(value: HealthState): string {
  switch (value) {
    case 'ok':
      return 'bg-emerald-100 text-emerald-700';
    case 'down':
      return 'bg-rose-100 text-rose-700';
    default:
      return 'bg-slate-100 text-slate-600';
  }
}

function healthLabel(value: HealthState): string {
  switch (value) {
    case 'ok':
      return 'API 在线';
    case 'down':
      return 'API 不可用';
    default:
      return '检查 API…';
  }
}

function readStoredSelection(): StoredSelection | null {
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return null;
    }
    const parsed: unknown = JSON.parse(raw);
    if (!isPlainObject(parsed)) {
      return null;
    }
    const ticketId = readString(parsed, 'ticketId');
    if (!ticketId) {
      return null;
    }
    const runId = readString(parsed, 'runId');
    return runId ? { ticketId, runId } : { ticketId };
  } catch {
    return null;
  }
}

export function App() {
  const [health, setHealth] = useState<HealthState>('checking');
  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [listLoading, setListLoading] = useState(true);
  const [listError, setListError] = useState<string | null>(null);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [ticket, setTicket] = useState<Ticket | null>(null);
  const [ticketLoading, setTicketLoading] = useState(false);
  const [ticketError, setTicketError] = useState<string | null>(null);

  const [running, setRunning] = useState(false);
  const [runId, setRunId] = useState<string | null>(null);
  const [liveEvents, setLiveEvents] = useState<TraceEvent[]>([]);
  const [result, setResult] = useState<AgentRunResult | null>(null);
  const [trace, setTrace] = useState<RunTrace | null>(null);
  const [runError, setRunError] = useState<string | null>(null);
  const [runNotice, setRunNotice] = useState<string | null>(null);
  const [traceRefreshing, setTraceRefreshing] = useState(false);
  const [traceError, setTraceError] = useState<string | null>(null);

  const [tab, setTab] = useState<TabKey>('timeline');

  const streamCloseRef = useRef<(() => void) | null>(null);
  const selectedIdRef = useRef<string | null>(null);
  const detailTokenRef = useRef(0);

  const closeStream = useCallback(() => {
    const close = streamCloseRef.current;
    streamCloseRef.current = null;
    if (close) {
      close();
    }
  }, []);

  const loadTickets = useCallback(async (): Promise<Ticket[]> => {
    setListLoading(true);
    setListError(null);
    try {
      const list = await listTickets();
      setTickets(list);
      return list;
    } catch (error) {
      setListError(toErrorMessage(error));
      return [];
    } finally {
      setListLoading(false);
    }
  }, []);

  const loadTicketDetail = useCallback(async (id: string) => {
    detailTokenRef.current += 1;
    const token = detailTokenRef.current;
    setTicketLoading(true);
    setTicketError(null);
    try {
      const data = await getTicket(id);
      if (detailTokenRef.current !== token) {
        return;
      }
      setTicket(data);
    } catch (error) {
      if (detailTokenRef.current !== token) {
        return;
      }
      setTicket(null);
      setTicketError(toErrorMessage(error));
    } finally {
      if (detailTokenRef.current === token) {
        setTicketLoading(false);
      }
    }
  }, []);

  const selectTicket = useCallback(
    (id: string) => {
      closeStream();
      selectedIdRef.current = id;
      setSelectedId(id);
      setRunning(false);
      setTicket(null);
      setRunId(null);
      setLiveEvents([]);
      setResult(null);
      setTrace(null);
      setRunError(null);
      setRunNotice(null);
      setTraceError(null);
      void loadTicketDetail(id);
    },
    [closeStream, loadTicketDetail],
  );

  const startRun = useCallback(() => {
    const ticketId = selectedId;
    if (!ticketId) {
      return;
    }
    if (streamCloseRef.current) {
      // 不允许并发多个流
      return;
    }
    setRunning(true);
    setRunError(null);
    setRunNotice(null);
    setResult(null);
    setTrace(null);
    setTraceError(null);
    setRunId(null);
    setLiveEvents([]);

    const close = subscribeTicketRun(ticketId, {
      onRunStarted: (payload) => {
        setRunId(payload.runId);
      },
      onTrace: (notification) => {
        setLiveEvents((previous) =>
          previous.some((event) => event.seq === notification.event.seq)
            ? previous
            : [...previous, notification.event],
        );
      },
      onResult: (runResult) => {
        closeStream();
        setRunning(false);
        setRunId(runResult.runId);
        setResult(runResult);
        setTrace(runResult.trace);
        setLiveEvents([]);
        void loadTickets();
        if (selectedIdRef.current === runResult.ticketId) {
          void loadTicketDetail(runResult.ticketId);
        }
      },
      onRunError: (error) => {
        closeStream();
        setRunning(false);
        setRunError(`运行失败（HTTP ${error.statusCode}）：${error.message}`);
        void loadTickets();
        if (selectedIdRef.current === ticketId) {
          void loadTicketDetail(ticketId);
        }
      },
      onStreamError: (message) => {
        closeStream();
        setRunning(false);
        setRunError(message);
      },
    });

    streamCloseRef.current = close;
  }, [closeStream, loadTicketDetail, loadTickets, selectedId]);

  const stopRun = useCallback(() => {
    closeStream();
    setRunning(false);
    setRunNotice('已停止监听（后端运行可能仍在继续，可稍后刷新 Trace）');
  }, [closeStream]);

  const handleResumed = useCallback(
    (runResult: AgentRunResult) => {
      setResult(runResult);
      setTrace(runResult.trace);
      setRunId(runResult.runId);
      setLiveEvents([]);
      setRunError(null);
      setRunNotice(null);
      void loadTickets();
      if (selectedIdRef.current === runResult.ticketId) {
        void loadTicketDetail(runResult.ticketId);
      }
    },
    [loadTicketDetail, loadTickets],
  );

  const refreshTrace = useCallback(async () => {
    if (!runId) {
      return;
    }
    setTraceRefreshing(true);
    setTraceError(null);
    try {
      const next = await getRun(runId);
      setTrace(next);
      setResult((previous) =>
        previous ? { ...previous, trace: next } : previous,
      );
    } catch (error) {
      setTraceError(toErrorMessage(error));
    } finally {
      setTraceRefreshing(false);
    }
  }, [runId]);

  const checkHealth = useCallback(async () => {
    try {
      await fetchHealth();
      setHealth('ok');
    } catch {
      setHealth('down');
    }
  }, []);

  // 首次加载：健康检查 + 工单列表 + 恢复上次选择
  useEffect(() => {
    void checkHealth();
    void (async () => {
      const list = await loadTickets();
      const stored = readStoredSelection();
      if (!stored || !list.some((item) => item.id === stored.ticketId)) {
        return;
      }
      selectedIdRef.current = stored.ticketId;
      setSelectedId(stored.ticketId);
      void loadTicketDetail(stored.ticketId);
      if (stored.runId) {
        try {
          const restored = await getRun(stored.runId);
          setRunId(stored.runId);
          setTrace(restored);
        } catch {
          // Trace 已被清理时忽略
        }
      }
    })();
  }, [checkHealth, loadTicketDetail, loadTickets]);

  // 组件卸载时关闭流
  useEffect(
    () => () => {
      closeStream();
    },
    [closeStream],
  );

  // 记录当前选择，便于刷新后恢复
  useEffect(() => {
    try {
      if (!selectedId) {
        window.sessionStorage.removeItem(STORAGE_KEY);
        return;
      }
      const payload: StoredSelection = {
        ticketId: selectedId,
        ...(runId ? { runId } : {}),
      };
      window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // 忽略 sessionStorage 写入失败
    }
  }, [selectedId, runId]);

  const events = useMemo<TraceEvent[]>(
    () => result?.trace.events ?? trace?.events ?? liveEvents,
    [result, trace, liveEvents],
  );

  const currentState = useMemo(() => lastEventState(events), [events]);

  const pendingApprovalId = useMemo(() => {
    if (result) {
      return result.outcome === 'awaiting_approval'
        ? result.pendingApprovalId
        : undefined;
    }
    return trace ? findPendingApprovalId(trace.events) : undefined;
  }, [result, trace]);

  const pendingRunId = result?.runId ?? trace?.runId ?? runId;

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-2 px-4 py-3">
          <div>
            <h1 className="text-base font-semibold">TriageLoop 工作台</h1>
            <p className="text-xs text-slate-500">
              工单运行、证据引用、审批 Gate 与 RunTrace 查看
            </p>
          </div>
          <div className="flex items-center gap-2 text-xs">
            <span
              className={`rounded-full px-2 py-0.5 font-medium ${healthBadgeClass(
                health,
              )}`}
            >
              {healthLabel(health)}
            </span>
            <button
              type="button"
              onClick={() => void checkHealth()}
              className="rounded-md border border-slate-200 px-2 py-1 text-slate-600 transition hover:bg-slate-50"
            >
              检查连接
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto grid max-w-7xl grid-cols-1 gap-4 px-4 py-4 lg:grid-cols-[320px_minmax(0,1fr)]">
        <aside className="space-y-4">
          <TicketList
            tickets={tickets}
            selectedId={selectedId}
            loading={listLoading}
            error={listError}
            onSelect={selectTicket}
            onRefresh={() => void loadTickets()}
          />
          <TicketCreateForm
            onCreated={(created) => {
              void loadTickets();
              selectTicket(created.id);
            }}
          />
        </aside>

        <section className="min-w-0 space-y-4">
          <SupervisorChat />
          <TicketPanel
            ticket={ticket}
            loading={ticketLoading}
            error={ticketError}
            running={running}
            runId={runId}
            liveEventCount={liveEvents.length}
            currentState={currentState}
            result={result}
            runError={runError}
            notice={runNotice}
            onRun={startRun}
            onStop={stopRun}
            onRefresh={() => {
              if (selectedId) {
                void loadTicketDetail(selectedId);
              }
            }}
          />

          {pendingApprovalId && pendingRunId ? (
            <ApprovalPanel
              key={pendingApprovalId}
              approvalId={pendingApprovalId}
              runId={pendingRunId}
              onResumed={handleResumed}
            />
          ) : null}

          <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
            <div
              className="mb-3 flex flex-wrap gap-1 border-b border-slate-100 pb-2"
              role="tablist"
            >
              {TABS.map((item) => (
                <button
                  key={item.key}
                  type="button"
                  role="tab"
                  aria-selected={tab === item.key}
                  onClick={() => setTab(item.key)}
                  className={`rounded-md px-3 py-1.5 text-xs font-medium transition ${
                    tab === item.key
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>

            {tab === 'timeline' ? (
              <ConversationTimeline
                ticket={ticket}
                events={events}
                result={result}
                running={running}
              />
            ) : null}

            {tab === 'evidence' ? <EvidencePanel events={events} /> : null}

            {tab === 'trace' ? (
              <RunTraceViewer
                trace={trace}
                liveEvents={liveEvents}
                result={result}
                running={running}
                onRefresh={() => void refreshTrace()}
                refreshing={traceRefreshing}
                refreshError={traceError}
              />
            ) : null}
          </div>
        </section>
      </main>
    </div>
  );
}

export default App;
