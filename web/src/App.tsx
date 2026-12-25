import { useCallback, useEffect, useState } from 'react';
import { AppShell, type HealthState } from './components/AppShell';
import { AuthScreen, BrandMark } from './components/AuthScreen';
import { ErrorBoundary } from './components/ErrorBoundary';
import { LinkButton, Spinner } from './components/ui';
import {
  ApiError,
  fetchAuthMe,
  fetchHealth,
  listApprovals,
  logoutSession,
  toErrorMessage,
} from './lib/api';
import { UNAUTHORIZED_EVENT, clearCoreToken, readCoreToken } from './lib/auth';
import { APPROVALS_CHANGED_EVENT } from './lib/events';
import { normalizeHashTarget, replaceRoute, routeHref, useHashRoute } from './lib/router';
import { clearStoredSelection } from './lib/storage';
import type { AuthMeResponse, AuthPrincipal } from './lib/types';
import { AdminPage } from './pages/AdminPage';
import { ApprovalsPage } from './pages/ApprovalsPage';
import { AssistantPage } from './pages/AssistantPage';
import { EvaluationsPage } from './pages/EvaluationsPage';
import { KnowledgePage } from './pages/KnowledgePage';
import { OverviewPage } from './pages/OverviewPage';
import { RunsPage } from './pages/RunsPage';
import { WorkbenchPage } from './pages/WorkbenchPage';

type AuthStatus = 'checking' | 'login' | 'ready';

const KNOWN_SECTIONS = new Set([
  'overview',
  'workbench',
  'approvals',
  'runs',
  'knowledge',
  'evaluations',
  'assistant',
  'admin',
]);

