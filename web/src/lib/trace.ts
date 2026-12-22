/** 从 RunTrace 事件派生展示数据：证据引用、事件摘要、待审批识别。 */

import {
  compactJson,
  isPlainObject,
  readArray,
  readBoolean,
  readNumber,
  readRecord,
  readString,
} from './format';
import type { AgentState, TraceEvent } from './types';

export interface EvidenceItem {
  ref: string;
  docId: string;
  chunkId: string;
  title: string;
  docType: string;
  snippet: string;
  score: number;
  cited: boolean;
}

export interface EvidenceView {
  items: EvidenceItem[];
  orphanRefs: string[];
  citedCount: number;
}

export function evidenceRef(docId: string, chunkId: string): string {
  return `${docId}#${chunkId}`;
}

function parseEvidence(value: unknown): EvidenceItem | null {
  if (!isPlainObject(value)) {
    return null;
  }
  const docId = readString(value, 'docId');
  const chunkId = readString(value, 'chunkId');
  if (!docId || !chunkId) {
    return null;
  }
  return {
    ref: evidenceRef(docId, chunkId),
    docId,
    chunkId,
    title: readString(value, 'title') ?? docId,
    docType: readString(value, 'docType') ?? 'runbook',
    snippet: readString(value, 'snippet') ?? '',
    score: readNumber(value, 'score') ?? 0,
    cited: false,
  };
}

/**
 * 汇总所有 retrieval 事件的检索结果，并与 diagnosis.evidenceRefs 关联。
 * 被引用的条目排在前面并高亮；引用了但检索结果里没有的 ref 单独列出。
 */
export function collectEvidence(events: TraceEvent[]): EvidenceView {
  const byRef = new Map<string, EvidenceItem>();
  const cited = new Set<string>();

  for (const event of events) {
    if (event.type === 'retrieval') {
      const results = readArray(event.payload, 'results') ?? [];
      for (const raw of results) {
        const item = parseEvidence(raw);
        if (!item) {
          continue;
        }
        const existing = byRef.get(item.ref);
        if (!existing || item.score > existing.score) {
          byRef.set(item.ref, item);
        }
      }
    }
    if (event.type === 'diagnosis') {
      const diagnosis = readRecord(event.payload, 'diagnosis');
      const refs = readArray(diagnosis, 'evidenceRefs') ?? [];
      for (const ref of refs) {
        if (typeof ref === 'string' && ref.length > 0) {
          cited.add(ref);
        }
      }
    }
  }

  const items = [...byRef.values()].map((item) => ({
    ...item,
    cited: cited.has(item.ref),
  }));
  items.sort((a, b) => {
    if (a.cited !== b.cited) {
      return a.cited ? -1 : 1;
    }
    return b.score - a.score;
  });

  const orphanRefs = [...cited].filter((ref) => !byRef.has(ref)).sort();

  return { items, orphanRefs, citedCount: cited.size };
}

/** 找到最近一个尚未产生 approval_decision 的审批请求 ID。 */
export function findPendingApprovalId(
  events: TraceEvent[],
): string | undefined {
  const decided = new Set<string>();
  for (const event of events) {
    if (event.type === 'approval_decision') {
      const approvalId = readString(event.payload, 'approvalId');
      if (approvalId) {
        decided.add(approvalId);
      }
    }
  }
  let pending: string | undefined;
  for (const event of events) {
    if (event.type === 'approval_requested') {
      const approvalId = readString(event.payload, 'approvalId');
      if (approvalId && !decided.has(approvalId)) {
        pending = approvalId;
      }
    }
  }
  return pending;
}

export function lastEventState(
  events: TraceEvent[],
): AgentState | undefined {
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const state = events[index]?.state;
    if (state) {
      return state;
    }
  }
  return undefined;
}

export type SummaryTone = 'neutral' | 'info' | 'success' | 'warn' | 'error';

export interface EventSummary {
  title: string;
  lines: string[];
  tone: SummaryTone;
}

function pushIf(lines: string[], label: string, value: string | undefined) {
  if (value && value.trim().length > 0) {
    lines.push(`${label}：${value}`);
  }
}

function decisionLabel(decision: string | undefined): string {
  switch (decision) {
    case 'approved':
      return '批准';
    case 'rejected':
      return '拒绝';
    default:
      return decision ?? '未知';
  }
}

