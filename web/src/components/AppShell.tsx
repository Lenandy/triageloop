import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { AuthPrincipal } from '../lib/types';
import type { HashRoute } from '../lib/router';
import { routeHref } from '../lib/router';
import { AuthBadge, BrandMark, roleLabel } from './AuthScreen';
import { Icon, type IconName } from './Icons';
import { Badge, Spinner } from './ui';

export type HealthState = 'checking' | 'ok' | 'down';

interface NavDefinition {
  key: string;
  label: string;
  description: string;
  href: string;
  icon: IconName;
  adminOnly?: boolean;
}

const NAV_ITEMS: readonly NavDefinition[] = [
  { key: 'overview', label: '总览', description: '运行态势与待办摘要', href: '/overview', icon: 'overview' },
  { key: 'workbench', label: '工单工作台', description: '工单运行、证据与审批', href: '/workbench', icon: 'workbench' },
  { key: 'approvals', label: '审批中心', description: '高风险 Gate 集中处理', href: '/approvals', icon: 'approvals' },
  { key: 'runs', label: '运行历史', description: '历史运行与 RunTrace', href: '/runs', icon: 'runs' },
  { key: 'knowledge', label: '知识库', description: 'Runbook 与检索试玩', href: '/knowledge', icon: 'knowledge' },
  { key: 'evaluations', label: '评测与质量', description: '模型与检索评测报告', href: '/evaluations', icon: 'evaluations' },
  { key: 'assistant', label: 'AI 助手', description: 'Supervisor 流式对话', href: '/assistant', icon: 'assistant' },
  { key: 'admin', label: '平台管理', description: '租户、配置与审计日志', href: '/admin', icon: 'admin', adminOnly: true },
];

function findActiveItem(route: HashRoute): NavDefinition {
  const first = route.segments[0] || 'overview';
  return NAV_ITEMS.find((item) => item.key === first) ?? NAV_ITEMS[0]!;
}

function healthMeta(health: HealthState): { label: string; badgeClass: string; dotColor: string } {
  switch (health) {
    case 'ok':
      return {
        label: 'API 在线',
        badgeClass: 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100',
        dotColor: '#059669',
      };
    case 'down':
      return {
        label: 'API 不可用',
        badgeClass: 'border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100',
        dotColor: '#e11d48',
      };
    default:
      return {
        label: '检查 API…',
        badgeClass: 'border-gray-200 bg-slate-50 text-slate-600 hover:bg-slate-100',
        dotColor: '#64748b',
      };
  }
}

interface AppShellProps {
  route: HashRoute;
  authEnabled: boolean;
  principal: AuthPrincipal | null;
  health: HealthState;
  onCheckHealth: () => void;
  pendingApprovalsCount: number | null;
  onLogout: () => void;
  children: ReactNode;
}

