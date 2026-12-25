import { AuditLogPanel } from '../components/AuditLogPanel';
import { TenantManagementPanel } from '../components/TenantManagementPanel';
import { Alert, Card } from '../components/ui';
import { SystemInfoPanel } from '../components/SystemInfoPanel';
import { roleLabel } from '../components/AuthScreen';
import type { AuthPrincipal } from '../lib/types';

interface AdminPageProps {
  principal: AuthPrincipal | null;
}

const SECTIONS = [
  { id: 'admin-tenants', label: '租户管理' },
  { id: 'admin-system', label: '系统配置摘要' },
  { id: 'admin-audit', label: '审计日志' },
] as const;

export function AdminPage({ principal }: AdminPageProps) {
  return (
    <div className="space-y-6">
      {principal?.role !== 'admin' ? (
        <Alert tone="info" title={`当前身份角色为 ${principal?.role ?? '未知'}（${roleLabel(principal?.role ?? '')}）`}>
          「平台管理」导航入口仅对 admin 角色展示。您通过直接链接访问了本页；下方三个区块各自独立请求，无权限的区块会显示 403 说明，不会相互阻塞。
        </Alert>
      ) : null}

      <Card padding="sm" className="bg-slate-50/80">
        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
          <span className="font-medium text-slate-700">快速跳转：</span>
          {SECTIONS.map((section) => (
            <button
              key={section.id}
              type="button"
              onClick={() => {
                // 页内定位使用按钮而非锚点链接，避免改写 hash 触发路由跳转
                const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
                document.getElementById(section.id)?.scrollIntoView({
                  block: 'start',
                  behavior: reduced ? 'auto' : 'smooth',
                });
              }}
              className="rounded-md border border-gray-200 bg-white px-2.5 py-1 font-medium text-blue-700 transition-all duration-200 hover:border-blue-300 hover:bg-blue-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2 active:scale-[0.98]"
            >
              {section.label}
            </button>
          ))}
          <span className="ml-auto text-slate-400">各区块独立加载，单一 403 不影响其他区块</span>
        </div>
      </Card>

      <div className="space-y-6">
        <div id="admin-tenants" className="scroll-mt-24">
          <TenantManagementPanel />
        </div>
        <div id="admin-system" className="scroll-mt-24">
          <SystemInfoPanel />
        </div>
        <div id="admin-audit" className="scroll-mt-24">
          <AuditLogPanel />
        </div>
      </div>
    </div>
  );
}
