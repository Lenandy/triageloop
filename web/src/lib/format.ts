/** 纯展示工具函数：格式化、中文标签、样式类名。 */

import type {
  AgentOutcome,
  AgentState,
  ApprovalStatus,
  RunOutcomeSummary,
  TicketChannel,
  TicketStatus,
  ToolRisk,
  TraceEventType,
} from './types';

export function isPlainObject(
  value: unknown,
): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function readString(
  source: Record<string, unknown> | undefined,
  key: string,
): string | undefined {
  if (!source) {
    return undefined;
  }
  const value = source[key];
  return typeof value === 'string' ? value : undefined;
}

export function readNumber(
  source: Record<string, unknown> | undefined,
  key: string,
): number | undefined {
  if (!source) {
    return undefined;
  }
  const value = source[key];
  return typeof value === 'number' && Number.isFinite(value)
    ? value
    : undefined;
}

export function readBoolean(
  source: Record<string, unknown> | undefined,
  key: string,
): boolean | undefined {
  if (!source) {
    return undefined;
  }
  const value = source[key];
  return typeof value === 'boolean' ? value : undefined;
}

export function readRecord(
  source: Record<string, unknown> | undefined,
  key: string,
): Record<string, unknown> | undefined {
  if (!source) {
    return undefined;
  }
  const value = source[key];
  return isPlainObject(value) ? value : undefined;
}

export function readArray(
  source: Record<string, unknown> | undefined,
  key: string,
): unknown[] | undefined {
  if (!source) {
    return undefined;
  }
  const value = source[key];
  return Array.isArray(value) ? value : undefined;
}

export function formatJson(value: unknown): string {
  try {
    const text = JSON.stringify(value, null, 2);
    return text ?? String(value);
  } catch {
    return String(value);
  }
}

export function compactJson(value: unknown, maxLength = 120): string {
  let text: string;
  try {
    text = JSON.stringify(value) ?? String(value);
  } catch {
    text = String(value);
  }
  return text.length > maxLength ? `${text.slice(0, maxLength)}…` : text;
}

