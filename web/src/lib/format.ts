/** 纯展示工具函数：格式化、中文标签、样式类名。 */

import type {
  AgentOutcome,
  AgentState,
  ApprovalStatus,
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

export function outcomeLabel(outcome: AgentOutcome | undefined): string {
  switch (outcome) {
    case 'resolved':
      return '已解决';
    case 'escalate':
      return '已升级';
    case 'awaiting_approval':
      return '待审批';
    default:
      return '—';
  }
}

export function outcomeBadgeClass(outcome: AgentOutcome | undefined): string {
  switch (outcome) {
    case 'resolved':
      return 'bg-emerald-100 text-emerald-700';
    case 'escalate':
      return 'bg-rose-100 text-rose-700';
    case 'awaiting_approval':
      return 'bg-amber-100 text-amber-800';
    default:
      return 'bg-slate-100 text-slate-600';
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
      return 'bg-amber-100 text-amber-800';
    case 'approved':
      return 'bg-emerald-100 text-emerald-700';
    case 'rejected':
      return 'bg-rose-100 text-rose-700';
    default:
      return 'bg-slate-100 text-slate-700';
  }
}
