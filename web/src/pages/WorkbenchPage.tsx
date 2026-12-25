import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ApprovalPanel } from '../components/ApprovalPanel';
import { ConversationTimeline } from '../components/ConversationTimeline';
import { EvidencePanel } from '../components/EvidencePanel';
import { Icon } from '../components/Icons';
import { RunTraceViewer } from '../components/RunTraceViewer';
import { TicketCreateForm } from '../components/TicketCreateForm';
import { TicketList } from '../components/TicketList';
import { TicketPanel } from '../components/TicketPanel';
import { Button, Card, LinkButton, LoadingBlock, Tabs } from '../components/ui';
import {
  getRun,
  getTicket,
  listTickets,
  toErrorMessage,
} from '../lib/api';
import { notifyApprovalsChanged } from '../lib/events';
import { buildHash, normalizeHashTarget, parseHashRoute, replaceRoute, useHashRoute } from '../lib/router';
import { clearStoredSelection, readStoredSelection, writeStoredSelection } from '../lib/storage';
import { subscribeTicketRun } from '../lib/sse';
import { collectEvidence, findPendingApprovalId, lastEventState } from '../lib/trace';
import type {
  AgentRunResult,
  AuthPrincipal,
  RunTrace,
  Ticket,
  TicketStatus,
  TraceEvent,
} from '../lib/types';

type TabKey = 'timeline' | 'evidence' | 'trace';

const VALID_TICKET_STATUSES: ReadonlySet<string> = new Set([
  'new',
  'in_progress',
  'awaiting_approval',
  'closed',
  'escalated',
]);

function parseTab(value: string | null): TabKey | null {
  if (value === 'timeline' || value === 'evidence' || value === 'trace') {
    return value;
  }
  return null;
}

function parseStatus(value: string | null): TicketStatus | 'all' {
  if (value && VALID_TICKET_STATUSES.has(value)) {
    return value as TicketStatus;
  }
  return 'all';
}

interface WorkbenchPageProps {
  principal: AuthPrincipal | null;
}

