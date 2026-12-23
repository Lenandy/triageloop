import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  ApiError,
  createTenant,
  listTenants,
  resetTenant,
  toErrorMessage,
  type TenantSummary,
} from '../lib/api';

interface TenantManagementPanelProps {
  onClose: () => void;
}

function permissionMessage(error: unknown): string {
  if (error instanceof ApiError && error.status === 403) {
    return '仅平台管理员可管理租户';
  }
  if (error instanceof ApiError && error.status === 400) {
    return `租户参数无效：${toErrorMessage(error)}`;
  }
  return toErrorMessage(error);
}

export function TenantManagementPanel({
  onClose,
}: TenantManagementPanelProps) {
  const [tenants, setTenants] = useState<TenantSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tenantId, setTenantId] = useState('');
  const [includeRuns, setIncludeRuns] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setTenants(await listTenants());
    } catch (caught) {
      setError(permissionMessage(caught));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleCreate = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = tenantId.trim();
    if (!trimmed || busy) {
      if (!trimmed) {
        setError('请输入 tenantId');
      }
      return;
    }
    setBusy('create');
    setError(null);
    try {
      await createTenant(trimmed);
      setTenantId('');
      await load();
    } catch (caught) {
      setError(permissionMessage(caught));
    } finally {
      setBusy(null);
    }
  };

  const handleReset = async (target: string) => {
    if (busy) {
      return;
    }
    setBusy(`reset:${target}`);
    setError(null);
    try {
      await resetTenant(target, includeRuns);
      await load();
    } catch (caught) {
      setError(permissionMessage(caught));
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2">
        <div>
          <h2 className="text-sm font-semibold">租户管理</h2>
          <p className="mt-0.5 text-xs text-slate-500">
            查看租户摘要、初始化新租户或重置单个租户运行期（不会影响其他租户工单内容）
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="rounded-md border border-slate-200 px-2 py-1 text-xs text-slate-600 transition hover:bg-slate-50"
        >
          关闭
        </button>
      </div>

      <form
        className="mt-4 flex flex-wrap items-end gap-3"
        onSubmit={(event) => void handleCreate(event)}
      >
        <div>
          <label
            htmlFor="tenant-id"
            className="block text-xs font-medium text-slate-700"
          >
            新租户 tenantId
          </label>
          <input
            id="tenant-id"
            value={tenantId}
            onChange={(event) => setTenantId(event.target.value)}
            placeholder="例如 acme"
            disabled={busy !== null}
            className="mt-1 w-56 rounded-md border border-slate-200 px-3 py-1.5 text-sm text-slate-800 outline-none transition focus:border-slate-400 disabled:bg-slate-50"
          />
        </div>
        <button
          type="submit"
          disabled={busy !== null}
          className="rounded-md bg-slate-900 px-3 py-1.5 text-xs font-medium text-white transition hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {busy === 'create' ? '正在初始化…' : '初始化租户'}
        </button>
        <label className="flex items-center gap-1.5 text-xs text-slate-600">
          <input
            type="checkbox"
            checked={includeRuns}
            onChange={(event) => setIncludeRuns(event.target.checked)}
            disabled={busy !== null}
          />
          重置时同时清空 runs/traces
        </label>
      </form>

      {error ? (
        <p className="mt-3 rounded-md bg-rose-50 px-3 py-2 text-xs text-rose-700">
          {error}
        </p>
      ) : null}

      <div className="mt-4 overflow-x-auto">
        {loading ? (
          <p className="text-xs text-slate-500">正在加载租户列表…</p>
        ) : tenants.length === 0 ? (
          <p className="text-xs text-slate-500">暂无租户</p>
        ) : (
          <table className="min-w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-100 text-slate-500">
                <th className="py-2 pr-4 font-medium">tenantId</th>
                <th className="py-2 pr-4 font-medium">状态</th>
                <th className="py-2 pr-4 font-medium">存储</th>
                <th className="py-2 pr-4 font-medium">工单数</th>
                <th className="py-2 font-medium">操作</th>
              </tr>
            </thead>
            <tbody>
              {tenants.map((item) => (
                <tr key={item.tenantId} className="border-b border-slate-50">
                  <td className="py-2 pr-4 font-medium text-slate-800">
                    {item.tenantId}
                    {item.isDefault ? (
                      <span className="ml-1.5 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-600">
                        默认
                      </span>
                    ) : null}
                    {item.isCurrent ? (
                      <span className="ml-1.5 rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] text-emerald-700">
                        当前
                      </span>
                    ) : null}
                  </td>
                  <td className="py-2 pr-4 text-slate-600">
                    {item.initialized ? '已初始化' : '未初始化'}
                  </td>
                  <td className="py-2 pr-4 text-slate-600">
                    {item.storageKind}
                  </td>
                  <td className="py-2 pr-4 text-slate-600">
                    {item.ticketCount}
                  </td>
                  <td className="py-2">
                    <button
                      type="button"
                      onClick={() => void handleReset(item.tenantId)}
                      disabled={busy !== null}
                      className="rounded-md border border-slate-200 px-2 py-1 text-slate-600 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {busy === `reset:${item.tenantId}`
                        ? '正在重置…'
                        : '重置数据'}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </section>
  );
}