/** 稳定序列化（键排序），用于深度比较两个 JSON 值。 */
export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value) ?? 'null';
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableStringify(item)).join(',')}]`;
  }
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  return `{${keys
    .map((key) => `${JSON.stringify(key)}:${stableStringify(record[key])}`)
    .join(',')}}`;
}

export function formatDateTime(iso: string | undefined): string {
  if (!iso) {
    return '—';
  }
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  return date.toLocaleString('zh-CN', { hour12: false });
}

export function summarize(text: string, maxLength = 60): string {
  const normalized = text.replace(/\s+/g, ' ').trim();
  return normalized.length > maxLength
    ? `${normalized.slice(0, maxLength)}…`
    : normalized;
}

const CATEGORY_RULES: ReadonlyArray<{
  label: string;
  keywords: readonly string[];
}> = [
  { label: '账号锁定', keywords: ['锁', 'locked', '解锁', '密码'] },
  { label: '网络/VPN', keywords: ['vpn', '网络', '连不上', '断网', '掉线'] },
  { label: '软件安装', keywords: ['安装', '软件', 'install'] },
  { label: '权限申请', keywords: ['权限', '授权', 'permission'] },
  { label: '服务故障', keywords: ['服务', '故障', '宕机', '报错'] },
  { label: '设备问题', keywords: ['设备', '电脑', '打印机', '蓝屏'] },
];

/** 从工单消息推断一个简短类别标签（后端 Ticket 无 category 字段）。 */
export function deriveCategory(message: string): string {
  const normalized = message.toLowerCase();
  for (const rule of CATEGORY_RULES) {
    if (rule.keywords.some((keyword) => normalized.includes(keyword))) {
      return rule.label;
    }
  }
  return '其他';
}

export function ticketStatusLabel(status: TicketStatus): string {
  switch (status) {
    case 'new':
      return '新建';
    case 'in_progress':
      return '处理中';
    case 'awaiting_approval':
      return '待审批';
    case 'closed':
      return '已关闭';
    case 'escalated':
      return '已升级';
    default:
      return status;
  }
}

export function ticketStatusBadgeClass(status: TicketStatus): string {
  switch (status) {
    case 'new':
      return 'bg-slate-100 text-slate-700';
    case 'in_progress':
      return 'bg-blue-100 text-blue-700';
    case 'awaiting_approval':
      return 'bg-amber-100 text-amber-800';
    case 'closed':
      return 'bg-emerald-100 text-emerald-700';
    case 'escalated':
      return 'bg-rose-100 text-rose-700';
    default:
      return 'bg-slate-100 text-slate-700';
  }
}

export function agentStateLabel(state: AgentState | undefined): string {
  return state ?? '—';
}

export function agentStateBadgeClass(state: AgentState | undefined): string {
  switch (state) {
    case 'Closed':
      return 'bg-emerald-100 text-emerald-700';
    case 'Escalated':
      return 'bg-rose-100 text-rose-700';
    case 'AwaitApproval':
      return 'bg-amber-100 text-amber-800';
    case undefined:
      return 'bg-slate-100 text-slate-600';
    default:
      return 'bg-blue-100 text-blue-700';
  }
}

export function outcomeLabel(
  outcome: AgentOutcome | RunOutcomeSummary | string | null | undefined,
): string {
  switch (outcome) {
    case 'resolved':
      return '已解决';
    case 'escalate':
      return '已升级';
    case 'awaiting_approval':
      return '待审批';
    case 'in_progress':
      return '进行中';
    default:
      return '—';
  }
}

export function outcomeBadgeClass(
  outcome: AgentOutcome | RunOutcomeSummary | string | null | undefined,
): string {
  switch (outcome) {
    case 'resolved':
      return 'bg-emerald-50 text-emerald-700 border-emerald-200';
    case 'escalate':
      return 'bg-rose-50 text-rose-700 border-rose-200';
    case 'awaiting_approval':
      return 'bg-amber-50 text-amber-800 border-amber-200';
    case 'in_progress':
      return 'bg-blue-50 text-blue-700 border-blue-200';
    default:
      return 'bg-slate-50 text-slate-600 border-slate-200';
  }
}

export function traceEventTypeLabel(type: TraceEventType): string {
  switch (type) {
    case 'state_transition':
      return '状态迁移';
    case 'retrieval':
      return '检索';
    case 'tool_call':
      return '工具调用';
    case 'tool_result':
      return '工具结果';
    case 'diagnosis':
      return '诊断';
    case 'approval_requested':
      return '审批请求';
    case 'approval_decision':
      return '审批决定';
    case 'action_executed':
      return '动作执行';
    case 'verification':
      return '验证';
    case 'structured_output':
      return '结构化输出';
    case 'llm_call':
      return '模型调用';
    case 'error':
      return '错误';
    default:
      return type;
  }
}

export function traceEventTypeBadgeClass(type: TraceEventType): string {
  switch (type) {
    case 'state_transition':
      return 'bg-indigo-100 text-indigo-700';
    case 'retrieval':
      return 'bg-sky-100 text-sky-700';
    case 'tool_call':
    case 'tool_result':
      return 'bg-violet-100 text-violet-700';
    case 'diagnosis':
      return 'bg-teal-100 text-teal-700';
    case 'approval_requested':
    case 'approval_decision':
      return 'bg-amber-100 text-amber-800';
    case 'action_executed':
      return 'bg-blue-100 text-blue-700';
    case 'verification':
      return 'bg-emerald-100 text-emerald-700';
    case 'error':
      return 'bg-rose-100 text-rose-700';
    default:
      return 'bg-slate-100 text-slate-700';
  }
}

export function docTypeLabel(docType: string): string {
  switch (docType) {
    case 'runbook':
      return '运行手册';
    case 'policy':
      return '政策';
    case 'history_ticket':
      return '历史工单';
    default:
      return docType;
  }
}

export function channelLabel(channel: TicketChannel): string {
  switch (channel) {
    case 'portal':
      return '门户';
    case 'email':
      return '邮件';
    case 'chat':
      return '在线聊天';
    case 'phone':
      return '电话';
    default:
      return channel;
  }
}

export function riskLabel(risk: ToolRisk | string): string {
  return risk === 'high' ? '高风险' : '低风险';
}

export function riskBadgeClass(risk: ToolRisk | string): string {
  return risk === 'high'
    ? 'bg-rose-100 text-rose-700'
    : 'bg-slate-100 text-slate-700';
}

export function approvalStatusLabel(status: ApprovalStatus): string {
  switch (status) {
    case 'pending':
      return '待审批';
    case 'approved':
      return '已批准';
    case 'rejected':
      return '已拒绝';
    default:
      return status;
  }
}

export function approvalStatusBadgeClass(status: ApprovalStatus): string {
  switch (status) {
    case 'pending':
      return 'bg-amber-50 text-amber-800';
    case 'approved':
      return 'bg-emerald-50 text-emerald-700';
    case 'rejected':
      return 'bg-rose-50 text-rose-700';
    default:
      return 'bg-slate-100 text-slate-700';
  }
}

// ---------- 新增格式化辅助（契约 v1） ----------

export function formatPercent(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return '—';
  }
  const scaled = value * 100;
  const rounded = Math.abs(scaled) >= 100 ? Number(scaled.toFixed(1)) : Number(scaled.toFixed(2));
  return `${rounded}%`;
}

export function formatNumber(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return '—';
  }
  return value.toLocaleString('zh-CN');
}

export function formatDecimal(
  value: number | null | undefined,
  digits = 2,
): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return '—';
  }
  return value.toFixed(digits);
}

export function formatLatency(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) {
    return '—';
  }
  if (ms < 1000) {
    return `${Number(ms.toFixed(1))} ms`;
  }
  return `${(ms / 1000).toFixed(2)} s`;
}

/** 成本仅在非 null 时展示数值；null 一律返回 —，不伪造 0。 */
export function formatCost(usd: number | null | undefined): string {
  if (usd === null || usd === undefined || !Number.isFinite(usd)) {
    return '—';
  }
  if (usd === 0) {
    return '$0';
  }
  return `$${Number(usd.toFixed(8)).toString()}`;
}

export function agentStateZh(state: AgentState | string | undefined | null): string {
  switch (state) {
    case 'Triage':
      return '分诊';
    case 'Investigate':
      return '排查';
    case 'Diagnose':
      return '诊断';
    case 'AwaitApproval':
      return '等待审批';
    case 'Act':
      return '执行动作';
    case 'Verify':
      return '验证';
    case 'Closed':
      return '已关闭';
    case 'Escalated':
      return '已升级';
    default:
      return state ?? '—';
  }
}

export function auditActionLabel(action: string): string {
  switch (action) {
    case 'ticket.create':
      return '创建工单';
    case 'ticket.run':
      return '运行工单';
    case 'ticket.stream':
      return '订阅运行流';
    case 'approval.decide':
      return '审批决定';
    case 'run.resume':
      return '恢复运行';
    case 'tenant.create':
      return '初始化租户';
    case 'tenant.reset':
      return '重置租户';
    case 'auth.failure':
      return '认证失败';
    case 'auth.forbidden':
      return '越权拒绝';
    case 'rate.limited':
      return '触发限流';
    default:
      return action;
  }
}

export function usageSourceLabel(source: string | undefined | null): string {
  switch (source) {
    case 'none':
      return '无运行用量';
    case 'fake':
      return 'FakeLlm（无真实用量）';
    case 'provider':
      return '模型供应商计量';
    case 'unavailable':
      return '用量不可用';
    case 'mixed':
      return '混合来源';
    default:
      return source ?? '—';
  }
}

export function evalCategoryLabel(category: string | null | undefined): string {
  switch (category) {
    case 'account_lock':
      return '账号锁定';
    case 'vpn_issue':
      return 'VPN 问题';
    case 'software_access':
      return '软件/权限';
    case 'out_of_scope':
      return '超范围';
    default:
      return category ?? '—';
  }
}

export function outcomeSummaryFromState(
  state: string | undefined | null,
): RunOutcomeSummary | undefined {
  switch (state) {
    case 'Closed':
      return 'resolved';
    case 'Escalated':
      return 'escalate';
    case 'AwaitApproval':
      return 'awaiting_approval';
    default:
      return undefined;
  }
}

export type TraceBadgeTone =
  | 'neutral'
  | 'info'
  | 'success'
  | 'warning'
  | 'danger'
  | 'violet';

export function traceEventBadgeTone(type: TraceEventType): TraceBadgeTone {
  switch (type) {
    case 'state_transition':
      return 'info';
    case 'retrieval':
      return 'info';
    case 'tool_call':
    case 'tool_result':
      return 'violet';
    case 'diagnosis':
      return 'warning';
    case 'approval_requested':
    case 'approval_decision':
      return 'warning';
    case 'action_executed':
      return 'info';
    case 'verification':
      return 'success';
    case 'error':
      return 'danger';
    default:
      return 'neutral';
  }
}
