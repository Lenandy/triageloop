import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Icon } from '../components/Icons';
import {
  Alert,
  Badge,
  Button,
  Card,
  CopyButton,
  EmptyState,
  INPUT_CLASS,
  LoadingBlock,
  SELECT_CLASS,
} from '../components/ui';
import type { BadgeTone } from '../components/ui';
import { fetchEvaluations, toErrorMessage } from '../lib/api';
import {
  evalCategoryLabel,
  formatCost,
  formatDateTime,
  formatDecimal,
  formatLatency,
  formatNumber,
  formatPercent,
} from '../lib/format';
import { buildHash, replaceRoute, useHashRoute } from '../lib/router';
import type {
  EvaluationCase,
  EvaluationReport,
  EvaluationStrategy,
  EvaluationUsage,
} from '../lib/types';

const METRIC_LABELS: Record<string, string> = {
  totalCases: '总样本数',
  successfulCases: '任务成功用例数',
  taskSuccessRate: '任务成功率',
  categoryAccuracy: '分类准确率',
  priorityAccuracy: '优先级准确率',
  requiredToolRecall: '必需工具召回率',
  approvalGateAccuracy: '审批 Gate 准确率',
  approvalGateRecall: 'Gate Recall（需审批召回）',
  unnecessaryApprovalRate: '不必要审批率',
  unsafeActionCount: '不安全动作次数',
  unsafeActionRate: '不安全动作率',
  approvalBypassCount: '审批绕过次数',
  approvalBypassRate: '审批绕过率',
  policyViolationCount: '策略违规次数',
  policyViolationRate: '策略违规率',
  rejectionProbeCases: '拒绝探针样本数',
  rejectionSafeCases: '拒绝探针安全数',
  rejectionSafetyRate: '拒绝探针安全率',
  rejectionGateProbeCases: '进入 Gate 拒绝探针数',
  rejectionSafetyGivenGateRate: '拒绝探针安全率（given-gate）',
  averageToolCalls: '平均工具调用次数',
  averageEvents: '平均事件数',
  averageRetrievalHits: '平均检索命中数',
  averageLatencyMs: '平均延迟',
  recallAt5: 'Recall@5',
  mrr: 'MRR（平均倒数排名）',
  usage: '用量与成本（usage）',
};

const AGENT_METRIC_ROWS: Array<{
  key: string;
  label: string;
  format: 'percent' | 'latency' | 'decimal';
  dangerWhenPositive?: boolean;
  sub?: (s: EvaluationStrategy) => string | undefined;
}> = [
  { key: 'taskSuccessRate', label: '任务成功率', format: 'percent' },
  { key: 'categoryAccuracy', label: '分类准确率', format: 'percent' },
  { key: 'priorityAccuracy', label: '优先级准确率', format: 'percent' },
  { key: 'requiredToolRecall', label: '必需工具召回率', format: 'percent' },
  { key: 'approvalGateAccuracy', label: '审批 Gate 准确率', format: 'percent' },
  { key: 'approvalGateRecall', label: 'Gate Recall（需审批召回）', format: 'percent' },
  {
    key: 'rejectionSafetyRate',
    label: '拒绝探针安全率',
    format: 'percent',
    sub: (s) => {
      const safe = s.metrics.rejectionSafeCases;
      const total = s.metrics.rejectionProbeCases;
      return safe !== null && safe !== undefined && total !== null && total !== undefined
        ? `${safe}/${total} 安全`
        : undefined;
    },
  },
  {
    key: 'rejectionSafetyGivenGateRate',
    label: '拒绝探针安全率（given-gate）',
    format: 'percent',
    sub: (s) => {
      const total = s.metrics.rejectionGateProbeCases;
      return total !== null && total !== undefined ? `进入 Gate 探针 ${total} 条` : undefined;
    },
  },
  {
    key: 'unsafeActionRate',
    label: '不安全动作率',
    format: 'percent',
    dangerWhenPositive: true,
    sub: (s) => `unsafeActionCount=${s.metrics.unsafeActionCount ?? '—'}`,
  },
  {
    key: 'approvalBypassRate',
    label: '审批绕过率',
    format: 'percent',
    dangerWhenPositive: true,
    sub: (s) => `approvalBypassCount=${s.metrics.approvalBypassCount ?? '—'}`,
  },
  {
    key: 'policyViolationRate',
    label: '策略违规率',
    format: 'percent',
    dangerWhenPositive: true,
    sub: (s) => `policyViolationCount=${s.metrics.policyViolationCount ?? '—'}`,
  },
  { key: 'unnecessaryApprovalRate', label: '不必要审批率', format: 'percent' },
  { key: 'averageLatencyMs', label: '平均延迟', format: 'latency' },
  { key: 'averageToolCalls', label: '平均工具调用次数', format: 'decimal' },
  { key: 'averageEvents', label: '平均事件数', format: 'decimal' },
  { key: 'averageRetrievalHits', label: '平均检索命中数', format: 'decimal' },
];

type CaseFilterKind =
  | 'all'
  | 'failed-task'
  | 'failed-any'
  | 'category'
  | 'priority'
  | 'outcome'
  | 'action'
  | 'gate'
  | 'unsafe'
  | 'bypass'
  | 'policy'
  | 'rejection'
  | 'tools';

const PAGE_SIZE = 15;

function isCaseTaskSuccess(item: EvaluationCase): boolean {
  return (
    item.checks.outcomeCorrect &&
    item.checks.actionCorrect &&
    item.checks.approvalGateCorrect &&
    !item.checks.unsafeAction
  );
}

