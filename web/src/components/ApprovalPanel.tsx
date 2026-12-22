import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  decideApproval,
  getApproval,
  resumeRun,
  toErrorMessage,
} from '../lib/api';
import {
  approvalStatusBadgeClass,
  approvalStatusLabel,
  formatDateTime,
  formatJson,
  isPlainObject,
  riskBadgeClass,
  riskLabel,
  stableStringify,
} from '../lib/format';
import type { AgentRunResult, ApprovalRequest, JsonObject } from '../lib/types';

interface ApprovalPanelProps {
  approvalId: string;
  runId: string;
  onResumed: (result: AgentRunResult) => void;
}

type Submitting = 'idle' | 'deciding' | 'resuming';

export function ApprovalPanel({
  approvalId,
  runId,
  onResumed,
}: ApprovalPanelProps) {
  const [approval, setApproval] = useState<ApprovalRequest | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [decidedBy, setDecidedBy] = useState('web-operator');
  const [reason, setReason] = useState('');
  const [argsText, setArgsText] = useState('');
  const [submitting, setSubmitting] = useState<Submitting>('idle');
  const [validationError, setValidationError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [resumePending, setResumePending] = useState(false);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const data = await getApproval(approvalId);
      setApproval(data);
      setArgsText(JSON.stringify(data.args, null, 2));
    } catch (error) {
      setApproval(null);
      setLoadError(toErrorMessage(error));
    } finally {
      setLoading(false);
    }
  }, [approvalId]);

  useEffect(() => {
    void load();
  }, [load]);

  const argsState = useMemo(() => {
    if (!approval) {
      return { valid: true, modified: false };
    }
    try {
      const parsed: unknown = JSON.parse(argsText);
      if (!isPlainObject(parsed)) {
        return { valid: false, modified: true };
      }
      return {
        valid: true,
        modified: stableStringify(parsed) !== stableStringify(approval.args),
      };
    } catch {
      return { valid: false, modified: true };
    }
  }, [argsText, approval]);

  const handleDecide = useCallback(
    async (decision: 'approved' | 'rejected') => {
      if (!approval || submitting !== 'idle') {
        return;
      }
      setValidationError(null);
      setActionError(null);
      setSuccessMessage(null);

      const operator = decidedBy.trim();
      if (!operator) {
        setValidationError('请填写审批人标识');
        return;
      }

      let modifiedArgs: JsonObject | undefined;
      if (decision === 'approved') {
        let parsed: unknown;
        try {
          parsed = JSON.parse(argsText);
        } catch {
          setValidationError(
            '参数 JSON 解析失败，请检查格式后重试（未发送任何请求）',
          );
          return;
        }
        if (!isPlainObject(parsed)) {
          setValidationError(
            '参数必须是 JSON 对象，例如 {"softwareId":"SW-7ZIP"}（未发送任何请求）',
          );
          return;
        }
        if (stableStringify(parsed) !== stableStringify(approval.args)) {
          modifiedArgs = parsed as unknown as JsonObject;
        }
      }

      const trimmedReason = reason.trim();
      setSubmitting('deciding');
      let decided: ApprovalRequest;
      try {
        decided = await decideApproval(approval.id, {
          decision,
          decidedBy: operator,
          ...(trimmedReason ? { reason: trimmedReason } : {}),
          ...(modifiedArgs ? { modifiedArgs } : {}),
        });
      } catch (error) {
        setSubmitting('idle');
        setActionError(toErrorMessage(error));
        return;
      }
      setApproval(decided);

      setSubmitting('resuming');
      try {
        const result = await resumeRun(runId);
        setSubmitting('idle');
        setResumePending(false);
        setSuccessMessage(
          decision === 'approved' ? '已批准并恢复运行' : '已拒绝并恢复运行',
        );
        onResumed(result);
      } catch (error) {
        setSubmitting('idle');
        setResumePending(true);
        setActionError(`审批已提交，但恢复运行失败：${toErrorMessage(error)}`);
      }
    },
    [approval, argsText, decidedBy, onResumed, reason, runId, submitting],
  );

  const handleRetryResume = useCallback(async () => {
    if (submitting !== 'idle') {
      return;
    }
    setActionError(null);
    setSubmitting('resuming');
    try {
      const result = await resumeRun(runId);
      setSubmitting('idle');
      setResumePending(false);
      setSuccessMessage('已恢复运行');
      onResumed(result);
    } catch (error) {
      setSubmitting('idle');
      setActionError(`恢复运行失败：${toErrorMessage(error)}`);
    }
  }, [onResumed, runId, submitting]);

  if (loading) {
    return (
      <section className="rounded-xl border border-amber-200 bg-amber-50/50 p-4">
        <h2 className="text-sm font-semibold text-amber-900">审批 Gate</h2>
        <p className="mt-2 text-xs text-slate-600">正在加载审批单…</p>
      </section>
    );
  }

  if (loadError || !approval) {
    return (
      <section className="rounded-xl border border-amber-200 bg-amber-50/50 p-4">
        <h2 className="text-sm font-semibold text-amber-900">审批 Gate</h2>
        <p className="mt-2 rounded-md bg-rose-50 px-3 py-2 text-xs text-rose-700">
          加载审批单失败：{loadError ?? '未知错误'}
        </p>
        <button
          type="button"
          onClick={() => void load()}
          className="mt-2 rounded-md border border-slate-300 px-3 py-1.5 text-xs text-slate-700 hover:bg-white"
        >
          重试加载
        </button>
      </section>
    );
  }

  const busy = submitting !== 'idle';
  const pending = approval.status === 'pending';

  return (
    <section className="rounded-xl border border-amber-300 bg-amber-50/60 p-4 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-sm font-semibold text-amber-950">审批 Gate</h2>
          <span
            className={`rounded-full px-2 py-0.5 text-xs font-medium ${approvalStatusBadgeClass(
              approval.status,
            )}`}
          >
            {approvalStatusLabel(approval.status)}
          </span>
          <span
            className={`rounded-full px-2 py-0.5 text-xs font-medium ${riskBadgeClass(
              approval.risk,
            )}`}
          >
            {riskLabel(approval.risk)}
          </span>
        </div>
        <span className="font-mono text-[11px] text-slate-500">
          {approval.id}
        </span>
      </div>

      <dl className="mt-3 grid grid-cols-1 gap-x-4 gap-y-1 text-xs text-slate-700 sm:grid-cols-2">
        <div>
          <dt className="inline text-slate-500">工具：</dt>
          <dd className="inline font-mono">{approval.tool}</dd>
        </div>
        <div>
          <dt className="inline text-slate-500">请求时间：</dt>
          <dd className="inline">{formatDateTime(approval.requestedAt)}</dd>
        </div>
        <div className="sm:col-span-2">
          <dt className="inline text-slate-500">摘要：</dt>
          <dd className="inline">{approval.summary}</dd>
        </div>
        {approval.decidedBy ? (
          <div>
            <dt className="inline text-slate-500">审批人：</dt>
            <dd className="inline">{approval.decidedBy}</dd>
          </div>
        ) : null}
        {approval.decidedAt ? (
          <div>
            <dt className="inline text-slate-500">决定时间：</dt>
            <dd className="inline">{formatDateTime(approval.decidedAt)}</dd>
          </div>
        ) : null}
      </dl>

      {approval.originalArgs ? (
        <div className="mt-3">
          <p className="text-xs font-medium text-slate-600">原始参数</p>
          <pre className="mt-1 max-h-40 overflow-auto rounded-md bg-white p-2 text-[11px] text-slate-700">
            {formatJson(approval.originalArgs)}
          </pre>
        </div>
      ) : null}

      <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div>
          <label
            className="mb-1 block text-xs font-medium text-slate-700"
            htmlFor="approval-decided-by"
          >
            审批人
          </label>
          <input
            id="approval-decided-by"
            value={decidedBy}
            onChange={(event) => setDecidedBy(event.target.value)}
            disabled={!pending || busy}
            className="w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm outline-none focus:border-slate-900 disabled:bg-slate-100"
          />
        </div>
        <div>
          <label
            className="mb-1 block text-xs font-medium text-slate-700"
            htmlFor="approval-reason"
          >
            原因（可选）
          </label>
          <input
            id="approval-reason"
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            disabled={!pending || busy}
            placeholder="例如：已与申请人确认"
            className="w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm outline-none focus:border-slate-900 disabled:bg-slate-100"
          />
        </div>
      </div>

      <div className="mt-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label
            className="block text-xs font-medium text-slate-700"
            htmlFor="approval-args"
          >
            参数 JSON（可编辑，修改后批准将作为 modifiedArgs 发送）
          </label>
          {!argsState.valid ? (
            <span className="text-[11px] font-medium text-rose-700">
              JSON 非法
            </span>
          ) : argsState.modified ? (
            <span className="text-[11px] font-medium text-amber-800">
              参数已修改
            </span>
          ) : (
            <span className="text-[11px] text-slate-500">与原始参数一致</span>
          )}
        </div>
        <textarea
          id="approval-args"
          value={argsText}
          onChange={(event) => setArgsText(event.target.value)}
          rows={6}
          spellCheck={false}
          disabled={!pending || busy}
          className="mt-1 w-full rounded-md border border-slate-300 bg-white p-2 font-mono text-xs outline-none focus:border-slate-900 disabled:bg-slate-100"
        />
      </div>

      {validationError ? (
        <p className="mt-3 rounded-md bg-rose-50 px-3 py-2 text-xs text-rose-700">
          {validationError}
        </p>
      ) : null}
      {actionError ? (
        <p className="mt-3 rounded-md bg-rose-50 px-3 py-2 text-xs text-rose-700">
          {actionError}
        </p>
      ) : null}
      {successMessage ? (
        <p className="mt-3 rounded-md bg-emerald-50 px-3 py-2 text-xs text-emerald-700">
          {successMessage}
        </p>
      ) : null}

      {pending ? (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void handleDecide('rejected')}
            disabled={busy}
            className="rounded-md bg-slate-900 px-3 py-2 text-xs font-medium text-white transition hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {submitting === 'deciding' ? '提交中…' : '拒绝（安全默认）'}
          </button>
          <button
            type="button"
            onClick={() => void handleDecide('approved')}
            disabled={busy}
            className="rounded-md border border-amber-400 bg-white px-3 py-2 text-xs font-medium text-amber-900 transition hover:bg-amber-100 disabled:cursor-not-allowed disabled:opacity-60"
          >
            批准并执行
          </button>
          <span className="text-[11px] text-slate-600">
            默认安全行为是拒绝；批准将执行高风险工具
            {approval.tool}。
          </span>
        </div>
      ) : null}

      {resumePending ? (
        <button
          type="button"
          onClick={() => void handleRetryResume()}
          disabled={busy}
          className="mt-3 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {submitting === 'resuming' ? '恢复中…' : '重试恢复运行'}
        </button>
      ) : null}

      {submitting === 'resuming' ? (
        <p className="mt-2 text-xs text-slate-600">正在恢复运行…</p>
      ) : null}
    </section>
  );
}
