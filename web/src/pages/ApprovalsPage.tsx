import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ApprovalPanel } from '../components/ApprovalPanel';
import { Icon } from '../components/Icons';
import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  INPUT_CLASS,
  LinkButton,
  LoadingBlock,
  Tabs,
} from '../components/ui';
import type { BadgeTone } from '../components/ui';
import { listApprovals, toErrorMessage } from '../lib/api';
import { APPROVALS_CHANGED_EVENT, notifyApprovalsChanged } from '../lib/events';
import {
  approvalStatusLabel,
  formatDateTime,
  riskLabel,
  summarize,
} from '../lib/format';
import { buildHash, normalizeHashTarget, parseHashRoute, replaceRoute, useHashRoute } from '../lib/router';
import type { AgentRunResult, ApprovalRequest, ApprovalStatus, AuthPrincipal } from '../lib/types';

type StatusTab = 'pending' | 'all' | 'approved' | 'rejected';

const STATUS_TONES: Record<ApprovalStatus, BadgeTone> = {
  pending: 'warning',
  approved: 'success',
  rejected: 'danger',
};

const PAGE_SIZE = 15;

interface ApprovalsPageProps {
  principal: AuthPrincipal | null;
}

function parseStatusTab(value: string | null): StatusTab {
  if (value === 'all' || value === 'approved' || value === 'rejected' || value === 'pending') {
    return value;
  }
  return 'pending';
}

