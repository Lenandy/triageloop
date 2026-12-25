import { useCallback, useEffect, useId, useMemo, useState, type ReactNode } from 'react';
import {
  ApiError,
  decideApproval,
  getApproval,
  resumeRun,
  toErrorMessage,
} from '../lib/api';
import { notifyApprovalsChanged } from '../lib/events';
import {
  approvalStatusLabel,
  formatDateTime,
  formatJson,
  isPlainObject,
  outcomeLabel,
  riskLabel,
  stableStringify,
} from '../lib/format';
import type { AgentRunResult, ApprovalRequest, JsonObject } from '../lib/types';
import { ArgsDiff } from './ArgsDiff';
import { Icon } from './Icons';
import { Alert, Badge, Button, Card, INPUT_CLASS, LABEL_CLASS, LoadingBlock, TEXTAREA_CLASS } from './ui';
import type { BadgeTone } from './ui';
import { buildHash } from '../lib/router';

interface ApprovalPanelProps {
  approvalId: string;
  runId: string;
  defaultDecidedBy?: string;
  initialApproval?: ApprovalRequest | null;
  onResumed: (result: AgentRunResult) => void;
  onApprovalUpdated?: (approval: ApprovalRequest) => void;
  onRequestRefresh?: () => void;
  headerActions?: ReactNode;
}

type Submitting = 'idle' | 'deciding' | 'resuming';

const STATUS_TONE: Record<string, BadgeTone> = {
  pending: 'warning',
  approved: 'success',
  rejected: 'danger',
};

function resolveActionError(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 403) {
      return `无权限提交审批决定（HTTP 403，viewer 只读角色不可执行写操作）：${error.message}`;
    }
    if (error.status === 409) {
      return `该审批已被处理或状态已变化（HTTP 409）：${error.message}。请点击「刷新审批状态」同步最新结果，不要重复提交。`;
    }
    if (error.status === 400) {
      return `审批参数被服务端拒绝（HTTP 400）：${error.message}`;
    }
  }
  return toErrorMessage(error);
}

