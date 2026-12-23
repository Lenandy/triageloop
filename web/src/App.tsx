import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ApprovalPanel } from './components/ApprovalPanel';
import { AuthBadge, AuthScreen } from './components/AuthScreen';
import { ConversationTimeline } from './components/ConversationTimeline';
import { EvidencePanel } from './components/EvidencePanel';
import { RunTraceViewer } from './components/RunTraceViewer';
import { TicketCreateForm } from './components/TicketCreateForm';
import { TicketList } from './components/TicketList';
import { TicketPanel } from './components/TicketPanel';
import { SupervisorChat } from './components/SupervisorChat';
import { TenantManagementPanel } from './components/TenantManagementPanel';
import {
  ApiError,
  fetchAuthMe,
  fetchHealth,
  getRun,
  logoutSession,
  getTicket,
  listTickets,
  toErrorMessage,
} from './lib/api';
import {
  UNAUTHORIZED_EVENT,
  clearCoreToken,
  readCoreToken,
} from './lib/auth';
import { isPlainObject, readString } from './lib/format';
import { subscribeTicketRun } from './lib/sse';
import { findPendingApprovalId, lastEventState } from './lib/trace';
import type {
  AgentRunResult,
  AuthMeResponse,
  AuthPrincipal,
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

type AuthStatus = 'checking' | 'login' | 'ready';

export function App() {
  const [authStatus, setAuthStatus] = useState<AuthStatus>('checking');
  const [authEnabled, setAuthEnabled] = useState(false);
  const [principal, setPrincipal] = useState<AuthPrincipal | null>(null);
  const [loginNotice, setLoginNotice] = useState<string | null>(null);
  const [showTenantManager, setShowTenantManager] = useState(false);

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

  const resetBusinessState = useCallback(() => {
    detailTokenRef.current += 1;
    selectedIdRef.current = null;
    setHealth('checking');
    setTickets([]);
    setListLoading(true);
    setListError(null);
    setSelectedId(null);
    setTicket(null);
    setTicketLoading(false);
    setTicketError(null);
    setRunning(false);
    setRunId(null);
    setLiveEvents([]);
    setResult(null);
    setTrace(null);
    setRunError(null);
    setRunNotice(null);
    setTraceRefreshing(false);
    setTraceError(null);
  }, []);

  const clearStoredSelection = useCallback(() => {
    try {
      window.sessionStorage.removeItem(STORAGE_KEY);
    } catch {
      // 忽略 sessionStorage 清理失败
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

  // 启动先查询 /auth/me：认证关闭直接进入本地模式；认证开启校验已有 token
  useEffect(() => {
    let cancelled = false;
    const hadToken = Boolean(readCoreToken());
    void (async () => {
      try {
        const me = await fetchAuthMe();
        if (cancelled) {
          return;
        }
        setAuthEnabled(me.authEnabled);
        setPrincipal(me.principal);
        setLoginNotice(null);
        setAuthStatus('ready');
      } catch (error) {
        if (cancelled) {
          return;
        }
        clearCoreToken();
        setPrincipal(null);
        setAuthEnabled(false);
        if (error instanceof ApiError && error.status === 401) {
          setLoginNotice(hadToken ? '登录已失效，请重新输入 Token' : null);
        } else {
          setLoginNotice(`认证状态检查失败：${toErrorMessage(error)}`);
        }
        setAuthStatus('login');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // 业务请求 / SSE 收到 401：清理 token 与业务状态并回到登录界面
  useEffect(() => {
    if (authStatus !== 'ready') {
      return;
    }
    const handleUnauthorized = (): void => {
      closeStream();
      clearCoreToken();
      clearStoredSelection();
      resetBusinessState();
      setPrincipal(null);
      setAuthEnabled(false);
      setShowTenantManager(false);
      setLoginNotice('登录已失效，请重新输入 Token');
      setAuthStatus('login');
    };
    window.addEventListener(UNAUTHORIZED_EVENT, handleUnauthorized);
    return () => {
      window.removeEventListener(UNAUTHORIZED_EVENT, handleUnauthorized);
    };
  }, [
    authStatus,
    clearStoredSelection,
    closeStream,
    resetBusinessState,
  ]);

  const handleLoginSuccess = useCallback(
    (me: AuthMeResponse) => {
      setAuthEnabled(me.authEnabled);
      setPrincipal(me.principal);
      setShowTenantManager(false);
      setLoginNotice(null);
      resetBusinessState();
      setAuthStatus('ready');
    },
    [resetBusinessState],
  );

  const handleLogout = useCallback(() => {
    void logoutSession();
    closeStream();
    clearCoreToken();
    clearStoredSelection();
    resetBusinessState();
    setPrincipal(null);
    setShowTenantManager(false);
    setAuthEnabled(false);
    setLoginNotice(null);
    setAuthStatus('login');
  }, [clearStoredSelection, closeStream, resetBusinessState]);

  // 首次进入已认证工作台：健康检查 + 工单列表 + 恢复上次选择（未认证时不执行）
  useEffect(() => {
    if (authStatus !== 'ready') {
      return;
    }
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
  }, [authStatus, checkHealth, loadTicketDetail, loadTickets]);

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

  if (authStatus === 'checking') {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 text-slate-900">
        <div className="rounded-xl border border-slate-200 bg-white px-6 py-5 text-center shadow-sm">
          <p className="text-sm font-medium">正在检查认证状态…</p>
          <p className="mt-1 text-xs text-slate-500">即将进入 TriageLoop 工作台</p>
        </div>
      </div>
    );
  }

  if (authStatus === 'login') {
    return (
      <AuthScreen notice={loginNotice} onSuccess={handleLoginSuccess} />
    );
  }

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
            {principal?.role === 'admin' ? (
              <button
                type="button"
                onClick={() => setShowTenantManager((value) => !value)}
                className="rounded-md border border-slate-200 px-2 py-1 text-slate-600 transition hover:bg-slate-50"
              >
                {showTenantManager ? '关闭租户管理' : '租户管理'}
              </button>
            ) : null}
            <AuthBadge
              authEnabled={authEnabled}
              principal={principal}
              onLogout={handleLogout}
            />
          </div>
        </div>
      </header>

      {showTenantManager ? (
        <div className="mx-auto max-w-7xl px-4 pt-4">
          <TenantManagementPanel
            onClose={() => setShowTenantManager(false)}
          />
        </div>
      ) : null}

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