export function ApprovalsPage({ principal }: ApprovalsPageProps) {
  const route = useHashRoute();
  const focusParam = route.query.get('focus');

  const [approvals, setApprovals] = useState<ApprovalRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [statusTab, setStatusTab] = useState<StatusTab>(() => {
    const initialQuery = parseHashRoute(window.location.hash).query;
    if (initialQuery.get('focus')) {
      return 'all';
    }
    return parseStatusTab(initialQuery.get('status'));
  });
  const [search, setSearch] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(() =>
    parseHashRoute(window.location.hash).query.get('focus'),
  );
  const [page, setPage] = useState(1);
  const [detailReloadKey, setDetailReloadKey] = useState(0);

  const requestRef = useRef(0);
  const lastUrlWriteRef = useRef<string | null>(null);
  const handledExternalHashRef = useRef<string>(route.raw);
  const externalFocusRef = useRef<boolean>(Boolean(focusParam));

  const loadApprovals = useCallback(async (initial = false) => {
    requestRef.current += 1;
    const token = requestRef.current;
    if (initial) {
      setLoading(true);
    } else {
      setRefreshing(true);
    }
    setError(null);
    try {
      const list = await listApprovals();
      if (requestRef.current !== token) {
        return;
      }
      const sorted = [...list].sort((a, b) => b.requestedAt.localeCompare(a.requestedAt));
      setApprovals(sorted);
    } catch (caught) {
      if (requestRef.current !== token) {
        return;
      }
      setError(toErrorMessage(caught));
    } finally {
      if (requestRef.current === token) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, []);

  useEffect(() => {
    void loadApprovals(true);
    const handleChanged = () => {
      void loadApprovals(false);
    };
    window.addEventListener(APPROVALS_CHANGED_EVENT, handleChanged);
    return () => {
      requestRef.current += 1;
      window.removeEventListener(APPROVALS_CHANGED_EVENT, handleChanged);
    };
  }, [loadApprovals]);

  // 外部深链变化（例如从总览点击「去审批」、浏览器前进/后退）
  useEffect(() => {
    if (route.raw === lastUrlWriteRef.current || route.raw === handledExternalHashRef.current) {
      return;
    }
    handledExternalHashRef.current = route.raw;
    const current = parseHashRoute(route.raw).query;
    const focusParam = current.get('focus');
    const statusParam = current.get('status');
    if (focusParam) {
      externalFocusRef.current = true;
      setSelectedId(focusParam);
      setStatusTab('all');
      setSearch('');
      setPage(1);
    } else if (statusParam) {
      setStatusTab(parseStatusTab(statusParam));
    }
  }, [route.raw]);

  const counts = useMemo(() => {
    let pending = 0;
    let approved = 0;
    let rejected = 0;
    for (const item of approvals) {
      if (item.status === 'pending') pending += 1;
      else if (item.status === 'approved') approved += 1;
      else if (item.status === 'rejected') rejected += 1;
    }
    return { pending, approved, rejected, total: approvals.length };
  }, [approvals]);

  const filtered = useMemo(() => {
    const keyword = search.trim().toLowerCase();
    return approvals.filter((item) => {
      if (statusTab !== 'all' && item.status !== statusTab) {
        return false;
      }
      if (!keyword) {
        return true;
      }
      const haystack = `${item.ticketId} ${item.id} ${item.tool} ${item.decidedBy ?? ''} ${item.summary}`.toLowerCase();
      return haystack.includes(keyword);
    });
  }, [approvals, statusTab, search]);

  // 保持 selectedId 与列表/深链同步；focus 不存在时保留 selectedId 以显示明确提示
  useEffect(() => {
    if (loading || error) {
      return;
    }
    if (selectedId) {
      const existsInFiltered = filtered.some((item) => item.id === selectedId);
      if (existsInFiltered || (externalFocusRef.current && focusParam === selectedId)) {
        return;
      }
      setSelectedId(filtered[0]?.id ?? null);
      return;
    }
    if (filtered.length > 0) {
      setSelectedId(filtered[0]!.id);
    }
  }, [filtered, loading, error, selectedId, focusParam]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pageItems = filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  // 确保外部深链定位的项落在可见分页中
  useEffect(() => {
    if (!focusParam) {
      return;
    }
    const index = filtered.findIndex((item) => item.id === focusParam);
    if (index >= 0) {
      const targetPage = Math.floor(index / PAGE_SIZE) + 1;
      setPage((current) => (current === targetPage ? current : targetPage));
    }
  }, [filtered, focusParam]);
  const focusNotFound =
    Boolean(focusParam) &&
    !loading &&
    !error &&
    focusParam === selectedId &&
    !approvals.some((item) => item.id === selectedId);

  const selected = useMemo(
    () => approvals.find((item) => item.id === selectedId) ?? null,
    [approvals, selectedId],
  );

  const updateHashForSelection = (id: string | null, keepStatus = true) => {
    const target = normalizeHashTarget(
      buildHash('/approvals', {
        focus: id ?? undefined,
        status: keepStatus && statusTab !== 'pending' ? statusTab : undefined,
      }),
    );
    lastUrlWriteRef.current = target;
    replaceRoute(target);
  };

  const handleSelect = (id: string) => {
    externalFocusRef.current = false;
    setSelectedId(id);
    updateHashForSelection(id);
  };

  const handleStatusTabChange = (next: StatusTab) => {
    externalFocusRef.current = false;
    setStatusTab(next);
    setPage(1);
    const keyword = search.trim().toLowerCase();
    const matches = (item: ApprovalRequest) => {
      if (next !== 'all' && item.status !== next) return false;
      if (!keyword) return true;
      return `${item.ticketId} ${item.id} ${item.tool} ${item.decidedBy ?? ''} ${item.summary}`.toLowerCase().includes(keyword);
    };
    const currentItem = approvals.find((item) => item.id === selectedId);
    const nextSelectedId = currentItem && matches(currentItem)
      ? currentItem.id
      : approvals.find(matches)?.id ?? null;
    setSelectedId(nextSelectedId);
    const target = normalizeHashTarget(
      buildHash('/approvals', {
        status: next === 'pending' ? undefined : next,
        focus: nextSelectedId ?? undefined,
      }),
    );
    lastUrlWriteRef.current = target;
    replaceRoute(target);
  };

  const handleApprovalUpdated = useCallback((updated: ApprovalRequest) => {
    setApprovals((previous) =>
      previous.map((item) => (item.id === updated.id ? updated : item)),
    );
  }, []);

  const handleResumed = useCallback(
    (_result: AgentRunResult) => {
      notifyApprovalsChanged();
      void loadApprovals(false);
    },
    [loadApprovals],
  );

  return (
    <div className="space-y-5">
      {/* 统计条 */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <StatCard label="待审批" value={counts.pending} tone="text-amber-700 bg-amber-50 border-amber-200" active={statusTab === 'pending'} onClick={() => handleStatusTabChange('pending')} />
        <StatCard label="已批准" value={counts.approved} tone="text-emerald-700 bg-emerald-50 border-emerald-200" active={statusTab === 'approved'} onClick={() => handleStatusTabChange('approved')} />
        <StatCard label="已拒绝" value={counts.rejected} tone="text-rose-700 bg-rose-50 border-rose-200" active={statusTab === 'rejected'} onClick={() => handleStatusTabChange('rejected')} />
        <StatCard label="审批总计" value={counts.total} tone="text-blue-700 bg-blue-50 border-blue-200" active={statusTab === 'all'} onClick={() => handleStatusTabChange('all')} />
      </div>

      {error ? (
        <Alert
          tone="error"
          title="加载审批列表失败（GET /approvals）"
          action={<Button size="sm" onClick={() => void loadApprovals(approvals.length === 0)}>重试加载</Button>}
        >
          {error}
        </Alert>
      ) : null}

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)]">
        {/* 左侧列表与筛选 */}
        <Card
          title="审批记录"
          subtitle="按请求时间倒序；点击任意行查看参数与审批操作"
          actions={
            <Button size="sm" icon="refresh" onClick={() => { void loadApprovals(false); setDetailReloadKey((k) => k + 1); }} loading={refreshing}>
              刷新
            </Button>
          }
          padding="none"
        >
          <div className="space-y-3 border-b border-gray-100 p-4">
            <Tabs<StatusTab>
              variant="pill"
              ariaLabel="审批状态筛选"
              value={statusTab}
              onChange={handleStatusTabChange}
              items={[
                { key: 'pending', label: '待审批', count: counts.pending },
                { key: 'all', label: '全部', count: counts.total },
                { key: 'approved', label: '已批准', count: counts.approved },
                { key: 'rejected', label: '已拒绝', count: counts.rejected },
              ]}
            />
            <div>
              <label htmlFor="approvals-search" className="sr-only">搜索审批记录</label>
              <input
                id="approvals-search"
                type="search"
                value={search}
                onChange={(event) => {
                  setSearch(event.target.value);
                  setPage(1);
                }}
                placeholder="搜索工单 ID、审批 ID、工具或审批人…"
                className={INPUT_CLASS}
              />
            </div>
          </div>

          <div className="p-4">
            {loading ? (
              <LoadingBlock label="正在加载审批记录…" rows={5} />
            ) : filtered.length === 0 ? (
              <EmptyState
                compact
                icon="approvals"
                title={counts.total === 0 ? '当前租户暂无审批记录' : '没有符合筛选条件的审批记录'}
                description={counts.total === 0 ? '当 Agent 提出高风险写操作时，会在这里生成审批 Gate。' : '尝试切换状态标签或清除搜索关键词。'}
                action={
                  search || statusTab !== 'pending' ? (
                    <Button size="sm" onClick={() => { setSearch(''); handleStatusTabChange('all'); }}>
                      查看全部审批
                    </Button>
                  ) : undefined
                }
              />
            ) : (
              <>
                <div className="overflow-x-auto rounded-lg border border-gray-200">
                  <table className="min-w-[760px] w-full text-left text-xs">
                    <thead className="bg-slate-50 text-slate-600">
                      <tr className="border-b border-gray-200">
                        <th scope="col" className="px-3 py-2.5 font-medium">审批 ID / 工单</th>
                        <th scope="col" className="px-3 py-2.5 font-medium">工具 / 风险</th>
                        <th scope="col" className="px-3 py-2.5 font-medium">摘要 / 请求时间</th>
                        <th scope="col" className="px-3 py-2.5 font-medium">状态 / 决策信息</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100 bg-white">
                      {pageItems.map((item) => {
                        const isSelected = item.id === selectedId;
                        return (
                          <tr
                            key={item.id}
                            onClick={() => handleSelect(item.id)}
                            className={`cursor-pointer transition-colors duration-200 ${
                              isSelected ? 'bg-blue-50/60' : 'hover:bg-gray-50'
                            }`}
                          >
                            <td className="px-3 py-3 align-top">
                              <button
                                type="button"
                                onClick={(event) => {
                                  event.stopPropagation();
                                  handleSelect(item.id);
                                }}
                                aria-pressed={isSelected}
                                className="rounded-lg text-left font-mono font-semibold text-blue-700 transition-all duration-200 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2 active:scale-[0.98]"
                              >
                                {item.id.length > 14 ? `${item.id.slice(0, 14)}…` : item.id}
                              </button>
                              <p className="mt-1 font-mono text-[11px] text-slate-500">工单 {item.ticketId}</p>
                            </td>
                            <td className="px-3 py-3 align-top">
                              <code className="font-mono font-semibold text-gray-900">{item.tool}</code>
                              <div className="mt-1 flex flex-wrap gap-1">
                                <Badge tone={item.risk === 'high' ? 'danger' : 'neutral'}>{riskLabel(item.risk)}</Badge>
                                {item.modified ? <Badge tone="warning">已修改参数</Badge> : null}
                              </div>
                            </td>
                            <td className="max-w-[220px] px-3 py-3 align-top">
                              <p className="text-gray-800" title={item.summary}>{summarize(item.summary, 36)}</p>
                              <p className="mt-1 text-[11px] text-slate-500">{formatDateTime(item.requestedAt)}</p>
                            </td>
                            <td className="px-3 py-3 align-top">
                              <Badge tone={STATUS_TONES[item.status] ?? 'neutral'} dot>
                                {approvalStatusLabel(item.status)}
                              </Badge>
                              {item.decidedBy || item.decidedAt ? (
                                <p className="mt-1 text-[11px] text-slate-500">
                                  {item.decidedBy ?? '—'}
                                  {item.decidedAt ? ` · ${formatDateTime(item.decidedAt)}` : ''}
                                </p>
                              ) : null}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
                  <span>
                    筛选命中 {filtered.length} 条 · 第 {safePage} / {totalPages} 页
                  </span>
                  <div className="flex items-center gap-2">
                    <Button size="sm" variant="ghost" disabled={safePage <= 1} onClick={() => setPage(safePage - 1)}>
                      上一页
                    </Button>
                    <Button size="sm" variant="ghost" disabled={safePage >= totalPages} onClick={() => setPage(safePage + 1)}>
                      下一页
                    </Button>
                  </div>
                </div>
              </>
            )}
          </div>
        </Card>

        {/* 右侧详情 */}
        <div className="min-w-0 space-y-4 xl:sticky xl:top-24 xl:self-start">
          {focusNotFound ? (
            <Alert
              tone="warning"
              title={`未找到 focus 指定的审批单（${focusParam}）`}
              action={
                <>
                  <Button
                    size="sm"
                    variant="primary"
                    onClick={() => {
                      externalFocusRef.current = false;
                      const nextId = filtered[0]?.id ?? approvals[0]?.id ?? null;
                      setSelectedId(nextId);
                      updateHashForSelection(nextId);
                    }}
                  >
                    清除定位并查看列表
                  </Button>
                  <Button size="sm" onClick={() => void loadApprovals(false)}>
                    重新拉取列表
                  </Button>
                </>
              }
            >
              该记录可能已被沙箱重置删除、属于其他租户，或链接中的 approvalId 不正确。左侧列表仍可正常浏览其他审批记录。
            </Alert>
          ) : null}

          {selected && !focusNotFound ? (
            <ApprovalPanel
              key={`${selected.id}:${detailReloadKey}`}
              approvalId={selected.id}
              runId={selected.runId}
              initialApproval={selected}
              defaultDecidedBy={principal?.userId}
              onResumed={handleResumed}
              onApprovalUpdated={handleApprovalUpdated}
              onRequestRefresh={() => void loadApprovals(false)}
              headerActions={
                <>
                  <LinkButton href={buildHash('/workbench', { ticket: selected.ticketId })} variant="secondary" size="sm">
                    在工作台打开
                  </LinkButton>
                  <LinkButton href={buildHash(`/runs/${encodeURIComponent(selected.runId)}`)} variant="ghost" size="sm" icon="runs">
                    查看 Trace
                  </LinkButton>
                </>
              }
            />
          ) : !loading && !focusNotFound ? (
            <Card>
              <EmptyState
                icon="approvals"
                title="选择一条审批记录查看详情"
                description="在左侧列表点击任意审批单，可查看完整参数 JSON、originalArgs 变更 diff，并执行批准、拒绝或修改参数后批准。"
              />
            </Card>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function StatCard({
  label,
  value,
  tone,
  active,
  onClick,
}: {
  label: string;
  value: number;
  tone: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`rounded-xl border p-4 text-left transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2 active:scale-[0.98] ${tone} ${
        active ? 'ring-2 ring-blue-500 ring-offset-2' : 'hover:-translate-y-0.5 hover:shadow-sm'
      }`}
    >
      <div className="flex items-center justify-between text-xs font-medium">
        <span>{label}</span>
        <Icon name="approvals" size={14} />
      </div>
      <p className="mt-2 text-2xl font-semibold tracking-tight text-gray-900">{value}</p>
    </button>
  );
}