export function AppShell({
  route,
  authEnabled,
  principal,
  health,
  onCheckHealth,
  pendingApprovalsCount,
  onLogout,
  children,
}: AppShellProps) {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const menuButtonRef = useRef<HTMLButtonElement | null>(null);
  const drawerRef = useRef<HTMLDivElement | null>(null);
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);

  const activeItem = findActiveItem(route);
  const visibleNav = NAV_ITEMS.filter((item) => !item.adminOnly || principal?.role === 'admin');
  const healthInfo = healthMeta(health);
  const showRunSubRoute = activeItem.key === 'runs' && route.segments.length > 1;

  useEffect(() => {
    setDrawerOpen(false);
  }, [route.raw]);

  useEffect(() => {
    if (!drawerOpen) {
      return;
    }
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    closeButtonRef.current?.focus();

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setDrawerOpen(false);
        menuButtonRef.current?.focus();
        return;
      }
      if (event.key === 'Tab' && drawerRef.current) {
        const focusables = drawerRef.current.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])',
        );
        if (focusables.length === 0) {
          return;
        }
        const first = focusables[0]!;
        const last = focusables[focusables.length - 1]!;
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [drawerOpen]);

  const renderNavLinks = () => (
    <ul className="space-y-1">
      {visibleNav.map((item) => {
        const active = item.key === activeItem.key;
        const showBadge =
          item.key === 'approvals' &&
          pendingApprovalsCount !== null &&
          pendingApprovalsCount > 0;
        return (
          <li key={item.key}>
            <a
              href={routeHref(item.href)}
              aria-current={active ? 'page' : undefined}
              onClick={() => setDrawerOpen(false)}
              className={`relative flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2 ${
                active
                  ? 'bg-blue-50 text-blue-700'
                  : 'text-slate-600 hover:bg-slate-50 hover:text-gray-900'
              }`}
            >
              {active ? (
                <span className="absolute inset-y-2 left-0 w-1 rounded-lg bg-blue-600" aria-hidden="true" />
              ) : null}
              <Icon name={item.icon} size={18} className={active ? 'text-blue-600' : 'text-slate-400'} />
              <span>{item.label}</span>
              {showBadge ? (
                <Badge tone="warning" className="ml-auto" title={`${pendingApprovalsCount} 条待审批`}>
                  {pendingApprovalsCount! > 99 ? '99+' : pendingApprovalsCount}
                </Badge>
              ) : null}
            </a>
          </li>
        );
      })}
    </ul>
  );

  const renderIdentitySummary = () => (
    <div className="rounded-xl border border-gray-200 bg-slate-50 p-3 text-xs">
      <p className="text-[11px] font-medium uppercase tracking-wide text-slate-400">当前身份</p>
      <p className="mt-1.5 font-mono font-semibold text-gray-900">{principal?.tenantId ?? 'default'}</p>
      <p className="mt-0.5 font-mono text-slate-600">
        {principal ? `${principal.userId} · ${roleLabel(principal.role)}` : 'local'}
      </p>
      {!authEnabled ? (
        <p className="mt-1.5 text-[11px] text-emerald-700">认证未启用 · 本地模式</p>
      ) : null}
    </div>
  );

  return (
    <div className="min-h-screen bg-slate-50 text-gray-900">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-lg focus:bg-blue-600 focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-white"
      >
        跳转到主要内容
      </a>

      {/* 桌面固定侧边栏 */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-60 flex-col border-r border-gray-200 bg-white lg:flex" aria-label="侧边栏">
        <div className="border-b border-gray-100 px-5 py-5">
          <a
            href={routeHref('/overview')}
            className="flex items-center gap-3 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2"
          >
            <BrandMark size={38} />
            <div>
              <p className="text-lg font-semibold tracking-tight text-gray-900">TriageLoop</p>
              <p className="text-[11px] text-slate-500">工单处置 Agent 控制台</p>
            </div>
          </a>
        </div>
        <nav aria-label="主导航" className="flex-1 overflow-y-auto px-3 py-4">
          {renderNavLinks()}
        </nav>
        <div className="border-t border-gray-100 p-4">{renderIdentitySummary()}</div>
      </aside>

      {/* 移动端抽屉 */}
      {drawerOpen ? (
        <div className="fixed inset-0 z-40 lg:hidden">
          <div
            className="absolute inset-0 bg-slate-900/40"
            aria-hidden="true"
            onClick={() => {
              setDrawerOpen(false);
              menuButtonRef.current?.focus();
            }}
          />
          <div
            id="mobile-nav-drawer"
            ref={drawerRef}
            role="dialog"
            aria-modal="true"
            aria-label="移动端导航菜单"
            className="relative flex h-full w-72 max-w-[85vw] flex-col bg-white shadow-md"
          >
            <div className="flex items-center justify-between border-b border-gray-100 px-4 py-4">
              <div className="flex items-center gap-2.5">
                <BrandMark size={32} />
                <span className="text-base font-semibold text-gray-900">TriageLoop</span>
              </div>
              <button
                ref={closeButtonRef}
                type="button"
                onClick={() => {
                  setDrawerOpen(false);
                  menuButtonRef.current?.focus();
                }}
                aria-label="关闭导航菜单"
                className="rounded-lg p-1.5 font-medium text-slate-500 transition-all duration-200 hover:bg-slate-100 hover:text-gray-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2 active:scale-[0.98]"
              >
                <Icon name="close" size={20} />
              </button>
            </div>
            <nav aria-label="移动端主导航" className="flex-1 overflow-y-auto px-3 py-4">
              {renderNavLinks()}
            </nav>
            <div className="space-y-3 border-t border-gray-100 p-4">
              {renderIdentitySummary()}
              {authEnabled ? (
                <button
                  type="button"
                  onClick={() => {
                    setDrawerOpen(false);
                    onLogout();
                  }}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-lg font-medium transition-all duration-200 border border-gray-300 bg-white px-3 py-2 text-xs text-gray-700 shadow-sm hover:bg-gray-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2 active:scale-[0.98]"
                >
                  <Icon name="logout" size={14} />
                  退出登录
                </button>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}

      {/* 右侧主区域 */}
      <div className="flex min-h-screen flex-col lg:pl-60">
        <header className="sticky top-0 z-20 border-b border-gray-200 bg-white">
          <div className="flex min-h-16 items-center justify-between gap-3 px-4 py-2.5 sm:px-6 lg:px-8">
            <div className="flex min-w-0 items-center gap-3">
              <button
                ref={menuButtonRef}
                type="button"
                onClick={() => setDrawerOpen(true)}
                aria-expanded={drawerOpen}
                aria-controls="mobile-nav-drawer"
                aria-label="打开导航菜单"
                className="rounded-lg p-2 font-medium text-slate-600 transition-all duration-200 hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2 active:scale-[0.98] lg:hidden"
              >
                <Icon name="menu" size={20} />
              </button>
              <div className="min-w-0">
                <nav aria-label="面包屑" className="hidden items-center gap-1.5 text-xs text-slate-400 sm:flex">
                  <a href={routeHref('/overview')} className="hover:text-blue-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2">
                    控制台
                  </a>
                  <span aria-hidden="true">/</span>
                  <span className="text-slate-600">{activeItem.label}</span>
                  {showRunSubRoute ? (
                    <>
                      <span aria-hidden="true">/</span>
                      <span className="font-mono text-slate-500">运行详情</span>
                    </>
                  ) : null}
                </nav>
                <h1 className="truncate text-base font-semibold tracking-tight text-gray-900 sm:mt-0.5 sm:text-lg">
                  {showRunSubRoute ? '运行详情与 RunTrace' : activeItem.label}
                </h1>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2 sm:gap-3">
              <button
                type="button"
                onClick={onCheckHealth}
                disabled={health === 'checking'}
                aria-label={`API 健康状态：${healthInfo.label}，点击重新检查`}
                title="点击重新请求 GET /health 检查连接"
                className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2 active:scale-[0.98] disabled:cursor-wait ${healthInfo.badgeClass}`}
              >
                {health === 'checking' ? (
                  <Spinner size={12} />
                ) : (
                  <svg viewBox="0 0 8 8" className="h-2 w-2" aria-hidden="true">
                    <circle cx="4" cy="4" r="4" fill={healthInfo.dotColor} />
                  </svg>
                )}
                <span>{healthInfo.label}</span>
              </button>

              <span className="hidden h-5 w-px bg-gray-200 sm:block" aria-hidden="true" />
              <AuthBadge authEnabled={authEnabled} principal={principal} onLogout={onLogout} />
            </div>
          </div>
        </header>

        <main id="main-content" tabIndex={-1} className="mx-auto w-full max-w-[1400px] flex-1 px-4 py-6 sm:px-6 lg:px-8 focus:outline-none">
          {children}
        </main>

        <footer className="border-t border-gray-200 bg-white/60 px-4 py-4 text-center text-xs text-slate-400 sm:px-6 lg:px-8">
          TriageLoop · 本地优先工单处置 Agent · 高风险动作必须经人工审批 Gate
        </footer>
      </div>
    </div>
  );
}