export function App() {
  const route = useHashRoute();
  const [authStatus, setAuthStatus] = useState<AuthStatus>('checking');
  const [authEnabled, setAuthEnabled] = useState(false);
  const [principal, setPrincipal] = useState<AuthPrincipal | null>(null);
  const [loginNotice, setLoginNotice] = useState<string | null>(null);

  const [health, setHealth] = useState<HealthState>('checking');
  const [pendingApprovalsCount, setPendingApprovalsCount] = useState<number | null>(null);

  const checkHealth = useCallback(async () => {
    try {
      await fetchHealth();
      setHealth('ok');
    } catch {
      setHealth('down');
    }
  }, []);

  const checkAuth = useCallback(async () => {
    setAuthStatus('checking');
    const hadToken = Boolean(readCoreToken());
    try {
      const me = await fetchAuthMe();
      setAuthEnabled(me.authEnabled);
      setPrincipal(me.principal);
      setLoginNotice(null);
      setAuthStatus('ready');
    } catch (error) {
      clearCoreToken();
      clearStoredSelection();
      setPrincipal(null);
      setAuthEnabled(false);
      if (error instanceof ApiError && error.status === 401) {
        setLoginNotice(hadToken ? '登录已失效，请重新输入 Token' : null);
      } else {
        setLoginNotice(`认证状态检查失败：${toErrorMessage(error)}`);
      }
      setAuthStatus('login');
    }
  }, []);

  // 启动先查询 /auth/me：认证关闭直接进入本地模式；认证开启校验已有 token
  useEffect(() => {
    void checkAuth();
  }, [checkAuth]);

  // 未带 hash 时默认落地 #/overview
  useEffect(() => {
    if (!window.location.hash || window.location.hash === '#/' || window.location.hash === '#') {
      replaceRoute(normalizeHashTarget('/overview'));
    }
  }, []);

  // 核心请求 401：清空 token 与选择状态、回到登录页并提示（页面卸载会自动关闭 SSE 与 Supervisor 流）
  useEffect(() => {
    if (authStatus !== 'ready') {
      return;
    }
    const handleUnauthorized = () => {
      clearCoreToken();
      clearStoredSelection();
      setPrincipal(null);
      setAuthEnabled(false);
      setPendingApprovalsCount(null);
      setHealth('checking');
      setLoginNotice('登录已失效，请重新输入 Token');
      setAuthStatus('login');
    };
    window.addEventListener(UNAUTHORIZED_EVENT, handleUnauthorized);
    return () => {
      window.removeEventListener(UNAUTHORIZED_EVENT, handleUnauthorized);
    };
  }, [authStatus]);

  const handleLoginSuccess = useCallback((me: AuthMeResponse) => {
    setAuthEnabled(me.authEnabled);
    setPrincipal(me.principal);
    setLoginNotice(null);
    setHealth('checking');
    setAuthStatus('ready');
    if (!window.location.hash || window.location.hash === '#/') {
      replaceRoute(normalizeHashTarget('/overview'));
    }
  }, []);

  const handleLogout = useCallback(() => {
    void logoutSession();
    clearCoreToken();
    clearStoredSelection();
    setPrincipal(null);
    setAuthEnabled(false);
    setPendingApprovalsCount(null);
    setHealth('checking');
    setLoginNotice(null);
    setAuthStatus('login');
  }, []);

  // 已登录状态下的健康检查与待审批数量角标轮询（30s 低频 + 事件即时刷新）
  useEffect(() => {
    if (authStatus !== 'ready') {
      return;
    }
    let cancelled = false;

    const refreshApprovalsBadge = async () => {
      try {
        const list = await listApprovals();
        if (!cancelled) {
          setPendingApprovalsCount(list.filter((item) => item.status === 'pending').length);
        }
      } catch {
        // 角标失败不影响主流程（如后端尚未提供 GET /approvals），保持不显示角标
        if (!cancelled) {
          setPendingApprovalsCount(null);
        }
      }
    };

    void checkHealth();
    void refreshApprovalsBadge();

    const interval = window.setInterval(() => {
      void checkHealth();
      void refreshApprovalsBadge();
    }, 30_000);

    window.addEventListener(APPROVALS_CHANGED_EVENT, refreshApprovalsBadge);

    return () => {
      cancelled = true;
      window.clearInterval(interval);
      window.removeEventListener(APPROVALS_CHANGED_EVENT, refreshApprovalsBadge);
    };
  }, [authStatus, checkHealth]);

  if (authStatus === 'checking') {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 px-4 text-gray-900">
        <div
          role="status"
          aria-live="polite"
          className="w-full max-w-sm bg-white rounded-xl shadow-sm border border-gray-200 p-8 text-center"
        >
          <div className="flex justify-center">
            <BrandMark size={48} />
          </div>
          <h1 className="mt-4 text-lg font-semibold tracking-tight text-gray-900">TriageLoop 控制台</h1>
          <p className="mt-3 flex items-center justify-center gap-2 text-sm text-slate-600">
            <Spinner size={16} className="text-blue-600" />
            正在检查认证状态…
          </p>
          <p className="mt-1.5 text-xs text-slate-400">正在请求 /auth/me，即将进入工单处置工作台</p>
          <div className="mt-5 space-y-2" aria-hidden="true">
            <div className="mx-auto h-2 w-3/4 animate-pulse rounded-md bg-slate-100" />
            <div className="mx-auto h-2 w-1/2 animate-pulse rounded-md bg-slate-100" />
          </div>
        </div>
      </div>
    );
  }

  if (authStatus === 'login') {
    return (
      <AuthScreen
        notice={loginNotice}
        onSuccess={handleLoginSuccess}
        onRetryCheck={() => void checkAuth()}
      />
    );
  }

  const section = route.segments[0] ?? 'overview';
  const knownRoute = KNOWN_SECTIONS.has(section);
  const tenantKey = principal ? `${principal.tenantId}:${principal.userId}` : 'local';

  return (
    <AppShell
      route={route}
      authEnabled={authEnabled}
      principal={principal}
      health={health}
      onCheckHealth={() => {
        setHealth('checking');
        void checkHealth();
      }}
      pendingApprovalsCount={pendingApprovalsCount}
      onLogout={handleLogout}
    >
      <ErrorBoundary resetKey={route.path}>
        {section === 'overview' ? <OverviewPage principal={principal} /> : null}
        {section === 'workbench' ? (
          <WorkbenchPage key={tenantKey} principal={principal} />
        ) : null}
        {section === 'approvals' ? <ApprovalsPage principal={principal} /> : null}
        {section === 'runs' ? <RunsPage /> : null}
        {section === 'knowledge' ? <KnowledgePage /> : null}
        {section === 'evaluations' ? <EvaluationsPage /> : null}
        {section === 'assistant' ? <AssistantPage /> : null}
        {section === 'admin' ? <AdminPage principal={principal} /> : null}

        {!knownRoute ? (
          <div className="bg-white rounded-xl shadow-sm border border-gray-200 p-8 text-center">
            <p className="text-lg font-semibold text-gray-900">未找到对应页面</p>
            <p className="mt-2 text-sm text-slate-500">
              路径 <code className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-xs">{route.path}</code> 不在控制台路由中。
            </p>
            <div className="mt-5">
              <LinkButton href={routeHref('/overview')} variant="primary">
                返回总览
              </LinkButton>
            </div>
          </div>
        ) : null}
      </ErrorBoundary>
    </AppShell>
  );
}

export default App;
