import { useEffect, useState, type FormEvent } from 'react';
import {
  ApiError,
  fetchAuthMe,
  fetchOidcStatus,
  toErrorMessage,
} from '../lib/api';
import { clearCoreToken, saveCoreToken } from '../lib/auth';
import type { AuthMeResponse, AuthPrincipal, AuthRole } from '../lib/types';
import { Icon } from './Icons';
import { Alert, Badge, Button, INPUT_CLASS, LABEL_CLASS } from './ui';

interface AuthScreenProps {
  notice: string | null;
  onSuccess: (me: AuthMeResponse) => void;
  onRetryCheck?: () => void;
}

export function BrandMark({ size = 40 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 40 40"
      aria-hidden="true"
      className="shrink-0"
    >
      <rect width="40" height="40" rx="10" fill="#1e40af" />
      <rect x="9" y="10" width="22" height="4" rx="2" fill="#ffffff" />
      <rect x="9" y="18" width="15" height="4" rx="2" fill="#bfdbfe" />
      <rect x="9" y="26" width="11" height="4" rx="2" fill="#ffffff" />
      <circle cx="27" cy="26" r="4" fill="#34d399" />
    </svg>
  );
}

export function AuthScreen({ notice, onSuccess, onRetryCheck }: AuthScreenProps) {
  const [tokenInput, setTokenInput] = useState('');
  const [showToken, setShowToken] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [oidcEnabled, setOidcEnabled] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const status = await fetchOidcStatus();
      if (!cancelled) {
        setOidcEnabled(status.enabled);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submitting) {
      return;
    }
    const trimmed = tokenInput.trim();
    if (!trimmed) {
      setSubmitError('请输入 Core API Token');
      return;
    }
    setSubmitting(true);
    setSubmitError(null);
    try {
      const me = await fetchAuthMe(trimmed);
      if (me.authEnabled) {
        saveCoreToken(trimmed);
      } else {
        clearCoreToken();
      }
      setTokenInput('');
      onSuccess(me);
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        clearCoreToken();
        setSubmitError('Token 无效、已过期或已被轮换，请核对后重新输入');
      } else {
        setSubmitError(`登录校验失败：${toErrorMessage(error)}`);
      }
    } finally {
      setSubmitting(false);
    }
  };

  const message = submitError ?? notice;

  return (
    <div className="min-h-screen bg-slate-50 px-4 py-8 text-gray-900 sm:px-6 lg:py-14">
      <div className="mx-auto grid max-w-5xl overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm lg:grid-cols-[1.05fr_1fr]">
        {/* 品牌区：纯色企业蓝 + 几何线条，无渐变 */}
        <div className="relative overflow-hidden bg-blue-800 p-6 text-white sm:p-10">
          <svg
            viewBox="0 0 400 400"
            aria-hidden="true"
            className="pointer-events-none absolute -right-24 -top-24 h-80 w-80 text-blue-700"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
          >
            <rect x="40" y="40" width="140" height="140" rx="20" />
            <rect x="120" y="120" width="140" height="140" rx="20" />
            <rect x="200" y="200" width="140" height="140" rx="20" />
          </svg>
          <div className="relative">
            <div className="flex items-center gap-3">
              <BrandMark size={42} />
              <div>
                <p className="text-xl font-semibold tracking-tight text-white">TriageLoop</p>
                <p className="text-xs text-blue-200">工单处置 Agent 控制台</p>
              </div>
            </div>

            <h1 className="mt-8 text-2xl font-semibold leading-snug tracking-tight text-white sm:mt-12 sm:text-3xl">
              可信、可观测、有人工把关的 IT 工单处置闭环
            </h1>
            <p className="mt-3 text-sm leading-relaxed text-blue-100">
              基于内部 Runbook 与历史工单检索，在受限工具集与显式状态机上运行，高风险写操作必须经过人工审批。
            </p>

            <ul className="mt-8 hidden space-y-4 text-sm text-blue-50 sm:block">
              <li className="flex items-start gap-3">
                <span className="mt-0.5 rounded-lg bg-blue-700 p-1.5 text-blue-100">
                  <Icon name="approvals" size={18} />
                </span>
                <div>
                  <p className="font-medium text-white">审批 Gate 安全边界</p>
                  <p className="mt-0.5 text-xs text-blue-200">拒绝为安全默认，支持修改参数后批准与恢复执行</p>
                </div>
              </li>
              <li className="flex items-start gap-3">
                <span className="mt-0.5 rounded-lg bg-blue-700 p-1.5 text-blue-100">
                  <Icon name="layers" size={18} />
                </span>
                <div>
                  <p className="font-medium text-white">证据溯源与全程 Trace</p>
                  <p className="mt-0.5 text-xs text-blue-200">docId#chunkId 引用核验、工具链与延迟用量透明可查</p>
                </div>
              </li>
              <li className="flex items-start gap-3">
                <span className="mt-0.5 rounded-lg bg-blue-700 p-1.5 text-blue-100">
                  <Icon name="evaluations" size={18} />
                </span>
                <div>
                  <p className="font-medium text-white">真实评测与多租户隔离</p>
                  <p className="mt-0.5 text-xs text-blue-200">区分真实模型与 FakeLlm 指标，审计留痕不记录密钥</p>
                </div>
              </li>
            </ul>
          </div>
        </div>

        {/* 登录表单 */}
        <div className="p-6 sm:p-10">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-lg font-semibold tracking-tight text-gray-900">登录控制台</h2>
            <Badge tone="info" dot>API 认证已启用</Badge>
          </div>
          <p className="mt-2 text-sm leading-relaxed text-slate-500">
            当前服务端已启用 API 认证。请输入分配的 Core API Token，或使用 OIDC 单点登录。
          </p>

          <form
            className="mt-6 space-y-4"
            onSubmit={(event) => void handleSubmit(event)}
            noValidate
          >
            <div>
              <label htmlFor="core-api-token" className={LABEL_CLASS}>
                Core API Token
              </label>
              <div className="relative mt-1.5">
                <input
                  id="core-api-token"
                  type={showToken ? 'text' : 'password'}
                  value={tokenInput}
                  onChange={(event) => setTokenInput(event.target.value)}
                  placeholder="粘贴 Bearer Token（仅保存在当前标签页）"
                  autoComplete="current-password"
                  disabled={submitting}
                  aria-invalid={Boolean(message)}
                  aria-describedby={message ? 'login-error-message' : 'login-token-hint'}
                  className={`${INPUT_CLASS} pr-11 font-mono`}
                />
                <button
                  type="button"
                  onClick={() => setShowToken((value) => !value)}
                  aria-label={showToken ? '隐藏 Token' : '显示 Token'}
                  title={showToken ? '隐藏 Token' : '显示 Token'}
                  className="absolute inset-y-0 right-0 flex w-11 items-center justify-center rounded-lg font-medium text-slate-500 transition-all duration-200 hover:text-gray-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2"
                >
                  <Icon name={showToken ? 'eyeOff' : 'eye'} size={18} />
                </button>
              </div>
              <p id="login-token-hint" className="mt-1.5 text-xs text-slate-500">
                Token 不会写入 localStorage，也不会在错误或日志中回显。
              </p>
            </div>

            {message ? (
              <div id="login-error-message" role="alert" aria-live="assertive">
                <Alert tone="error">{message}</Alert>
              </div>
            ) : null}

            <Button
              type="submit"
              variant="primary"
              loading={submitting}
              className="w-full"
            >
              {submitting ? '正在验证 Token…' : '使用 Token 登录'}
            </Button>
          </form>

          {oidcEnabled ? (
            <div className="mt-5">
              <div className="flex items-center gap-3 text-xs text-slate-400">
                <span className="h-px flex-1 bg-gray-200" aria-hidden="true" />
                <span>或使用企业身份提供方</span>
                <span className="h-px flex-1 bg-gray-200" aria-hidden="true" />
              </div>
              <a
                href="/auth/oidc/login"
                className="mt-4 inline-flex w-full items-center justify-center gap-2 rounded-lg font-medium transition-all duration-200 border border-gray-300 bg-white px-3.5 py-2 text-sm text-gray-700 shadow-sm hover:bg-gray-50 hover:-translate-y-0.5 hover:shadow focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2 active:scale-[0.98]"
              >
                <Icon name="shield" size={16} />
                使用 OIDC 登录
              </a>
            </div>
          ) : null}

          {onRetryCheck ? (
            <div className="mt-4 text-center">
              <button
                type="button"
                onClick={onRetryCheck}
                disabled={submitting}
                className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium text-blue-700 transition-all duration-200 hover:bg-blue-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Icon name="refresh" size={14} />
                重新检查认证状态
              </button>
            </div>
          ) : null}

          <p className="mt-6 rounded-lg bg-slate-50 px-3 py-2.5 text-xs leading-relaxed text-slate-500">
            Token 来源：服务端环境变量{' '}
            <code className="rounded bg-slate-100 px-1 py-0.5 font-mono text-[11px] text-slate-700">
              TRIAGELOOP_AUTH_TOKENS
            </code>
            。仅保存在当前标签页的 sessionStorage 中，关闭标签页或退出登录后清除。
          </p>
        </div>
      </div>
    </div>
  );
}

