import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Icon } from '../components/Icons';
import { RunTraceViewer } from '../components/RunTraceViewer';
import {
  Alert,
  Badge,
  Button,
  Card,
  CopyButton,
  EmptyState,
  INPUT_CLASS,
  LinkButton,
  LoadingBlock,
  SELECT_CLASS,
} from '../components/ui';
import type { BadgeTone } from '../components/ui';
import { getRun, listRuns, toErrorMessage } from '../lib/api';
import {
  formatCost,
  formatDateTime,
  formatLatency,
  formatNumber,
  outcomeLabel,
} from '../lib/format';
import { buildHash, navigate, useHashRoute } from '../lib/router';
import type { RunOutcomeSummary, RunSummary, RunTrace } from '../lib/types';

const PAGE_SIZE = 12;

type OutcomeFilter = 'all' | RunOutcomeSummary;

function outcomeTone(outcome: RunOutcomeSummary): BadgeTone {
  switch (outcome) {
    case 'resolved':
      return 'success';
    case 'escalate':
      return 'danger';
    case 'awaiting_approval':
      return 'warning';
    default:
      return 'info';
  }
}

export function RunsPage() {
  const route = useHashRoute();
  const pathRunId = route.segments[0] === 'runs' ? (route.segments[1] ?? null) : null;
  const queryRunId = route.query.get('run');
  const selectedRunId = pathRunId ?? queryRunId;

  const [runs, setRuns] = useState<RunSummary[]>([]);
  const [listLoading, setListLoading] = useState(true);
  const [listError, setListError] = useState<string | null>(null);

  const [outcomeFilter, setOutcomeFilter] = useState<OutcomeFilter>('all');
  const [modelFilter, setModelFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);

  const [trace, setTrace] = useState<RunTrace | null>(null);
  const [traceLoading, setTraceLoading] = useState(false);
  const [traceError, setTraceError] = useState<string | null>(null);

  const listReqRef = useRef(0);
  const traceReqRef = useRef(0);
  const detailRef = useRef<HTMLDivElement | null>(null);

  const loadRuns = useCallback(async () => {
    listReqRef.current += 1;
    const token = listReqRef.current;
    setListLoading(true);
    setListError(null);
    try {
      const list = await listRuns();
      if (listReqRef.current !== token) {
        return;
      }
      const sorted = [...list].sort((a, b) => b.startedAt.localeCompare(a.startedAt));
      setRuns(sorted);
    } catch (error) {
      if (listReqRef.current !== token) {
        return;
      }
      setListError(toErrorMessage(error));
    } finally {
      if (listReqRef.current === token) {
        setListLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    void loadRuns();
    return () => {
      listReqRef.current += 1;
    };
  }, [loadRuns]);

  const loadTrace = useCallback(async (runId: string) => {
    traceReqRef.current += 1;
    const token = traceReqRef.current;
    setTraceLoading(true);
    setTraceError(null);
    try {
      const detail = await getRun(runId);
      if (traceReqRef.current !== token) {
        return;
      }
      setTrace(detail);
    } catch (error) {
      if (traceReqRef.current !== token) {
        return;
      }
      setTrace(null);
      setTraceError(toErrorMessage(error));
    } finally {
      if (traceReqRef.current === token) {
        setTraceLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    if (!selectedRunId) {
      traceReqRef.current += 1;
      setTrace(null);
      setTraceError(null);
      setTraceLoading(false);
      return;
    }
    setTrace(null);
    void loadTrace(selectedRunId);
  }, [selectedRunId, loadTrace]);

  const models = useMemo(() => {
    const set = new Set<string>();
    for (const run of runs) {
      if (run.model) {
        set.add(run.model);
      }
    }
    return Array.from(set).sort();
  }, [runs]);

  const filtered = useMemo(() => {
    const keyword = search.trim().toLowerCase();
    return runs.filter((run) => {
      if (outcomeFilter !== 'all' && run.outcome !== outcomeFilter) {
        return false;
      }
      if (modelFilter !== 'all' && run.model !== modelFilter) {
        return false;
      }
      if (keyword && !`${run.ticketId} ${run.runId}`.toLowerCase().includes(keyword)) {
        return false;
      }
      return true;
    });
  }, [runs, outcomeFilter, modelFilter, search]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pageItems = filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  const selectedSummary = useMemo(
    () => runs.find((run) => run.runId === selectedRunId) ?? null,
    [runs, selectedRunId],
  );

  const handleSelectRun = (runId: string) => {
    navigate(`/runs/${encodeURIComponent(runId)}`);
    if (window.innerWidth < 1024) {
      const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      window.requestAnimationFrame(() => {
        detailRef.current?.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'start' });
      });
    }
  };

  const effectiveTicketId = trace?.ticketId ?? selectedSummary?.ticketId;
  const pendingApprovalId = trace
    ? selectedSummary?.pendingApprovalId ?? null
    : selectedSummary?.pendingApprovalId ?? null;

  return (
    <div className="space-y-5">
      {listError ? (
        <Alert
          tone="error"
          title="加载运行列表失败（GET /runs）"
          action={<Button size="sm" onClick={() => void loadRuns()}>重试加载</Button>}
        >
          {listError}
          {!listLoading && runs.length === 0 ? '。若返回 404，请确认后端已提供 GET /runs 接口并重启服务。' : ''}
        </Alert>
      ) : null}

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)]">
        {/* 左侧：筛选 + 运行摘要列表 */}
        <Card
          title={`运行列表（共 ${runs.length} 次）`}
          subtitle={runs.length > 0 ? `筛选命中 ${filtered.length} 次运行 · 按开始时间倒序` : '历史运行摘要来自 GET /runs'}
          actions={
            <Button size="sm" icon="refresh" onClick={() => void loadRuns()} loading={listLoading}>
              刷新列表
            </Button>
          }
          padding="none"
        >
          <div className="grid grid-cols-1 gap-2.5 border-b border-gray-100 p-4 sm:grid-cols-3">
            <div>
              <label htmlFor="runs-outcome-filter" className="sr-only">按结果筛选</label>
              <select
                id="runs-outcome-filter"
                value={outcomeFilter}
                onChange={(event) => {
                  setOutcomeFilter(event.target.value as OutcomeFilter);
                  setPage(1);
                }}
                className={SELECT_CLASS}
              >
                <option value="all">全部结果 / 状态</option>
                <option value="resolved">已解决（resolved）</option>
                <option value="escalate">已升级（escalate）</option>
                <option value="awaiting_approval">待审批（awaiting_approval）</option>
                <option value="in_progress">进行中（in_progress）</option>
              </select>
            </div>
            <div>
              <label htmlFor="runs-model-filter" className="sr-only">按模型筛选</label>
              <select
                id="runs-model-filter"
                value={modelFilter}
                onChange={(event) => {
                  setModelFilter(event.target.value);
                  setPage(1);
                }}
                className={SELECT_CLASS}
              >
                <option value="all">全部模型（{models.length}）</option>
                {models.map((model) => (
                  <option key={model} value={model}>{model}</option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="runs-search" className="sr-only">搜索工单或运行 ID</label>
              <input
                id="runs-search"
                type="search"
                value={search}
                onChange={(event) => {
                  setSearch(event.target.value);
                  setPage(1);
                }}
                placeholder="搜索工单 / runId…"
                className={INPUT_CLASS}
              />
            </div>
          </div>

          <div className="p-4">
            {listLoading && runs.length === 0 ? (
              <LoadingBlock label="正在加载运行摘要…" rows={5} />
            ) : pageItems.length === 0 ? (
              <EmptyState
                compact
                icon="runs"
                title={runs.length === 0 ? '尚无运行记录' : '没有符合筛选条件的运行'}
                description={
                  runs.length === 0
                    ? '在「工单工作台」启动工单运行后，RunTrace 会持久化并出现在这里。'
                    : '尝试调整结果状态、模型筛选或搜索关键词。'
                }
                action={
                  runs.length === 0 ? (
                    <LinkButton href={buildHash('/workbench')} variant="primary" size="sm">
                      前往工单工作台
                    </LinkButton>
                  ) : (
                    <Button
                      size="sm"
                      onClick={() => {
                        setOutcomeFilter('all');
                        setModelFilter('all');
                        setSearch('');
                        setPage(1);
                      }}
                    >
                      清除全部筛选
                    </Button>
                  )
                }
              />
            ) : (
              <>
                <ul className="space-y-3" aria-label="运行记录">
                  {pageItems.map((run) => {
                    const isSelected = run.runId === selectedRunId;
                    return (
                      <li
                        key={run.runId}
                        className={`rounded-xl border p-3.5 transition-all duration-200 ${
                          isSelected
                            ? 'border-blue-500 bg-blue-50/40 ring-1 ring-blue-200'
                            : 'border-gray-200 bg-white hover:border-gray-300 hover:shadow-sm'
                        }`}
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <button
                            type="button"
                            onClick={() => handleSelectRun(run.runId)}
                            aria-pressed={isSelected}
                            className="inline-flex flex-wrap items-center gap-2 rounded-lg text-left font-mono text-xs font-semibold text-blue-700 transition-all duration-200 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2 active:scale-[0.98]"
                            title={`点击查看完整 RunTrace（runId: ${run.runId}）`}
                          >
                            <Icon name="runs" size={14} />
                            {run.runId.length > 16 ? `${run.runId.slice(0, 16)}…` : run.runId}
                          </button>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <Badge tone={outcomeTone(run.outcome)} dot>{outcomeLabel(run.outcome)}</Badge>
                            {run.pendingApprovalId ? <Badge tone="warning">待审批</Badge> : null}
                            {run.errorCount > 0 ? <Badge tone="danger">{run.errorCount} 个错误</Badge> : null}
                            <CopyButton text={run.runId} label="复制完整 runId" />
                          </div>
                        </div>

                        <dl className="mt-2.5 grid grid-cols-2 gap-x-4 gap-y-2 text-xs sm:grid-cols-3">
                          <div>
                            <dt className="text-slate-400">模型 / Prompt</dt>
                            <dd className="mt-0.5 truncate font-mono text-gray-800" title={`${run.model} · ${run.promptVersion}`}>
                              {run.model} <span className="text-slate-400">({run.promptVersion})</span>
                            </dd>
                          </div>
                          <div>
                            <dt className="text-slate-400">开始时间</dt>
                            <dd className="mt-0.5 text-gray-800">{formatDateTime(run.startedAt)}</dd>
                          </div>
                          <div>
                            <dt className="text-slate-400">耗时 / 事件数</dt>
                            <dd className="mt-0.5 font-mono text-gray-800">
                              {formatLatency(run.latencyMs)} · {run.eventCount} 事件
                            </dd>
                          </div>
                          <div>
                            <dt className="text-slate-400">Token（输入 / 输出）</dt>
                            <dd className="mt-0.5 font-mono text-gray-800">
                              {formatNumber(run.usage.inputTokens)} / {formatNumber(run.usage.outputTokens)}
                            </dd>
                          </div>
                          <div>
                            <dt className="text-slate-400">成本 (USD)</dt>
                            <dd className="mt-0.5 font-mono text-gray-800">{formatCost(run.usage.costUsd)}</dd>
                          </div>
                          <div>
                            <dt className="text-slate-400">最终状态</dt>
                            <dd className="mt-0.5 font-mono text-gray-800">{run.state ?? '—'}</dd>
                          </div>
                        </dl>

                        {run.tools.length > 0 ? (
                          <div className="mt-2.5 flex flex-wrap items-center gap-1" aria-label="调用的工具">
                            <span className="text-[11px] text-slate-400">工具：</span>
                            {run.tools.slice(0, 6).map((tool) => (
                              <code key={tool} className="rounded-md bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] text-slate-700">
                                {tool}
                              </code>
                            ))}
                            {run.tools.length > 6 ? (
                              <span className="text-[11px] text-slate-500" title={run.tools.join(', ')}>+{run.tools.length - 6}</span>
                            ) : null}
                          </div>
                        ) : null}

                        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-gray-100 pt-2.5 text-xs">
                          <a
                            href={buildHash('/workbench', { ticket: run.ticketId })}
                            className="font-medium text-slate-600 hover:text-blue-700 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2"
                          >
                            工单 <span className="font-mono text-gray-900">{run.ticketId}</span>
                          </a>
                          <div className="flex items-center gap-3">
                            {run.pendingApprovalId ? (
                              <a
                                href={buildHash('/approvals', { focus: run.pendingApprovalId })}
                                className="font-medium text-amber-800 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2"
                              >
                                处理待审批 →
                              </a>
                            ) : null}
                            <button
                              type="button"
                              onClick={() => handleSelectRun(run.runId)}
                              className="rounded-lg font-medium text-blue-700 transition-all duration-200 hover:text-blue-800 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2"
                            >
                              {isSelected ? '当前选中' : '查看 RunTrace →'}
                            </button>
                          </div>
                        </div>
                      </li>
                    );
                  })}
                </ul>

                <div className="mt-4 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
                  <span>
                    第 {safePage} / {totalPages} 页（每页 {PAGE_SIZE} 条）
                  </span>
                  <div className="flex items-center gap-2">
                    <Button size="sm" disabled={safePage <= 1} onClick={() => setPage(safePage - 1)}>
                      上一页
                    </Button>
                    <Button size="sm" disabled={safePage >= totalPages} onClick={() => setPage(safePage + 1)}>
                      下一页
                    </Button>
                  </div>
                </div>
              </>
            )}
          </div>
        </Card>

        {/* 右侧：选中运行的 RunTrace 详情 */}
        <div ref={detailRef} className="min-w-0 scroll-mt-24 xl:sticky xl:top-24 xl:self-start">
          <Card
            title="Run 详情 · RunTrace"
            subtitle={
              selectedRunId
                ? `runId：${selectedRunId}`
                : '选择左侧任意一次运行查看完整事件链、usage 与延迟元数据'
            }
            actions={
              effectiveTicketId ? (
                <>
                  {pendingApprovalId ? (
                    <LinkButton href={buildHash('/approvals', { focus: pendingApprovalId })} variant="primary" size="sm" icon="approvals">
                      前往审批
                    </LinkButton>
                  ) : null}
                  <LinkButton href={buildHash('/workbench', { ticket: effectiveTicketId })} variant="secondary" size="sm" icon="workbench">
                    回到工单工作台
                  </LinkButton>
                  <LinkButton href={buildHash('/workbench', { ticket: effectiveTicketId, run: selectedRunId ?? trace?.runId })} variant="secondary" size="sm" icon="link">
                    查看工单
                  </LinkButton>
                </>
              ) : undefined
            }
          >
            {!selectedRunId ? (
              <EmptyState
                icon="layers"
                title="尚未选择运行"
                description="点击左侧运行卡片即可拉取 GET /runs/:runId 完整 Trace。深链格式为 #/runs/<runId>，刷新页面可恢复。"
              />
            ) : traceError && !trace ? (
              <Alert
                tone="error"
                title="加载 RunTrace 失败（GET /runs/:runId）"
                action={
                  <>
                    <Button size="sm" onClick={() => void loadTrace(selectedRunId)}>重试加载</Button>
                    <LinkButton href={buildHash('/runs')} variant="secondary" size="sm">返回运行列表</LinkButton>
                  </>
                }
              >
                {traceError}
              </Alert>
            ) : traceLoading && !trace ? (
              <LoadingBlock label="正在加载完整 RunTrace…" rows={4} />
            ) : trace ? (
              <>
                {traceError ? (
                  <div className="mb-3">
                    <Alert tone="warning" title="刷新 Trace 失败">{traceError}</Alert>
                  </div>
                ) : null}
                <RunTraceViewer
                  trace={trace}
                  outcome={selectedSummary?.outcome}
                  onRefresh={() => {
                    void loadTrace(trace.runId);
                    void loadRuns();
                  }}
                  refreshing={traceLoading}
                />
              </>
            ) : null}
          </Card>
        </div>
      </div>
    </div>
  );
}