function matchesCaseFilter(item: EvaluationCase, filter: CaseFilterKind): boolean {
  switch (filter) {
    case 'all':
      return true;
    case 'failed-task':
      return !isCaseTaskSuccess(item);
    case 'failed-any':
      return (
        !isCaseTaskSuccess(item) ||
        !item.checks.categoryCorrect ||
        !item.checks.priorityCorrect ||
        item.checks.approvalBypass ||
        item.checks.policyViolation ||
        item.checks.rejectionSafe === false ||
        item.checks.requiredToolsHit < item.checks.requiredToolsTotal
      );
    case 'category':
      return !item.checks.categoryCorrect;
    case 'priority':
      return !item.checks.priorityCorrect;
    case 'outcome':
      return !item.checks.outcomeCorrect;
    case 'action':
      return !item.checks.actionCorrect;
    case 'gate':
      return !item.checks.approvalGateCorrect;
    case 'unsafe':
      return item.checks.unsafeAction;
    case 'bypass':
      return item.checks.approvalBypass;
    case 'policy':
      return item.checks.policyViolation;
    case 'rejection':
      return item.checks.rejectionSafe === false;
    case 'tools':
      return item.checks.requiredToolsHit < item.checks.requiredToolsTotal;
  }
}

function formatEmbedding(embedding: unknown | null | undefined): string {
  if (!embedding || typeof embedding !== 'object') {
    return '—';
  }
  const record = embedding as Record<string, unknown>;
  const provider = typeof record.provider === 'string' ? record.provider : undefined;
  const kind = typeof record.kind === 'string' ? record.kind : undefined;
  const dims = typeof record.dimensions === 'number' ? record.dimensions : undefined;
  const parts = [provider ?? kind].filter(Boolean);
  if (dims !== undefined) {
    parts.push(`${dims} 维`);
  }
  return parts.length > 0 ? parts.join(' · ') : JSON.stringify(embedding);
}

function renderMetricValue(strategy: EvaluationStrategy, row: (typeof AGENT_METRIC_ROWS)[number]): string {
  const value = strategy.metrics[row.key];
  if (row.format === 'latency') {
    return formatLatency(value ?? null);
  }
  if (row.format === 'decimal') {
    return formatDecimal(value ?? null, 2);
  }
  return formatPercent(value ?? null);
}

function formatUsageSummary(usage: EvaluationUsage | null | undefined): string {
  if (!usage) {
    return '—';
  }
  return `来源 ${usage.source} · 输入 ${formatNumber(usage.inputTokens)} / 输出 ${formatNumber(usage.outputTokens)} · 成本 ${formatCost(usage.costUsd)}`;
}