const ROLE_LABELS: Record<AuthRole, string> = {
  admin: '管理员',
  agent: '处置员',
  viewer: '只读',
};

export function roleLabel(role: string): string {
  return ROLE_LABELS[role as AuthRole] ?? role;
}

interface AuthBadgeProps {
  authEnabled: boolean;
  principal: AuthPrincipal | null;
  onLogout: () => void;
}

export function AuthBadge({ authEnabled, principal, onLogout }: AuthBadgeProps) {
  if (!authEnabled) {
    return (
      <div className="flex items-center gap-2" title="认证未启用，使用默认本地身份 default / local / admin">
        <Badge tone="success" dot>本地模式</Badge>
        {principal ? (
          <span className="hidden font-mono text-xs text-slate-500 xl:inline">
            {principal.tenantId}/{principal.userId}
          </span>
        ) : null}
      </div>
    );
  }

  return (
    <div className="flex items-center gap-2.5">
      <div
        className="hidden items-center gap-2 rounded-lg border border-gray-200 bg-slate-50 px-2.5 py-1 sm:flex"
        title={`当前登录身份：${principal ? `${principal.tenantId} / ${principal.userId} / ${principal.role}` : '已登录'}`}
      >
        <Icon name="user" size={14} className="text-slate-500" />
        <span className="font-mono text-xs text-gray-800">
          {principal ? `${principal.tenantId} / ${principal.userId}` : '已登录'}
        </span>
        {principal ? (
          <Badge tone={principal.role === 'admin' ? 'info' : principal.role === 'viewer' ? 'warning' : 'neutral'} className="px-1.5 py-0 text-[11px] leading-4">
            {roleLabel(principal.role)}
          </Badge>
        ) : null}
      </div>
      <Button variant="ghost" size="sm" onClick={onLogout} icon="logout" aria-label="退出登录" title="退出登录">
        <span className="hidden sm:inline">退出</span>
      </Button>
    </div>
  );
}