export function ApprovalPanel({
  approvalId,
  runId,
  defaultDecidedBy,
  initialApproval = null,
  onResumed,
  onApprovalUpdated,
  onRequestRefresh,
  headerActions,
}: ApprovalPanelProps) {
  const uid = useId();
  const decidedById = `${uid}-decided-by`;
  const reasonId = `${uid}-reason`;
  const argsId = `${uid}-args`;

  const [approval, setApproval] = useState<ApprovalRequest | null>(initialApproval);
  const [loading, setLoading] = useState(!initialApproval);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [decidedBy, setDecidedBy] = useState(defaultDecidedBy?.trim() || 'web-operator');
  const [reason, setReason] = useState('');
  const [argsText, setArgsText] = useState(
    initialApproval ? formatJson(initialApproval.args) : '',
  );
  const [submitting, setSubmitting] = useState<Submitting>('idle');
  const [decidingKind, setDecidingKind] = useState<'approved' | 'rejected' | null>(null);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [conflictDetected, setConflictDetected] = useState(false);
  const [resumePending, setResumePending] = useState(false);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [resumedResult, setResumedResult] = useState<AgentRunResult | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const data = await getApproval(approvalId);
      setApproval(data);
      setArgsText(formatJson(data.args));
      setConflictDetected(false);
      setResumePending(false);
    } catch (error) {
      setLoadError(error instanceof ApiError && error.status === 403
        ? `无权查看该审批单（HTTP 403）：${toErrorMessage(error)}`
        : toErrorMessage(error));
    } finally {
      setLoading(false);
    }
  }, [approvalId]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (defaultDecidedBy && defaultDecidedBy.trim()) {
      setDecidedBy(defaultDecidedBy.trim());
    }
  }, [defaultDecidedBy]);

  const argsState = useMemo((): {
    valid: boolean;
    modified: boolean;
    parsed?: JsonObject;
    errorReason?: string;
  } => {
    try {
      const parsed: unknown = JSON.parse(argsText);
      if (!isPlainObject(parsed)) {
        return { valid: false, modified: true, errorReason: '参数必须是 JSON 对象（不能是数组、字符串或 null）' };
      }
      if (!approval) {
        return { valid: true, modified: false, parsed: parsed as JsonObject };
      }
      return {
        valid: true,
        modified: stableStringify(parsed) !== stableStringify(approval.args),
        parsed: parsed as JsonObject,
      };
    } catch {
      return { valid: false, modified: true, errorReason: 'JSON 语法错误（存在未闭合括号、引号或多余逗号）' };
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
      setConflictDetected(false);

      const operator = decidedBy.trim();
      if (!operator) {
        setValidationError('请填写审批人标识（decidedBy）');
        return;
      }

      let modifiedArgs: JsonObject | undefined;
      if (decision === 'approved') {
        let parsed: unknown;
        try {
          parsed = JSON.parse(argsText);
        } catch {
          setValidationError('参数 JSON 解析失败，请检查格式后重试（未发送任何请求）');
          return;
        }
        if (!isPlainObject(parsed)) {
          setValidationError('参数必须是 JSON 对象，例如 {"softwareId":"SW-7ZIP"}（未发送任何请求）');
          return;
        }
        if (stableStringify(parsed) !== stableStringify(approval.args)) {
          modifiedArgs = parsed as unknown as JsonObject;
        }
      }

      const trimmedReason = reason.trim();
      setSubmitting('deciding');
      setDecidingKind(decision);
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
        setDecidingKind(null);
        setActionError(resolveActionError(error));
        if (error instanceof ApiError && error.status === 409) {
          setConflictDetected(true);
        }
        onRequestRefresh?.();
        return;
      }
      setApproval(decided);
      setDecidingKind(null);
      onApprovalUpdated?.(decided);
      notifyApprovalsChanged();

      setSubmitting('resuming');
      try {
        const result = await resumeRun(decided.runId || runId);
        setSubmitting('idle');
        setResumePending(false);
        setResumedResult(result);
        setSuccessMessage(
          decision === 'approved' ? '审批已批准，运行已恢复并执行完成本次步骤' : '审批已拒绝，运行已恢复并安全升级处理',
        );
        onResumed(result);
        onRequestRefresh?.();
      } catch (error) {
        setSubmitting('idle');
        setResumePending(true);
        setActionError(
          `审批决定（${decision === 'approved' ? '批准' : '拒绝'}）已写入，但恢复运行未完成（不视为成功）：${toErrorMessage(error)}。可重试恢复或刷新状态确认。`,
        );
        onRequestRefresh?.();
      }
    },
    [approval, argsText, decidedBy, onApprovalUpdated, onRequestRefresh, onResumed, reason, runId, submitting],
  );

  const handleRetryResume = useCallback(async () => {
    if (submitting !== 'idle' || !approval) {
      return;
    }
    setActionError(null);
    setSubmitting('resuming');
    try {
      const result = await resumeRun(approval.runId || runId);
      setSubmitting('idle');
      setResumePending(false);
      setResumedResult(result);
      setSuccessMessage('恢复运行成功');
      onResumed(result);
      onRequestRefresh?.();
    } catch (error) {
      setSubmitting('idle');
      setActionError(`恢复运行仍失败：${toErrorMessage(error)}`);
    }
  }, [approval, onRequestRefresh, onResumed, runId, submitting]);

  const busy = submitting !== 'idle';
  const pending = approval?.status === 'pending';
  const baseArgs = approval?.originalArgs ?? approval?.args ?? {};

  return (
    <Card
      accent="warning"
      title={
        <span className="inline-flex flex-wrap items-center gap-2">
          <Icon name="approvals" size={18} className="text-amber-600" />
          <span>审批 Gate</span>
          {approval ? (
            <>
              <Badge tone={STATUS_TONE[approval.status] ?? 'neutral'} dot>
                {approvalStatusLabel(approval.status)}
              </Badge>
              <Badge tone={approval.risk === 'high' ? 'danger' : 'neutral'}>
                {riskLabel(approval.risk)}
              </Badge>
              {approval.modified ? <Badge tone="warning">已修改参数</Badge> : null}
            </>
          ) : null}
        </span>
      }
      subtitle={approval ? `审批单 ID：${approval.id}` : `审批单 ID：${approvalId}`}
      actions={
        <div className="flex flex-wrap items-center gap-2">
          {approval ? (
            <a
              href={buildHash(`/runs/${encodeURIComponent(approval.runId)}`)}
              className="rounded-lg px-2 py-1 font-mono text-xs font-medium text-blue-700 transition-all duration-200 hover:bg-blue-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2"
              title="查看关联运行的 RunTrace"
            >
              run：{approval.runId.slice(0, 12)}…
            </a>
          ) : null}
          <Button size="sm" variant="secondary" onClick={() => void load()} disabled={busy || loading}>
            刷新状态
          </Button>
          {headerActions}
        </div>
      }
    >
      {loading && !approval ? (
        <LoadingBlock label="正在加载审批单详情…" rows={2} />
      ) : loadError && !approval ? (
        <Alert
          tone="error"
          title="加载审批单失败"
          action={<Button size="sm" onClick={() => void load()}>重试加载</Button>}
        >
          {loadError}
        </Alert>
      ) : approval ? (
        <div className="space-y-4">
          {loadError ? (
            <Alert tone="warning" title="刷新审批单失败（当前显示上次加载的数据）">
              {loadError}
            </Alert>
          ) : null}

          <dl className="grid grid-cols-1 gap-x-6 gap-y-2.5 rounded-lg border border-gray-200 bg-slate-50 p-3.5 text-xs sm:grid-cols-2">
            <div>
              <dt className="text-slate-500">高风险工具</dt>
              <dd className="mt-0.5 font-mono text-sm font-semibold text-gray-900">{approval.tool}</dd>
            </div>
            <div>
              <dt className="text-slate-500">请求时间</dt>
              <dd className="mt-0.5 text-gray-800">{formatDateTime(approval.requestedAt)}</dd>
            </div>
            <div className="sm:col-span-2">
              <dt className="text-slate-500">动作摘要</dt>
              <dd className="mt-0.5 text-sm text-gray-900">{approval.summary}</dd>
            </div>
            <div>
              <dt className="text-slate-500">关联工单</dt>
              <dd className="mt-0.5">
                <a
                  href={buildHash('/workbench', { ticket: approval.ticketId, run: approval.runId })}
                  className="font-mono text-blue-700 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2"
                >
                  {approval.ticketId}
                </a>
              </dd>
            </div>
            {approval.decidedBy || approval.decidedAt ? (
              <div>
                <dt className="text-slate-500">审批人 / 决定时间</dt>
                <dd className="mt-0.5 text-gray-800">
                  {approval.decidedBy ?? '—'} · {formatDateTime(approval.decidedAt)}
                </dd>
              </div>
            ) : null}
            {approval.reason ? (
              <div className="sm:col-span-2">
                <dt className="text-slate-500">审批原因</dt>
                <dd className="mt-0.5 text-gray-800">{approval.reason}</dd>
              </div>
            ) : null}
          </dl>

          {/* 参数编辑 / 只读展示 */}
          {pending ? (
            <div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label htmlFor={argsId} className={LABEL_CLASS}>
                  参数 JSON（可直接编辑，修改后批准将作为 modifiedArgs 提交）
                </label>
                {!argsState.valid ? (
                  <Badge tone="danger">JSON 非法</Badge>
                ) : argsState.modified ? (
                  <Badge tone="warning">参数已修改</Badge>
                ) : (
                  <Badge tone="neutral">与当前参数一致</Badge>
                )}
              </div>
              <textarea
                id={argsId}
                value={argsText}
                onChange={(event) => setArgsText(event.target.value)}
                rows={7}
                spellCheck={false}
                disabled={busy}
                aria-invalid={!argsState.valid}
                aria-describedby={!argsState.valid ? `${argsId}-hint` : undefined}
                className={`${TEXTAREA_CLASS} mt-1.5 font-mono text-xs`}
              />
              {!argsState.valid ? (
                <p id={`${argsId}-hint`} className="mt-1 text-xs text-rose-700">
                  {argsState.errorReason}（提交前会阻止非法 JSON）
                </p>
              ) : null}
              <div className="mt-2.5">
                <ArgsDiff
                  base={baseArgs}
                  target={argsState.parsed ?? approval.args}
                  baseLabel={approval.originalArgs ? '原始参数 originalArgs' : '请求时参数 args'}
                  targetLabel={argsState.modified ? '编辑后预览（尚未提交）' : '当前参数 args'}
                  showSideBySide={Boolean(approval.originalArgs)}
                />
              </div>
            </div>
          ) : (
            <ArgsDiff
              base={baseArgs}
              target={approval.args}
              baseLabel="原始参数 originalArgs"
              targetLabel="最终生效参数 args"
            />
          )}

          {/* 决定人 / 原因输入：待审批可编辑；已决定且有值时输入框已展示上方只读信息，这里禁用展示 */}
          {pending ? (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor={decidedById} className={LABEL_CLASS}>
                  审批人（decidedBy）<span className="text-rose-600">*</span>
                </label>
                <input
                  id={decidedById}
                  value={decidedBy}
                  onChange={(event) => setDecidedBy(event.target.value)}
                  disabled={busy}
                  placeholder="输入审批人标识"
                  className={`${INPUT_CLASS} mt-1.5`}
                />
              </div>
              <div>
                <label htmlFor={reasonId} className={LABEL_CLASS}>
                  审批原因（可选）
                </label>
                <input
                  id={reasonId}
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                  disabled={busy}
                  placeholder="例如：已与申请人电话确认"
                  className={`${INPUT_CLASS} mt-1.5`}
                />
              </div>
            </div>
          ) : null}

          <div aria-live="polite" className="space-y-2.5">
            {validationError ? <Alert tone="error">{validationError}</Alert> : null}
            {actionError ? (
              <Alert
                tone="error"
                title={resumePending ? '决定已保存，但恢复运行未完成' : '操作未能完成'}
                action={
                  <>
                    {resumePending ? (
                      <Button size="sm" variant="primary" loading={submitting === 'resuming'} onClick={() => void handleRetryResume()}>
                        重试恢复运行
                      </Button>
                    ) : null}
                    {conflictDetected || resumePending ? (
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => {
                          void load();
                          onRequestRefresh?.();
                        }}
                        disabled={busy}
                      >
                        刷新审批状态
                      </Button>
                    ) : null}
                  </>
                }
              >
                {actionError}
              </Alert>
            ) : null}
            {successMessage && !resumePending ? (
              <Alert tone="success" title={successMessage}>
                {resumedResult ? (
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge tone={resumedResult.outcome === 'resolved' ? 'success' : resumedResult.outcome === 'escalate' ? 'danger' : 'warning'}>
                      恢复结果：{outcomeLabel(resumedResult.outcome)}
                    </Badge>
                    <span className="text-xs text-slate-600">
                      状态机：{resumedResult.state} · 累计事件 {resumedResult.trace.events.length} · runId <span className="font-mono">{resumedResult.runId}</span>
                    </span>
                  </div>
                ) : null}
              </Alert>
            ) : null}
          </div>

          {pending ? (
            <div className="flex flex-wrap items-center gap-3 border-t border-amber-100 pt-4">
              <Button
                variant="secondary"
                size="md"
                icon="shield"
                onClick={() => void handleDecide('rejected')}
                disabled={busy}
                loading={submitting === 'deciding' && decidingKind === 'rejected'}
              >
                {submitting === 'deciding' && decidingKind === 'rejected' ? '正在拒绝…' : '拒绝（安全默认）'}
              </Button>
              <Button
                variant="primary"
                size="md"
                icon="check"
                onClick={() => void handleDecide('approved')}
                disabled={busy}
                loading={submitting === 'deciding' && decidingKind === 'approved'}
              >
                {submitting === 'resuming'
                  ? '正在恢复运行…'
                  : submitting === 'deciding'
                    ? '正在批准…'
                    : argsState.modified
                      ? '修改参数后批准并执行'
                      : '批准并执行'}
              </Button>
              <p className="w-full text-xs leading-relaxed text-slate-500 sm:w-auto sm:flex-1 sm:text-right">
                安全默认是拒绝（升级人工且不执行写操作）。批准将执行高风险工具{' '}
                <span className="font-mono text-slate-700">{approval.tool}</span> 并自动恢复运行。
              </p>
            </div>
          ) : null}

          {submitting === 'resuming' ? (
            <p role="status" className="flex items-center gap-2 text-xs text-slate-500">
              正在调用 resume 恢复运行，真实模型推理可能需要数秒，请勿重复点击…
            </p>
          ) : null}
        </div>
      ) : null}
    </Card>
  );
}
