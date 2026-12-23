import { useEffect, useState, type FormEvent } from 'react';
import {
  ApiError,
  fetchAuthMe,
  fetchOidcStatus,
  toErrorMessage,
} from '../lib/api';
import { clearCoreToken, saveCoreToken } from '../lib/auth';
import type { AuthMeResponse, AuthPrincipal } from '../lib/types';

interface AuthScreenProps {
  notice: string | null;
  onSuccess: (me: AuthMeResponse) => void;
}

export function AuthScreen({ notice, onSuccess }: AuthScreenProps) {
  const [tokenInput, setTokenInput] = useState('');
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
        setSubmitError('Token 无效或已失效，请核对后重新输入');
      } else {
        setSubmitError(`登录校验失败：${toErrorMessage(error)}`);
      }
    } finally {
      setSubmitting(false);
    }
  };

  const message = submitError ?? notice;

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 px-4 text-slate-900">
      <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
        <h1 className="text-lg font-semibold">TriageLoop 工作台登录</h1>
        <p className="mt-1.5 text-xs text-slate-500">
          当前服务端已启用 API 认证，请输入 Core API Token 进入工作台。
        </p>

        <form className="mt-5 space-y-4" onSubmit={(event) => void handleSubmit(event)}>
          <div>
            <label
              htmlFor="core-api-token"
              className="block text-xs font-medium text-slate-700"
            >
              Core API Token
            </label>
            <input
              id="core-api-token"
              type="password"
              value={tokenInput}
              onChange={(event) => setTokenInput(event.target.value)}
              placeholder="请输入 Core API Token"
              autoComplete="current-password"
              disabled={submitting}
              className="mt-1.5 w-full rounded-md border border-slate-200 px-3 py-2 text-sm text-slate-800 outline-none transition focus:border-slate-400 disabled:bg-slate-50"
            />
          </div>

          {message ? (
            <p className="rounded-md bg-rose-50 px-3 py-2 text-xs text-rose-700">
              {message}
            </p>
          ) : null}

          <button
            type="submit"
            disabled={submitting}
            className="w-full rounded-md bg-slate-900 px-4 py-2 text-sm font-medium text-white transition hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {submitting ? '正在验证 Token…' : '登录'}
          </button>
        </form>

        {oidcEnabled ? (
          <a
            href="/auth/oidc/login"
            className="mt-3 block w-full rounded-md border border-slate-200 px-4 py-2 text-center text-sm font-medium text-slate-700 transition hover:bg-slate-50"
          >
            使用 OIDC 登录
          </a>
        ) : null}

        <p className="mt-4 text-xs leading-relaxed text-slate-500">
          Token 来自服务端 <code className="rounded bg-slate-100 px-1 py-0.5">TRIAGELOOP_AUTH_TOKENS</code> 配置，
          仅保存在当前标签页的 sessionStorage 中，关闭标签页后需重新输入。
        </p>
      </div>
    </div>
  );
}

interface AuthBadgeProps {
  authEnabled: boolean;
  principal: AuthPrincipal | null;
  onLogout: () => void;
}

export function AuthBadge({ authEnabled, principal, onLogout }: AuthBadgeProps) {
  if (!authEnabled) {
    return (
      <span className="rounded-full bg-emerald-50 px-2.5 py-1 font-medium text-emerald-700">
        本地模式
      </span>
    );
  }

  return (
    <div className="flex items-center gap-2">
      <span
        className="rounded-full bg-slate-100 px-2.5 py-1 font-medium text-slate-700"
        title="当前登录身份（tenant / user / role）"
      >
        {principal
          ? `${principal.tenantId} / ${principal.userId} / ${principal.role}`
          : '已登录'}
      </span>
      <button
        type="button"
        onClick={onLogout}
        className="rounded-md border border-slate-200 px-2 py-1 text-slate-600 transition hover:bg-slate-50"
      >
        退出
      </button>
    </div>
  );
}