export function WorkbenchPage({ principal }: WorkbenchPageProps) {
  const route = useHashRoute();
  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [listLoading, setListLoading] = useState(true);
  const [listError, setListError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<TicketStatus | 'all'>(() =>
    parseStatus(parseHashRoute(window.location.hash).query.get('status')),
  );
  const [showCreate, setShowCreate] = useState<boolean>(() =>
    parseHashRoute(window.location.hash).query.get('create') === '1',
  );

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
  const [traceLoading, setTraceLoading] = useState(false);
  const [traceRefreshing, setTraceRefreshing] = useState(false);
  const [traceError, setTraceError] = useState<string | null>(null);

  const [tab, setTab] = useState<TabKey>(() => {
    const initial = parseHashRoute(window.location.hash).query;
    return parseTab(initial.get('tab')) ?? (initial.get('run') ? 'trace' : 'timeline');
  });

  const streamCloseRef = useRef<(() => void) | null>(null);
  const selectedIdRef = useRef<string | null>(null);
  const runIdRef = useRef<string | null>(null);
  const tabRef = useRef<TabKey>(tab);
  const detailTokenRef = useRef(0);
  const traceTokenRef = useRef(0);
  const streamSessionRef = useRef(0);
  const listRequestRef = useRef(0);
  const lastSyncedHashRef = useRef<string>(window.location.hash);

  const closeStream = useCallback(() => {
    const close = streamCloseRef.current;
    streamCloseRef.current = null;
    if (close) {
      close();
    }
  }, []);

  // 卸载时关闭 SSE 流并使所有异步回调失效
  useEffect(
    () => () => {
      streamSessionRef.current += 1;
      detailTokenRef.current += 1;
      traceTokenRef.current += 1;
      closeStream();
    },
    [closeStream],
  );

  const syncUrl = useCallback(
    (next: { ticketId: string | null; runId: string | null; tab?: TabKey }) => {
      const effectiveTab = next.tab ?? tabRef.current;
      const target = buildHash('/workbench', {
        ticket: next.ticketId ?? undefined,
        run: next.runId ?? undefined,
        tab: effectiveTab !== 'timeline' ? effectiveTab : undefined,
      });
      const normalized = normalizeHashTarget(target);
      if (window.location.hash !== normalized) {
        lastSyncedHashRef.current = normalized;
        replaceRoute(normalized);
      }
    },
    [],
  );

  const handleTabChange = useCallback(
    (next: TabKey) => {
      tabRef.current = next;
      setTab(next);
      syncUrl({ ticketId: selectedIdRef.current, runId: runIdRef.current, tab: next });
    },
    [syncUrl],
  );

  const loadTickets = useCallback(async (): Promise<Ticket[]> => {
    listRequestRef.current += 1;
    const requestId = listRequestRef.current;
    setListLoading(true);
    setListError(null);
    try {
      const list = await listTickets();
      if (listRequestRef.current === requestId) {
        setTickets(list);
      }
      return list;
    } catch (error) {
      if (listRequestRef.current === requestId) {
        setListError(toErrorMessage(error));
      }
      return [];
    } finally {
      if (listRequestRef.current === requestId) {
        setListLoading(false);
      }
    }
  }, []);

  const loadTicketDetail = useCallback(async (id: string) => {
    detailTokenRef.current += 1;
    const token = detailTokenRef.current;
    setTicketLoading(true);
    setTicketError(null);
    try {
      const data = await getTicket(id);
      if (detailTokenRef.current !== token || selectedIdRef.current !== id) {
        return;
      }
      setTicket(data);
    } catch (error) {
      if (detailTokenRef.current !== token || selectedIdRef.current !== id) {
        return;
      }
      setTicket(null);
      setTicketError(toErrorMessage(error));
    } finally {
      if (detailTokenRef.current === token && selectedIdRef.current === id) {
        setTicketLoading(false);
      }
    }
  }, []);

  const loadTraceByRunId = useCallback(
    async (targetRunId: string, options?: { quiet?: boolean }) => {
      traceTokenRef.current += 1;
      const token = traceTokenRef.current;
      setTraceLoading(true);
      setTraceError(null);
      try {
        const restored = await getRun(targetRunId);
        if (traceTokenRef.current !== token) {
          return;
        }
        setTrace(restored);
        setResult(null);
        setRunId(restored.runId);
        runIdRef.current = restored.runId;
        if (options?.quiet !== true) {
          tabRef.current = 'trace';
          setTab('trace');
        }
      } catch (error) {
        if (traceTokenRef.current !== token) {
          return;
        }
        setTraceError(toErrorMessage(error));
        if (options?.quiet !== true) {
          tabRef.current = 'trace';
          setTab('trace');
        }
      } finally {
        if (traceTokenRef.current === token) {
          setTraceLoading(false);
        }
      }
    },
    [],
  );

  const selectTicket = useCallback(
    (
      id: string,
      options?: { runId?: string | null; syncUrl?: boolean; switchToTrace?: boolean },
    ) => {
      streamSessionRef.current += 1;
      traceTokenRef.current += 1;
      closeStream();
      selectedIdRef.current = id;
      runIdRef.current = options?.runId ?? null;
      setSelectedId(id);
      setRunning(false);
      setTicket(null);
      setRunId(options?.runId ?? null);
      setLiveEvents([]);
      setResult(null);
      setTrace(null);
      setRunError(null);
      setRunNotice(null);
      setTraceError(null);
      setTraceLoading(false);
      void loadTicketDetail(id);
      if (options?.runId) {
        void loadTraceByRunId(options.runId, { quiet: !options.switchToTrace });
      }
      if (options?.syncUrl !== false) {
        syncUrl({ ticketId: id, runId: options?.runId ?? null });
      }
    },
    [closeStream, loadTicketDetail, loadTraceByRunId, syncUrl],
  );

  const clearSelection = useCallback(
    (options?: { syncUrl?: boolean }) => {
      streamSessionRef.current += 1;
      detailTokenRef.current += 1;
      traceTokenRef.current += 1;
      closeStream();
      selectedIdRef.current = null;
      runIdRef.current = null;
      setSelectedId(null);
      setRunning(false);
      setTicket(null);
      setTicketLoading(false);
      setTicketError(null);
      setRunId(null);
      setLiveEvents([]);
      setResult(null);
      setTrace(null);
      setRunError(null);
      setRunNotice(null);
      setTraceLoading(false);
      setTraceError(null);
      clearStoredSelection();
      if (options?.syncUrl !== false) {
        syncUrl({ ticketId: null, runId: null });
      }
    },
    [closeStream, syncUrl],
  );

  // 首次进入工作台：加载列表 + 恢复 URL 深链优先，其次 sessionStorage 选择
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const initialRoute = parseHashRoute(window.location.hash);
      const urlTicket = initialRoute.query.get('ticket');
      const urlRun = initialRoute.query.get('run');
      const list = await loadTickets();
      if (cancelled) {
        return;
      }
      if (urlTicket) {
        selectedIdRef.current = urlTicket;
        runIdRef.current = urlRun;
        setSelectedId(urlTicket);
        setRunId(urlRun);
        void loadTicketDetail(urlTicket);
        if (urlRun) {
          void loadTraceByRunId(urlRun, { quiet: true });
        }
        return;
      }
      const stored = readStoredSelection();
      if (!stored || !list.some((item) => item.id === stored.ticketId)) {
        return;
      }
      selectedIdRef.current = stored.ticketId;
      runIdRef.current = stored.runId ?? null;
      setSelectedId(stored.ticketId);
      setRunId(stored.runId ?? null);
      void loadTicketDetail(stored.ticketId);
      if (stored.runId) {
        void loadTraceByRunId(stored.runId, { quiet: true });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [loadTicketDetail, loadTickets, loadTraceByRunId]);

  // 外部 URL 变化（浏览器前进/后退、其他页面深链跳转）→ 同步到工作台内部状态
  useEffect(() => {
    if (route.raw === lastSyncedHashRef.current) {
      return;
    }
    lastSyncedHashRef.current = route.raw;
    const current = parseHashRoute(route.raw);
    if (current.path !== '/workbench') {
      return;
    }
    const urlTicket = current.query.get('ticket');
    const urlRun = current.query.get('run');
    const urlTab = parseTab(current.query.get('tab'));
    if (current.query.has('status')) {
      setStatusFilter(parseStatus(current.query.get('status')));
    }
    if (current.query.get('create') === '1') {
      setShowCreate(true);
    }

    if (urlTicket) {
      if (urlTicket !== selectedIdRef.current) {
        const nextTab = urlTab ?? (urlRun ? 'trace' : 'timeline');
        tabRef.current = nextTab;
        setTab(nextTab);
        selectTicket(urlTicket, { runId: urlRun, syncUrl: false, switchToTrace: Boolean(urlRun && !urlTab) });
      } else if (urlRun && urlRun !== runIdRef.current) {
        void loadTraceByRunId(urlRun, { quiet: !urlTab });
        if (urlTab) {
          tabRef.current = urlTab;
          setTab(urlTab);
        }
      } else if (urlTab && urlTab !== tabRef.current) {
        tabRef.current = urlTab;
        setTab(urlTab);
      }
    } else if (selectedIdRef.current !== null) {
      clearSelection({ syncUrl: false });
    }
  }, [route.raw, clearSelection, loadTraceByRunId, selectTicket]);

  // 记录当前选择到 sessionStorage（与原有行为兼容）
  useEffect(() => {
    if (!selectedId) {
      writeStoredSelection(null);
      return;
    }
    writeStoredSelection({
      ticketId: selectedId,
      ...(runId ? { runId } : {}),
    });
  }, [selectedId, runId]);

  const startRun = useCallback(() => {
    const ticketId = selectedId;
    if (!ticketId || running || streamCloseRef.current) {
      return;
    }
    streamSessionRef.current += 1;
    const session = streamSessionRef.current;
    const isCurrent = () =>
      streamSessionRef.current === session && selectedIdRef.current === ticketId;

    setRunning(true);
    setRunError(null);
    setRunNotice(null);
    setResult(null);
    setTrace(null);
    setTraceError(null);
    setRunId(null);
    runIdRef.current = null;
    setLiveEvents([]);

    const close = subscribeTicketRun(ticketId, {
      onRunStarted: (payload) => {
        if (!isCurrent()) {
          return;
        }
        setRunId(payload.runId);
        runIdRef.current = payload.runId;
      },
      onTrace: (notification) => {
        if (!isCurrent()) {
          return;
        }
        setLiveEvents((previous) =>
          previous.some((event) => event.seq === notification.event.seq)
            ? previous
            : [...previous, notification.event],
        );
      },
      onResult: (runResult) => {
        closeStream();
        if (!isCurrent()) {
          return;
        }
        setRunning(false);
        setRunId(runResult.runId);
        runIdRef.current = runResult.runId;
        setResult(runResult);
        setTrace(runResult.trace);
        setLiveEvents([]);
        notifyApprovalsChanged();
        void loadTickets();
        if (selectedIdRef.current === runResult.ticketId) {
          void loadTicketDetail(runResult.ticketId);
        }
        syncUrl({ ticketId: runResult.ticketId, runId: runResult.runId });
      },
      onRunError: (error) => {
        closeStream();
        if (!isCurrent()) {
          return;
        }
        setRunning(false);
        setRunError(`运行失败（HTTP ${error.statusCode}）：${error.message}`);
        notifyApprovalsChanged();
        void loadTickets();
        if (selectedIdRef.current === ticketId) {
          void loadTicketDetail(ticketId);
        }
      },
      onStreamError: (message) => {
        closeStream();
        if (!isCurrent()) {
          return;
        }
        setRunning(false);
        setRunError(message);
      },
    });

    streamCloseRef.current = close;
  }, [closeStream, loadTicketDetail, loadTickets, running, selectedId, syncUrl]);

  const stopRun = useCallback(() => {
    streamSessionRef.current += 1;
    closeStream();
    setRunning(false);
    setRunNotice('已停止监听（后端运行可能仍在继续，可稍后刷新 Trace）');
  }, [closeStream]);

  const handleResumed = useCallback(
    (runResult: AgentRunResult) => {
      setResult(runResult);
      setTrace(runResult.trace);
      setRunId(runResult.runId);
      runIdRef.current = runResult.runId;
      setLiveEvents([]);
      setRunError(null);
      setRunNotice(null);
      notifyApprovalsChanged();
      void loadTickets();
      if (selectedIdRef.current === runResult.ticketId) {
        void loadTicketDetail(runResult.ticketId);
      }
      syncUrl({ ticketId: runResult.ticketId, runId: runResult.runId });
    },
    [loadTicketDetail, loadTickets, syncUrl],
  );

  const refreshTrace = useCallback(async () => {
    const targetRunId = runId ?? trace?.runId ?? result?.runId;
    if (!targetRunId) {
      return;
    }
    traceTokenRef.current += 1;
    const token = traceTokenRef.current;
    setTraceRefreshing(true);
    setTraceError(null);
    try {
      const next = await getRun(targetRunId);
      if (traceTokenRef.current !== token) {
        return;
      }
      setTrace(next);
      setResult((previous) => (previous ? { ...previous, trace: next } : previous));
    } catch (error) {
      if (traceTokenRef.current !== token) {
        return;
      }
      setTraceError(toErrorMessage(error));
    } finally {
      if (traceTokenRef.current === token) {
        setTraceRefreshing(false);
      }
    }
  }, [result?.runId, runId, trace?.runId]);

  const filteredTickets = useMemo(() => {
    const keyword = search.trim().toLowerCase();
    return tickets.filter((item) => {
      if (statusFilter !== 'all' && item.status !== statusFilter) {
        return false;
      }
      if (!keyword) {
        return true;
      }
      const haystack = `${item.id} ${item.message} ${item.userId ?? ''} ${item.deviceId ?? ''}`.toLowerCase();
      return haystack.includes(keyword);
    });
  }, [tickets, search, statusFilter]);

  const events = useMemo<TraceEvent[]>(
    () => (running ? (liveEvents.length > 0 ? liveEvents : (trace?.events ?? [])) : result?.trace.events ?? trace?.events ?? liveEvents),
    [running, result, trace, liveEvents],
  );

  const currentState = useMemo(() => lastEventState(events), [events]);

  const pendingApprovalId = useMemo(() => {
    if (result) {
      return result.outcome === 'awaiting_approval'
        ? result.pendingApprovalId
        : undefined;
    }
    if (trace) {
      return findPendingApprovalId(trace.events);
    }
    return undefined;
  }, [result, trace]);

  const pendingRunId = result?.runId ?? trace?.runId ?? runId;
  const evidenceCount = useMemo(() => collectEvidence(events).items.length, [events]);

  const assistantPrompt = ticket
    ? `请帮我只读分析工单 ${ticket.id}（${ticket.message.slice(0, 80)}）的相关用户、设备或服务状态，不要执行任何写操作或跳过审批。`
    : undefined;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-gray-200 bg-white px-4 py-2.5 text-xs text-slate-600">
        <span className="flex items-center gap-2">
          <Icon name="assistant" size={16} className="text-blue-600" />
          <span>需要只读排查或自然语言分流？可使用独立的 Supervisor AI 助手。</span>
        </span>
        <div className="flex items-center gap-2">
          {ticket && assistantPrompt ? (
            <LinkButton href={buildHash('/assistant', { prompt: assistantPrompt })} variant="ghost" size="sm">
              让 AI 助手分析此工单
            </LinkButton>
          ) : null}
          <LinkButton href={buildHash('/assistant')} variant="secondary" size="sm" icon="assistant">
            打开 AI 助手
          </LinkButton>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[340px_minmax(0,1fr)]">
        <aside className="min-w-0 space-y-4">
          <TicketList
            tickets={filteredTickets}
            totalCount={tickets.length}
            selectedId={selectedId}
            loading={listLoading}
            error={listError}
            search={search}
            onSearchChange={setSearch}
            statusFilter={statusFilter}
            onStatusFilterChange={setStatusFilter}
            onSelect={(id) => {
              tabRef.current = 'timeline';
              setTab('timeline');
              selectTicket(id);
            }}
            onRefresh={() => void loadTickets()}
          />

          {showCreate ? (
            <TicketCreateForm
              onCreated={(created) => {
                void loadTickets();
                tabRef.current = 'timeline';
                setTab('timeline');
                selectTicket(created.id);
              }}
              onCancel={() => {
                setShowCreate(false);
                if (route.query.get('create')) {
                  syncUrl({ ticketId: selectedIdRef.current, runId: runIdRef.current });
                  // 同时移除 create 参数
                  const clean = buildHash('/workbench', {
                    ticket: selectedIdRef.current ?? undefined,
                    run: runIdRef.current ?? undefined,
                  });
                  lastSyncedHashRef.current = clean;
                  replaceRoute(clean);
                }
              }}
            />
          ) : (
            <div className="rounded-xl border border-dashed border-gray-300 bg-white p-3 shadow-sm">
              <Button
                variant="secondary"
                icon="plus"
                className="w-full"
                onClick={() => setShowCreate(true)}
              >
                新建工单
              </Button>
            </div>
          )}
        </aside>

        <section className="min-w-0 space-y-5" aria-label="工单详情与运行">
          <TicketPanel
            ticket={ticket}
            selectedTicketId={selectedId}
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

          {selectedId && pendingApprovalId && pendingRunId ? (
            <ApprovalPanel
              key={pendingApprovalId}
              approvalId={pendingApprovalId}
              runId={pendingRunId}
              defaultDecidedBy={principal?.userId}
              onResumed={handleResumed}
              onRequestRefresh={() => {
                void loadTickets();
                if (selectedIdRef.current) {
                  void loadTicketDetail(selectedIdRef.current);
                }
              }}
              headerActions={
                <LinkButton href={routeHrefApprovals(pendingApprovalId)} variant="ghost" size="sm">
                  审批中心查看
                </LinkButton>
              }
            />
          ) : null}

          <Card padding="md">
            <Tabs<TabKey>
              ariaLabel="工单详情视图切换"
              value={tab}
              onChange={handleTabChange}
              items={[
                { key: 'timeline', label: '对话 / 时间线' },
                { key: 'evidence', label: '证据引用', count: evidenceCount },
                { key: 'trace', label: 'RunTrace', count: events.length > 0 ? events.length : undefined },
              ]}
              className="mb-4"
            />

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
              <div className="space-y-3">
                {traceLoading && !trace ? (
                  <LoadingBlock label="正在通过 GET /runs/:runId 加载指定运行的 Trace…" rows={3} />
                ) : null}
                <RunTraceViewer
                  trace={trace}
                  liveEvents={liveEvents}
                  result={result}
                  running={running}
                  onRefresh={() => void refreshTrace()}
                  refreshing={traceRefreshing || traceLoading}
                  refreshError={traceError}
                />
              </div>
            ) : null}
          </Card>
        </section>
      </div>
    </div>
  );
}

function routeHrefApprovals(approvalId: string): string {
  return buildHash('/approvals', { focus: approvalId });
}