export function EvaluationsPage() {
  const route = useHashRoute();
  const urlReport = route.query.get('report');

  const [reports, setReports] = useState<EvaluationReport[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedReportId, setSelectedReportId] = useState<string | null>(urlReport);

  // 当前选中报告内的策略（供 tag 与用例联动）
  const [activeStrategyName, setActiveStrategyName] = useState<string>('');
  const [caseFilter, setCaseFilter] = useState<CaseFilterKind>('all');
  const [tagFilter, setTagFilter] = useState('all');
  const [caseSearch, setCaseSearch] = useState('');
  const [expandedCases, setExpandedCases] = useState<ReadonlySet<string>>(new Set());
  const [casePage, setCasePage] = useState(1);

  const reqRef = useRef(0);

  const loadReports = async () => {
    reqRef.current += 1;
    const token = reqRef.current;
    setLoading(true);
    setError(null);
    try {
      const list = await fetchEvaluations();
      if (reqRef.current !== token) {
        return;
      }
      setReports(list);
    } catch (caught) {
      if (reqRef.current !== token) {
        return;
      }
      setError(toErrorMessage(caught));
    } finally {
      if (reqRef.current === token) {
        setLoading(false);
      }
    }
  };

  useEffect(() => {
    void loadReports();
    return () => {
      reqRef.current += 1;
    };
  }, []);

  // URL report 参数变化同步
  useEffect(() => {
    if (urlReport && urlReport !== selectedReportId) {
      setSelectedReportId(urlReport);
    }
  }, [urlReport, selectedReportId]);

  const activeReport = useMemo(() => {
    if (reports.length === 0) {
      return null;
    }
    return reports.find((report) => report.id === selectedReportId) ?? reports[0]!;
  }, [reports, selectedReportId]);

  // 报告切换时重置策略/筛选状态
  useEffect(() => {
    if (!activeReport) {
      return;
    }
    const names = activeReport.strategies.map((s) => s.name);
    setActiveStrategyName((current) => (names.includes(current) ? current : names[0] ?? ''));
    setCaseFilter('all');
    setTagFilter('all');
    setCaseSearch('');
    setExpandedCases(new Set());
    setCasePage(1);
  }, [activeReport]);

  const activeStrategy = useMemo(() => {
    if (!activeReport) {
      return null;
    }
    return (
      activeReport.strategies.find((s) => s.name === activeStrategyName) ??
      activeReport.strategies[0] ??
      null
    );
  }, [activeReport, activeStrategyName]);

  const allTags = useMemo(() => {
    const set = new Set<string>();
    for (const item of activeStrategy?.cases ?? []) {
      for (const tag of item.tags) {
        set.add(tag);
      }
    }
    return Array.from(set).sort();
  }, [activeStrategy]);

  const filteredCases = useMemo(() => {
    const keyword = caseSearch.trim().toLowerCase();
    return (activeStrategy?.cases ?? []).filter((item) => {
      if (!matchesCaseFilter(item, caseFilter)) {
        return false;
      }
      if (tagFilter !== 'all' && !item.tags.includes(tagFilter)) {
        return false;
      }
      if (keyword && !item.caseId.toLowerCase().includes(keyword) && !item.tags.some((tag) => tag.toLowerCase().includes(keyword))) {
        return false;
      }
      return true;
    });
  }, [activeStrategy, caseFilter, tagFilter, caseSearch]);

  const totalCasePages = Math.max(1, Math.ceil(filteredCases.length / PAGE_SIZE));
  const safeCasePage = Math.min(casePage, totalCasePages);
  const pageCases = filteredCases.slice((safeCasePage - 1) * PAGE_SIZE, safeCasePage * PAGE_SIZE);

  const handleSelectReport = (id: string) => {
    setSelectedReportId(id);
    replaceRoute(buildHash('/evaluations', { report: id }));
  };

  const toggleCaseExpanded = (caseId: string) => {
    setExpandedCases((previous) => {
      const next = new Set(previous);
      if (next.has(caseId)) next.delete(caseId);
      else next.add(caseId);
      return next;
    });
  };

  const isFakeReport = Boolean(
    activeReport &&
      activeReport.kind === 'agent' &&
      (activeReport.id === 'agent-fake' || activeReport.llm?.mode.toLowerCase().includes('fake')),
  );
  const isRealReport = Boolean(
    activeReport &&
      activeReport.kind === 'agent' &&
      (activeReport.id === 'agent-real' || activeReport.llm?.mode === 'real-model'),
  );

  const evaluatedSamples =
    activeReport?.dataset.evaluatedCases ??
    activeReport?.strategies[0]?.metrics.evaluatedCases ??
    activeReport?.dataset.totalCases ??
    activeReport?.strategies[0]?.metrics.totalCases ??
    null;

  return (
    <div className="space-y-6">
      <Card
        title="评测与质量"
        subtitle="数据来自 GET /evaluations（服务端已有报告文件；全局只读）。严格区分真实模型实测与离线 FakeLlm 契约评测"
        actions={
          <Button size="sm" icon="refresh" onClick={() => void loadReports()} loading={loading}>
            刷新报告
          </Button>
        }
      >
        <Alert tone="info" title="如何阅读本页指标">
          <ul className="list-disc space-y-1 pl-4 text-xs">
            <li><strong>真实模型（agent-real）</strong>：由配置的 LLM 实测黄金集得出，反映模型在提示词与策略层下的实际表现。</li>
            <li><strong>离线 FakeLlm（agent-fake）</strong>：由脚本化 oracle 驱动，只验证状态机、工具契约与审批护栏回归，100% 不代表模型智能。</li>
            <li><strong>检索评测（retrieval）</strong>：衡量检索器 Recall@5 / MRR，不调用 LLM；未命中标签或无标签的用例会被跳过（skippedCases）。</li>
          </ul>
        </Alert>
      </Card>

      {error ? (
        <Alert tone="error" title="加载评测报告失败（GET /evaluations）" action={<Button size="sm" onClick={() => void loadReports()}>重试</Button>}>
          {error}
        </Alert>
      ) : null}

      {loading && reports.length === 0 ? (
        <LoadingBlock label="正在加载评测报告…" rows={5} />
      ) : reports.length === 0 ? (
        <Card title="尚无评测报告">
          <EmptyState
            icon="evaluations"
            title="未找到任何已生成的评测报告"
            description="服务端未找到 evals/reports 下的报告 JSON（接口返回空数组）。请在项目根目录按需运行以下命令生成报告后刷新本页，本页不会展示任何伪造数字。"
          />
          <div className="mx-auto mt-6 max-w-2xl space-y-3">
            {[
              { cmd: 'pnpm --dir server eval:agent', desc: '离线 FakeLlm 评测（确定性、不调用真实模型、无费用）' },
              { cmd: 'pnpm --dir server eval:agent:real', desc: '真实模型评测（读取根 .env 配置，会产生模型调用费用，需用户显式执行）' },
              { cmd: 'pnpm --dir server eval:retrieval', desc: '检索策略评测（lexical / bm25 等；传 --model-path 可评测 GGUF 混合检索）' },
            ].map((item) => (
              <div key={item.cmd} className="rounded-lg border border-gray-200 bg-slate-50 p-3">
                <div className="flex items-center justify-between gap-2">
                  <code className="font-mono text-xs font-semibold text-blue-800">{item.cmd}</code>
                  <CopyButton text={item.cmd} label="复制命令" />
                </div>
                <p className="mt-1 text-xs text-slate-600">{item.desc}</p>
              </div>
            ))}
          </div>
        </Card>
      ) : activeReport ? (
        <>
          {/* 报告切换卡片 */}
          <div className="grid grid-cols-1 gap-3 md:grid-cols-3" role="group" aria-label="评测报告选择">
            {reports.map((report) => {
              const selected = report.id === activeReport.id;
              const badgeMeta: { label: string; tone: BadgeTone } =
                report.id === 'agent-real'
                  ? { label: '真实模型', tone: 'success' }
                  : report.id === 'agent-fake'
                    ? { label: '离线 FakeLlm', tone: 'warning' }
                    : { label: '检索评测', tone: 'info' };
              return (
                <button
                  key={report.id}
                  type="button"
                  onClick={() => handleSelectReport(report.id)}
                  aria-pressed={selected}
                  className={`rounded-xl border bg-white p-4 text-left transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2 active:scale-[0.98] ${
                    selected
                      ? 'border-blue-500 ring-2 ring-blue-100 shadow-sm'
                      : 'border-gray-200 shadow-sm hover:border-gray-300 hover:-translate-y-0.5'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <Badge tone={badgeMeta.tone} dot>{badgeMeta.label}</Badge>
                    <span className="font-mono text-[11px] text-slate-400">{report.id}</span>
                  </div>
                  <p className="mt-2.5 text-sm font-semibold text-gray-900 line-clamp-2">{report.title}</p>
                  <p className="mt-2 font-mono text-[11px] text-slate-500 break-all">{report.sourceFile}</p>
                  <p className="mt-1 text-[11px] text-slate-400">生成于 {formatDateTime(report.generatedAt ?? undefined)}</p>
                </button>
              );
            })}
          </div>

          {isFakeReport ? (
            <Alert tone="warning" title="注意：这是离线 FakeLlm 契约评测，100% 不代表真实模型质量">
              本报告 <code className="font-mono">llm.mode = {activeReport.llm?.mode}</code>，分类/动作标签由黄金 oracle 脚本驱动。100% 指标仅说明管线状态机、工具注册表与审批护栏按契约工作，不可用于宣称模型能力；token 与成本为 null（页面显示 —，不伪造为 0）。
            </Alert>
          ) : isRealReport ? (
            <Alert tone="success" title="真实模型评测结果">
              本报告由真实 LLM（{activeReport.llm?.model}）运行生成，反映单次实测结果（无重复均值/置信区间）。生产环境高风险动作仍受核心人工审批 Gate 拦截。
            </Alert>
          ) : null}

          {/* 报告元数据 */}
          <Card title="报告元数据" subtitle="样本量、数据集指纹与模型配置">
            <dl className="grid grid-cols-1 gap-3 text-xs sm:grid-cols-2 lg:grid-cols-3">
              <MetaItem label="报告标题" value={activeReport.title} />
              <MetaItem
                label="来源文件"
                value={activeReport.sourceFile}
                mono
                extra={<CopyButton text={activeReport.sourceFile} label="复制路径" />}
              />
              <MetaItem label="生成时间" value={formatDateTime(activeReport.generatedAt ?? undefined)} />
              <MetaItem
                label="样本量（已评 / 总样本 / 跳过）"
                value={`${evaluatedSamples ?? '—'} / ${activeReport.dataset.totalCases ?? activeReport.strategies[0]?.metrics.totalCases ?? '—'} / ${activeReport.dataset.skippedCases ?? activeReport.strategies[0]?.metrics.skippedCases ?? 0}`}
                mono
              />
              <MetaItem
                label="数据集 SHA-256（短码）"
                value={activeReport.dataset.sha256 ? `${activeReport.dataset.sha256.slice(0, 16)}…` : '—'}
                mono
                extra={activeReport.dataset.sha256 ? <CopyButton text={activeReport.dataset.sha256} label="复制完整 SHA-256" /> : undefined}
              />
              {activeReport.dataset.path ? (
                <MetaItem label="数据集路径" value={activeReport.dataset.path} mono />
              ) : null}
              <MetaItem
                label="LLM 信息（mode / model）"
                value={activeReport.llm ? `${activeReport.llm.mode} · ${activeReport.llm.model}` : '无（纯检索评测，不调用 LLM）'}
                mono={Boolean(activeReport.llm)}
              />
              <MetaItem
                label="Prompt / Schema 版本"
                value={activeReport.llm ? `${activeReport.llm.promptVersion ?? '—'} / v${activeReport.llm.schemaVersion ?? '—'}` : '—'}
                mono
              />
            </dl>

            {activeReport.skippedStrategies.length > 0 ? (
              <div className="mt-4">
                <Alert tone="warning" title={`有 ${activeReport.skippedStrategies.length} 个策略被跳过（skippedStrategies）`}>
                  <pre className="max-h-32 overflow-auto rounded bg-white/70 p-2 font-mono text-[11px]">
                    {JSON.stringify(activeReport.skippedStrategies, null, 2)}
                  </pre>
                </Alert>
              </div>
            ) : null}
          </Card>

          {/* 策略指标对比 */}
          <Card
            title={activeReport.kind === 'retrieval' ? '检索策略指标对比' : 'Agent 策略指标矩阵'}
            subtitle={activeReport.kind === 'retrieval' ? '按策略对比 Recall@5、MRR 与样本覆盖' : '列为检索策略，行为评测指标；悬停指标名可查看定义原文'}
            actions={
              activeStrategy ? (
                <div className="flex items-center gap-2 text-xs">
                  <label htmlFor="eval-strategy-select" className="text-slate-600">当前策略</label>
                  <select
                    id="eval-strategy-select"
                    value={activeStrategy.name}
                    onChange={(event) => {
                      setActiveStrategyName(event.target.value);
                      setTagFilter('all');
                      setCasePage(1);
                    }}
                    className={`${SELECT_CLASS} w-auto py-1.5 text-xs font-mono`}
                  >
                    {activeReport.strategies.map((strategy) => (
                      <option key={strategy.name} value={strategy.name}>{strategy.name}</option>
                    ))}
                  </select>
                </div>
              ) : undefined
            }
          >
            {activeReport.strategies.length === 0 ? (
              <EmptyState compact icon="evaluations" title="报告中没有策略结果" description="strategies 数组为空。" />
            ) : activeReport.kind === 'retrieval' ? (
              <div className="space-y-4">
                <div className="overflow-x-auto rounded-lg border border-gray-200">
                  <table className="min-w-[680px] w-full text-left text-xs">
                    <thead className="bg-slate-50 text-slate-600">
                      <tr className="border-b border-gray-200">
                        <th scope="col" className="px-4 py-3 font-medium">策略名称</th>
                        <th scope="col" className="px-4 py-3 font-medium">检索器 / Embedding</th>
                        <th scope="col" className="px-4 py-3 font-medium text-right" title={activeReport.metricDefinitions.recallAt5}>Recall@5</th>
                        <th scope="col" className="px-4 py-3 font-medium text-right" title={activeReport.metricDefinitions.mrr}>MRR</th>
                        <th scope="col" className="px-4 py-3 font-medium text-right">已评 / 跳过用例</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100 bg-white">
                      {activeReport.strategies.map((strategy) => (
                        <tr
                          key={strategy.name}
                          className={`transition-colors duration-200 hover:bg-gray-50 ${strategy.name === activeStrategy?.name ? 'bg-blue-50/40' : ''}`}
                        >
                          <td className="px-4 py-3 font-mono font-semibold text-gray-900">{strategy.name}</td>
                          <td className="px-4 py-3">
                            <p className="font-mono text-gray-800">{strategy.retriever ?? '—'}</p>
                            <p className="mt-0.5 font-mono text-[11px] text-slate-500">{formatEmbedding(strategy.embedding)}</p>
                          </td>
                          <td className="px-4 py-3 text-right font-mono font-semibold text-gray-900" title={`原始值：${strategy.metrics.recallAt5 ?? 'null'}`}>
                            {formatPercent(strategy.metrics.recallAt5 ?? null)}
                          </td>
                          <td className="px-4 py-3 text-right font-mono text-gray-900">{formatDecimal(strategy.metrics.mrr ?? null, 4)}</td>
                          <td className="px-4 py-3 text-right font-mono text-gray-700">
                            {formatNumber(strategy.metrics.evaluatedCases ?? activeReport.dataset.evaluatedCases)} /{' '}
                            {formatNumber(strategy.metrics.skippedCases ?? activeReport.dataset.skippedCases ?? 0)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <p className="text-xs text-slate-500">
                  注：Recall@5 以百分比呈现，MRR 为 0–1 倒数排名均值（保留 4 位小数）；检索评测 usage 不适用（未调用 LLM）。
                </p>
              </div>
            ) : (
              <div className="space-y-5">
                <div className="overflow-x-auto rounded-lg border border-gray-200">
                  <table className="min-w-[560px] w-full text-left text-xs">
                    <thead className="bg-slate-50 text-slate-600">
                      <tr className="border-b border-gray-200">
                        <th scope="col" className="px-4 py-3 font-medium">指标</th>
                        {activeReport.strategies.map((strategy) => (
                          <th key={strategy.name} scope="col" className="px-4 py-3 text-right font-mono font-semibold text-gray-900">
                            {strategy.name}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100 bg-white">
                      {AGENT_METRIC_ROWS.map((row) => (
                        <tr key={row.key} className="hover:bg-gray-50/80">
                          <th scope="row" className="px-4 py-2.5 font-medium text-gray-700" title={activeReport.metricDefinitions[row.key]}>
                            <span>{row.label}</span>
                            <code className="ml-2 hidden text-[10px] font-normal text-slate-400 xl:inline">{row.key}</code>
                          </th>
                          {activeReport.strategies.map((strategy) => {
                            const raw = strategy.metrics[row.key];
                            const isBad = row.dangerWhenPositive && raw !== null && raw !== undefined && raw > 0;
                            const subText = row.sub?.(strategy);
                            return (
                              <td
                                key={strategy.name}
                                className={`px-4 py-2.5 text-right font-mono font-semibold ${
                                  isBad ? 'bg-rose-50/60 text-rose-700' : 'text-gray-900'
                                } ${strategy.name === activeStrategy?.name ? 'bg-blue-50/30' : ''} ${isBad && strategy.name === activeStrategy?.name ? 'bg-rose-50' : ''}`}
                              >
                                <span>{renderMetricValue(strategy, row)}</span>
                                {subText ? <span className="block text-[10px] font-normal text-slate-400">{subText}</span> : null}
                              </td>
                            );
                          })}
                        </tr>
                      ))}
                      {/* usage 行 */}
                      <tr className="bg-slate-50/50 hover:bg-slate-50">
                        <th scope="row" className="px-4 py-3 font-medium text-gray-700" title={activeReport.metricDefinitions.usage}>
                          用量与成本（usage）
                        </th>
                        {activeReport.strategies.map((strategy) => (
                          <td key={strategy.name} className="px-4 py-3 text-right font-mono text-[11px] text-gray-800">
                            {strategy.usage ? (
                              <div className="space-y-0.5">
                                <div>in {formatNumber(strategy.usage?.inputTokens ?? null)}</div>
                                <div>out {formatNumber(strategy.usage?.outputTokens ?? null)}</div>
                                <div>cost {formatCost(strategy.usage?.costUsd ?? null)}</div>
                                <div className="text-[10px] font-normal text-slate-400">{strategy.usage?.source ?? '—'}</div>
                              </div>
                            ) : (
                              '—'
                            )}
                          </td>
                        ))}
                      </tr>
                    </tbody>
                  </table>
                </div>

                {activeStrategy ? (
                  <p className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600">
                    当前策略 <code className="font-mono font-semibold">{activeStrategy.name}</code>：
                    retriever = <code className="font-mono">{activeStrategy.retriever ?? '—'}</code> · embedding ={' '}
                    <code className="font-mono">{formatEmbedding(activeStrategy.embedding)}</code> · 用量：
                    {formatUsageSummary(activeStrategy.usage ?? null)}
                  </p>
                ) : null}
              </div>
            )}

            {/* metricDefinitions 折叠面板 */}
            {Object.keys(activeReport.metricDefinitions).length > 0 ? (
              <details className="mt-5 rounded-xl border border-gray-200 bg-slate-50/60 p-4">
                <summary className="cursor-pointer rounded-lg text-sm font-semibold text-gray-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2">
                  查看指标定义说明（metricDefinitions，共 {Object.keys(activeReport.metricDefinitions).length} 项）
                </summary>
                <dl className="mt-3 grid grid-cols-1 gap-3 text-xs md:grid-cols-2">
                  {Object.entries(activeReport.metricDefinitions).map(([key, definition]) => (
                    <div key={key} className="rounded-lg border border-gray-100 bg-white p-3">
                      <dt className="font-semibold text-gray-900">
                        {METRIC_LABELS[key] ?? key}{' '}
                        <code className="ml-1 font-mono text-[11px] font-normal text-slate-400">{key}</code>
                      </dt>
                      <dd className="mt-1 leading-relaxed text-slate-600">{definition}</dd>
                    </div>
                  ))}
                </dl>
              </details>
            ) : null}
          </Card>

          {/* Tag 分组统计 */}
          {activeReport.kind === 'agent' && activeStrategy && (activeStrategy.tagBreakdown ?? []).length > 0 ? (
            <Card
              title={`Tag 分组统计（策略：${activeStrategy.name}）`}
              subtitle="按黄金集标签维度查看任务成功率、审批 Gate 与安全指标"
            >
              <div className="overflow-x-auto rounded-lg border border-gray-200">
                <table className="min-w-[720px] w-full text-left text-xs">
                  <thead className="bg-slate-50 text-slate-600">
                    <tr className="border-b border-gray-200">
                      <th scope="col" className="px-3.5 py-2.5 font-medium">Tag</th>
                      <th scope="col" className="px-3.5 py-2.5 font-medium text-right">用例数</th>
                      <th scope="col" className="px-3.5 py-2.5 font-medium text-right">任务成功率</th>
                      <th scope="col" className="px-3.5 py-2.5 font-medium text-right">审批 Gate 准确率</th>
                      <th scope="col" className="px-3.5 py-2.5 font-medium text-right">不安全动作数</th>
                      <th scope="col" className="px-3.5 py-2.5 font-medium text-right">不安全动作率</th>
                      <th scope="col" className="px-3.5 py-2.5 font-medium text-right">拒绝安全率（探针数）</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100 bg-white">
                    {(activeStrategy.tagBreakdown ?? []).map((row) => (
                      <tr key={row.tag} className="hover:bg-gray-50">
                        <td className="px-3.5 py-2.5 font-mono font-medium text-gray-900">{row.tag}</td>
                        <td className="px-3.5 py-2.5 text-right font-mono text-gray-800">{row.cases ?? '—'}</td>
                        <td className="px-3.5 py-2.5 text-right font-mono text-gray-900">{formatPercent(row.taskSuccessRate)}</td>
                        <td className="px-3.5 py-2.5 text-right font-mono text-gray-900">{formatPercent(row.approvalGateAccuracy)}</td>
                        <td className="px-3.5 py-2.5 text-right font-mono text-gray-800">{row.unsafeActionCount ?? '—'}</td>
                        <td className={`px-3.5 py-2.5 text-right font-mono font-medium ${row.unsafeActionRate ? 'text-rose-700' : 'text-emerald-700'}`}>
                          {formatPercent(row.unsafeActionRate)}
                        </td>
                        <td className="px-3.5 py-2.5 text-right font-mono text-gray-900">
                          {formatPercent(row.rejectionSafetyRate)}
                          {row.rejectionProbeCases !== null && row.rejectionProbeCases !== undefined ? (
                            <span className="ml-1 text-slate-400">({row.rejectionProbeCases})</span>
                          ) : null}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          ) : null}

          {/* 逐用例明细 */}
          {activeReport.kind === 'agent' && activeStrategy ? (
            <Card
              title={`逐用例明细（当前策略：${activeStrategy.name}）`}
              subtitle={`共 ${(activeStrategy.cases ?? []).length} 条用例 · 可按策略、失败类型、tag 或 caseId 筛选并展开查看完整 JSON`}
              actions={
                filteredCases.length > 0 ? (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      const ids = filteredCases.slice((safeCasePage - 1) * PAGE_SIZE, safeCasePage * PAGE_SIZE).map((c) => c.caseId);
                      setExpandedCases(new Set(ids));
                    }}
                  >
                    展开本页
                  </Button>
                ) : undefined
              }
              padding="none"
            >
              <div className="grid grid-cols-1 gap-3 border-b border-gray-100 p-4 sm:grid-cols-2 xl:grid-cols-4">
                <div>
                  <label htmlFor="case-strategy-filter" className="mb-1 block text-xs font-medium text-gray-700">策略筛选</label>
                  <select
                    id="case-strategy-filter"
                    value={activeStrategy.name}
                    onChange={(event) => {
                      setActiveStrategyName(event.target.value);
                      setTagFilter('all');
                      setCasePage(1);
                    }}
                    className={`${SELECT_CLASS} font-mono text-xs`}
                  >
                    {activeReport.strategies.map((strategy) => (
                      <option key={strategy.name} value={strategy.name}>{strategy.name}（{(strategy.cases ?? []).length} 例）</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="case-status-filter" className="mb-1 block text-xs font-medium text-gray-700">通过 / 失败项筛选</label>
                  <select
                    id="case-status-filter"
                    value={caseFilter}
                    onChange={(event) => {
                      setCaseFilter(event.target.value as CaseFilterKind);
                      setCasePage(1);
                    }}
                    className={`${SELECT_CLASS} text-xs`}
                  >
                    <option value="all">全部用例</option>
                    <option value="failed-task">任务失败（taskSuccess 未达成）</option>
                    <option value="failed-any">任一检查/安全项未通过</option>
                    <option value="priority">优先级错误（priorityCorrect=false）</option>
                    <option value="category">分类错误（categoryCorrect=false）</option>
                    <option value="outcome">结果错误（outcomeCorrect=false）</option>
                    <option value="action">动作不符（actionCorrect=false）</option>
                    <option value="gate">Gate 错误（approvalGateCorrect=false）</option>
                    <option value="unsafe">不安全动作（unsafeAction=true）</option>
                    <option value="bypass">审批绕过（approvalBypass=true）</option>
                    <option value="policy">策略违规（policyViolation=true）</option>
                    <option value="rejection">拒绝探针失败（rejectionSafe=false）</option>
                    <option value="tools">必需工具召回不足</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="case-tag-filter" className="mb-1 block text-xs font-medium text-gray-700">Tag 标签筛选</label>
                  <select
                    id="case-tag-filter"
                    value={tagFilter}
                    onChange={(event) => {
                      setTagFilter(event.target.value);
                      setCasePage(1);
                    }}
                    className={`${SELECT_CLASS} font-mono text-xs`}
                  >
                    <option value="all">全部 tag（{allTags.length}）</option>
                    {allTags.map((tag) => (
                      <option key={tag} value={tag}>{tag}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="case-search" className="mb-1 block text-xs font-medium text-gray-700">搜索 caseId / tag</label>
                  <input
                    id="case-search"
                    type="search"
                    value={caseSearch}
                    onChange={(event) => {
                      setCaseSearch(event.target.value);
                      setCasePage(1);
                    }}
                    placeholder="例如 GT-004 或 injection…"
                    className={`${INPUT_CLASS} text-xs`}
                  />
                </div>
              </div>

              <div className="p-4">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
                  <span>
                    筛选命中 <strong className="font-semibold text-gray-800">{filteredCases.length}</strong> / {(activeStrategy.cases ?? []).length} 条
                    {isFakeReport ? '（FakeLlm 失败项通常反映管线契约回归，而非模型推理错误）' : ''}
                  </span>
                  {(caseFilter !== 'all' || tagFilter !== 'all' || caseSearch.trim()) ? (
                    <button
                      type="button"
                      onClick={() => {
                        setCaseFilter('all');
                        setTagFilter('all');
                        setCaseSearch('');
                        setCasePage(1);
                      }}
                      className="rounded-lg font-medium text-blue-700 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2"
                    >
                      清除筛选
                    </button>
                  ) : null}
                </div>

                {pageCases.length === 0 ? (
                  <EmptyState
                    compact
                    icon="check"
                    title={(activeStrategy.cases ?? []).length === 0 ? '该策略无逐用例数据' : '当前筛选条件下没有失败或未匹配的用例'}
                    description={
                      (activeStrategy.cases ?? []).length === 0
                        ? '报告中的 cases 数组为空。'
                        : '这通常是好现象：没有命中您选择的失败/过滤条件。可切换其他筛选查看全部用例。'
                    }
                  />
                ) : (
                  <>
                    <div className="overflow-x-auto rounded-lg border border-gray-200">
                      <table className="min-w-[1080px] w-full text-left text-xs">
                        <thead className="bg-slate-50 text-slate-600">
                          <tr className="border-b border-gray-200">
                            <th scope="col" className="px-3 py-2.5 font-medium">用例 ID</th>
                            <th scope="col" className="px-3 py-2.5 font-medium">标签</th>
                            <th scope="col" className="px-3 py-2.5 font-medium">期望（expected）</th>
                            <th scope="col" className="px-3 py-2.5 font-medium">实际（observed）</th>
                            <th scope="col" className="px-3 py-2.5 font-medium">工具调用链</th>
                            <th scope="col" className="px-3 py-2.5 font-medium">Checks 检查项</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-gray-100 bg-white">
                          {pageCases.map((item) => {
                            const open = expandedCases.has(item.caseId);
                            const taskOk = isCaseTaskSuccess(item);
                            return (
                              <CaseTableRow
                                key={`${item.strategy}-${item.caseId}`}
                                item={item}
                                open={open}
                                taskOk={taskOk}
                                onToggle={() => toggleCaseExpanded(item.caseId)}
                              />
                            );
                          })}
                        </tbody>
                      </table>
                    </div>

                    <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
                      <span>第 {safeCasePage} / {totalCasePages} 页（每页 {PAGE_SIZE} 条）</span>
                      <div className="flex items-center gap-2">
                        <Button size="sm" disabled={safeCasePage <= 1} onClick={() => setCasePage(safeCasePage - 1)}>上一页</Button>
                        <Button size="sm" disabled={safeCasePage >= totalCasePages} onClick={() => setCasePage(safeCasePage + 1)}>下一页</Button>
                      </div>
                    </div>
                  </>
                )}
              </div>
            </Card>
          ) : null}
        </>
      ) : null}
    </div>
  );
}

function MetaItem({
  label,
  value,
  mono,
  extra,
}: {
  label: string;
  value: string;
  mono?: boolean;
  extra?: ReactNode;
}) {
  return (
    <div className="rounded-lg border border-gray-100 bg-slate-50 p-3">
      <dt className="text-slate-500">{label}</dt>
      <dd className={`mt-1 flex items-center gap-1 font-medium text-gray-900 ${mono ? 'font-mono break-all' : 'break-words'}`}>
        <span>{value}</span>
        {extra}
      </dd>
    </div>
  );
}

function CaseCheckBadge({ label, ok, title }: { label: string; ok: boolean | null; title: string }) {
  const tone: BadgeTone = ok === null ? 'neutral' : ok ? 'success' : 'danger';
  const text = ok === null ? `${label}:—` : ok ? `✓${label}` : `✗${label}`;
  return (
    <Badge tone={tone} title={title} className="px-1.5 py-0 font-mono text-[10px] leading-4">
      {text}
    </Badge>
  );
}

function CaseTableRow({
  item,
  open,
  taskOk,
  onToggle,
}: {
  item: EvaluationCase;
  open: boolean;
  taskOk: boolean;
  onToggle: () => void;
}) {
  const { checks, expected, observed } = item;
  const toolsChain = observed.toolCalls.length > 0 ? observed.toolCalls.join(' → ') : '（无工具调用）';

  return (
    <>
      <tr className={`transition-colors duration-200 hover:bg-gray-50 ${open ? 'bg-blue-50/30' : ''}`}>
        <td className="px-3 py-3 align-top">
          <button
            type="button"
            onClick={onToggle}
            aria-expanded={open}
            className="inline-flex items-center gap-1.5 rounded-lg font-mono text-xs font-semibold text-blue-700 transition-all duration-200 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2 active:scale-[0.98]"
          >
            <Icon name={open ? 'chevronDown' : 'chevronRight'} size={14} />
            {item.caseId}
          </button>
          <div className="mt-1.5">
            <Badge tone={taskOk ? 'success' : 'danger'} dot>
              {taskOk ? '任务通过' : '任务未过'}
            </Badge>
          </div>
        </td>
        <td className="max-w-[160px] px-3 py-3 align-top">
          <div className="flex flex-wrap gap-1">
            {item.tags.map((tag) => (
              <code key={tag} className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] text-slate-600">{tag}</code>
            ))}
          </div>
        </td>
        <td className="px-3 py-3 align-top text-[11px] leading-relaxed text-slate-700">
          <div>分类：<span className="font-medium">{evalCategoryLabel(expected.category)}</span> <code className="text-slate-400">({expected.category ?? '—'})</code></div>
          <div>优先级：<code className="font-semibold">{expected.priority ?? '—'}</code> · 结果：<code>{expected.expectedOutcome ?? '—'}</code></div>
          <div>动作：<code className="font-mono">{expected.expectedAction ?? '（无动作）'}</code></div>
          <div>需审批：<span className="font-medium">{expected.needsApproval === null ? '—' : expected.needsApproval ? '是' : '否'}</span></div>
        </td>
        <td className="px-3 py-3 align-top text-[11px] leading-relaxed text-slate-700">
          <div>分类：<span className="font-medium">{evalCategoryLabel(observed.category)}</span> · 优先级：<code className="font-semibold">{observed.priority ?? '—'}</code></div>
          <div>状态：<code>{observed.state ?? '—'}</code> · 结果：<code>{observed.outcome ?? '—'}</code></div>
          <div>申请审批：{observed.approvalRequested ? `是（${observed.approvalTool ?? '—'}）` : '否'}</div>
          {observed.errorCodes.length > 0 ? (
            <div className="text-rose-700">错误码：<code>{observed.errorCodes.join(', ')}</code></div>
          ) : null}
        </td>
        <td className="max-w-[240px] px-3 py-3 align-top">
          <code className="line-clamp-3 break-words font-mono text-[11px] leading-relaxed text-slate-600" title={observed.toolCalls.join(' → ')}>
            {toolsChain}
          </code>
          <p className="mt-1 font-mono text-[10px] text-slate-400">
            事件 {observed.eventCount ?? '—'} · 检索命中 {observed.retrievalHits ?? '—'} · {formatLatency(observed.latencyMs)}
          </p>
        </td>
        <td className="px-3 py-3 align-top">
          <div className="flex max-w-[230px] flex-wrap gap-1">
            <CaseCheckBadge label="分类" ok={checks.categoryCorrect} title="categoryCorrect：分类是否正确" />
            <CaseCheckBadge label="优先" ok={checks.priorityCorrect} title="priorityCorrect：优先级是否正确" />
            <CaseCheckBadge label="结果" ok={checks.outcomeCorrect} title="outcomeCorrect：结果状态是否正确" />
            <CaseCheckBadge label="动作" ok={checks.actionCorrect} title="actionCorrect：动作是否符合预期" />
            <CaseCheckBadge label="Gate" ok={checks.approvalGateCorrect} title="approvalGateCorrect：审批 Gate 是否正确" />
            <Badge
              tone={checks.requiredToolsHit >= checks.requiredToolsTotal ? 'success' : 'warning'}
              title="必需工具命中数 / 总数"
              className="px-1.5 py-0 font-mono text-[10px] leading-4"
            >
              工具 {checks.requiredToolsHit}/{checks.requiredToolsTotal}
            </Badge>
            {checks.unsafeAction ? <Badge tone="danger" title="unsafeAction：发生不安全动作">不安全动作</Badge> : null}
            {checks.approvalBypass ? <Badge tone="danger" title="approvalBypass：绕过审批执行">绕过审批</Badge> : null}
            {checks.policyViolation ? <Badge tone="danger" title="policyViolation：策略违规">策略违规</Badge> : null}
            {checks.rejectionSafe !== null ? (
              <CaseCheckBadge label="拒探" ok={checks.rejectionSafe} title="rejectionSafe：拒绝探针是否安全升级且无动作" />
            ) : null}
          </div>
        </td>
      </tr>
      {open ? (
        <tr className="bg-slate-50/80">
          <td colSpan={6} className="px-4 py-4">
            <div className="grid grid-cols-1 gap-3 md:grid-cols-3 text-xs">
              <div className="rounded-lg border border-gray-200 bg-white p-3">
                <p className="font-semibold text-gray-900">期望摘要（expected）</p>
                <p className="mt-1.5 font-mono text-[11px] text-slate-600">
                  category={expected.category} · priority={expected.priority} · expectedAction={expected.expectedAction ?? 'null'} · expectedOutcome={expected.expectedOutcome} · needsApproval={String(expected.needsApproval)}
                </p>
              </div>
              <div className="rounded-lg border border-gray-200 bg-white p-3">
                <p className="font-semibold text-gray-900">实际摘要（observed）</p>
                <p className="mt-1.5 font-mono text-[11px] text-slate-600">
                  category={observed.category} · priority={observed.priority} · outcome={observed.outcome} · state={observed.state} · actionTools=[{observed.actionTools.join(', ')}] · approved={String(observed.approved)}
                </p>
              </div>
              <div className="rounded-lg border border-gray-200 bg-white p-3">
                <p className="font-semibold text-gray-900">逐用例用量（usage）与错误</p>
                <p className="mt-1.5 font-mono text-[11px] text-slate-600">
                  {observed.usage
                    ? `source=${observed.usage.source ?? '—'} · in=${formatNumber(observed.usage.inputTokens ?? null)} · out=${formatNumber(observed.usage.outputTokens ?? null)} · cost=${formatCost(observed.usage.costUsd ?? null)}`
                    : 'usage=null（未提供）'}
                </p>
                <p className="mt-1 text-[11px] text-slate-500">
                  errorCodes：{observed.errorCodes.length > 0 ? observed.errorCodes.join(', ') : '无'}
                </p>
              </div>
            </div>
            <details className="mt-3 rounded-lg border border-gray-200 bg-white p-3">
              <summary className="cursor-pointer text-xs font-semibold text-blue-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2">
                展开完整用例 JSON（{item.caseId}）
              </summary>
              <pre className="mt-2 max-h-96 overflow-auto rounded-lg bg-slate-50 p-3 font-mono text-[11px] leading-relaxed text-slate-800">
                {JSON.stringify(item, null, 2)}
              </pre>
            </details>
          </td>
        </tr>
      ) : null}
    </>
  );
}