export function describeEvent(event: TraceEvent): EventSummary {
  const payload = event.payload;
  const lines: string[] = [];

  switch (event.type) {
    case 'state_transition': {
      const from = readString(payload, 'from') ?? '—';
      const to = readString(payload, 'to') ?? event.state ?? '—';
      pushIf(lines, '原因', readString(payload, 'reason'));
      return { title: `状态迁移：${from} → ${to}`, lines, tone: 'info' };
    }
    case 'retrieval': {
      const results = readArray(payload, 'results') ?? [];
      pushIf(lines, '查询', readString(payload, 'query'));
      lines.push(`命中证据：${results.length} 条`);
      return { title: '知识检索', lines, tone: 'info' };
    }
    case 'tool_call': {
      const tool = readString(payload, 'tool') ?? '未知工具';
      lines.push(`参数：${compactJson(payload.args)}`);
      pushIf(lines, '审批', readString(payload, 'approvalId'));
      return { title: `调用工具：${tool}`, lines, tone: 'neutral' };
    }
    case 'tool_result': {
      const tool = readString(payload, 'tool') ?? '未知工具';
      const ok = readBoolean(payload, 'ok');
      const summary = readString(payload, 'summary');
      pushIf(lines, '结果', summary);
      pushIf(lines, '错误', readString(payload, 'error'));
      pushIf(lines, '错误码', readString(payload, 'errorCode'));
      const duration = readNumber(payload, 'durationMs');
      if (duration !== undefined) {
        lines.push(`耗时：${duration} ms`);
      }
      return {
        title: `工具结果：${tool}（${ok === false ? '失败' : '成功'}）`,
        lines,
        tone: ok === false ? 'error' : 'success',
      };
    }
    case 'diagnosis': {
      const diagnosis = readRecord(payload, 'diagnosis');
      const summary = readString(diagnosis, 'summary') ?? '（无摘要）';
      pushIf(lines, '根因', readString(diagnosis, 'rootCause'));
      const refs = readArray(diagnosis, 'evidenceRefs') ?? [];
      lines.push(`引用证据：${refs.length} 条`);
      const outcome = readString(diagnosis, 'outcome');
      if (outcome) {
        lines.push(`结论：${outcome === 'resolve' ? '可解决' : '需升级'}`);
      }
      const proposed = readRecord(diagnosis, 'proposedAction');
      const tool = readString(proposed, 'tool');
      if (tool) {
        lines.push(`建议动作：${tool} ${compactJson(proposed?.args)}`);
      }
      if (readBoolean(payload, 'limitReached') === true) {
        lines.push('已达工具步数上限');
      }
      return { title: `诊断：${summary}`, lines, tone: 'warn' };
    }
    case 'approval_requested': {
      const tool = readString(payload, 'tool') ?? '未知工具';
      const risk = readString(payload, 'risk');
      pushIf(lines, '摘要', readString(payload, 'summary'));
      lines.push(`参数：${compactJson(payload.args)}`);
      pushIf(lines, '审批单', readString(payload, 'approvalId'));
      return {
        title: `请求审批：${tool}（${risk === 'high' ? '高风险' : '低风险'}）`,
        lines,
        tone: 'warn',
      };
    }
    case 'approval_decision': {
      const decision = readString(payload, 'decision');
      const decidedBy = readString(payload, 'decidedBy') ?? '未知';
      pushIf(lines, '原因', readString(payload, 'reason'));
      if (readBoolean(payload, 'modified') === true) {
        lines.push('参数已被审批人修改');
      }
      return {
        title: `审批决定：${decisionLabel(decision)}（${decidedBy}）`,
        lines,
        tone: decision === 'approved' ? 'success' : 'error',
      };
    }
    case 'action_executed': {
      const tool = readString(payload, 'tool') ?? '未知工具';
      const ok = readBoolean(payload, 'ok');
      pushIf(lines, '结果', readString(payload, 'summary'));
      lines.push(`参数：${compactJson(payload.args)}`);
      return {
        title: `执行动作：${tool}（${ok === false ? '失败' : '成功'}）`,
        lines,
        tone: ok === false ? 'error' : 'success',
      };
    }
    case 'verification': {
      const passed = readBoolean(payload, 'passed');
      pushIf(lines, '验证工具', readString(payload, 'verifyTool'));
      lines.push(`期望：${compactJson(payload.expected)}`);
      lines.push(`实际：${compactJson(payload.actual)}`);
      return {
        title: `验证：${passed === false ? '未通过' : '通过'}`,
        lines,
        tone: passed === false ? 'error' : 'success',
      };
    }
    case 'structured_output': {
      const task = readString(payload, 'task') ?? '未知任务';
      const phase = readString(payload, 'phase') ?? '—';
      const attempt = readNumber(payload, 'attempt');
      return {
        title: `结构化输出：${task}`,
        lines: [
          `阶段：${phase}`,
          `尝试次数：${attempt ?? '—'}`,
          ...(readBoolean(payload, 'willRetry') === true ? ['将重试'] : []),
        ],
        tone: 'neutral',
      };
    }
    case 'llm_call': {
      const task = readString(payload, 'task') ?? '未知任务';
      pushIf(lines, '模型', readString(payload, 'model'));
      const attempts = readNumber(payload, 'attempts');
      if (attempts !== undefined) {
        lines.push(`尝试次数：${attempts}`);
      }
      if (readBoolean(payload, 'repaired') === true) {
        lines.push('经过修复重试');
      }
      const latency = readNumber(payload, 'latencyMs');
      if (latency !== undefined) {
        lines.push(`耗时：${latency} ms`);
      }
      return { title: `模型调用：${task}`, lines, tone: 'neutral' };
    }
    case 'error': {
      const code = readString(payload, 'code') ?? 'ERROR';
      pushIf(lines, '信息', readString(payload, 'message'));
      return { title: `错误：${code}`, lines, tone: 'error' };
    }
    default:
      return { title: event.type, lines, tone: 'neutral' };
  }
}
