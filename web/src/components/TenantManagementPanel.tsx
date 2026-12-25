import { useCallback, useEffect, useId, useState, type FormEvent } from 'react';
import {
  createTenant,
  isHttpStatus,
  listTenants,
  resetTenant,
  toErrorMessage,
  type TenantSummary,
} from '../lib/api';
import { Icon } from './Icons';
import { Alert, Badge, Button, Card, INPUT_CLASS, LABEL_CLASS, LoadingBlock } from './ui';

interface TenantManagementPanelProps {
  onClose?: () => void;
}

const TENANT_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

function permissionMessage(error: unknown): string {
  if (isHttpStatus(error, 403)) {
    return `仅平台管理员可管理租户（HTTP 403）：${toErrorMessage(error)}`;
  }
  if (isHttpStatus(error, 400)) {
    return `租户参数无效：${toErrorMessage(error)}`;
  }
  return toErrorMessage(error);
}

export function TenantManagementPanel({ onClose }: TenantManagementPanelProps) {
  const inputId = useId();
  const [tenants, setTenants] = useState<TenantSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [forbidden, setForbidden] = useState(false);
  const [tenantId, setTenantId] = useState('');
  const [includeRuns, setIncludeRuns] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirmingReset, setConfirmingReset] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    setForbidden(false);
    try {
      setTenants(await listTenants());
    } catch (caught) {
      setForbidden(isHttpStatus(caught, 403));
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
    if (busy) {
      return;
    }
    const trimmed = tenantId.trim();
    if (!trimmed) {
      setError('请输入 tenantId');
      return;
    }
    if (!TENANT_ID_PATTERN.test(trimmed)) {
      setError('tenantId 格式不合法：须以字母或数字开头，仅包含字母、数字、点、下划线或短横线，长度 1–64 位');
      return;
    }
    setBusy('create');
    setError(null);
    setNotice(null);
    try {
      await createTenant(trimmed);
      setTenantId('');
      setNotice(`租户 ${trimmed} 初始化成功`);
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
    setNotice(null);
    try {
      await resetTenant(target, includeRuns);
      setConfirmingReset(null);
      setNotice(
        includeRuns
          ? `租户 ${target} 已重置（包含清空 runs/traces）`
          : `租户 ${target} 已重置（已保留历史 runs/traces）`,
      );
      await load();
    } catch (caught) {
      setError(permissionMessage(caught));
    } finally {
      setBusy(null);
    }
  };

  return (
    <Card
      title={
        <span className="inline-flex items-center gap-2">
          <Icon name="layers" size={18} className="text-blue-600" />
          <span>租户管理</span>
        </span>
      }
      subtitle="查看租户摘要、初始化新租户或重置单个租户运行期数据（不读取其他租户工单内容）"
      actions={
        <>
          <Button size="sm" icon="refresh" onClick={() => void load()} disabled={loading}>
            刷新列表
          </Button>
          {onClose ? (
            <Button size="sm" variant="ghost" onClick={onClose}>
              关闭
            </Button>
          ) : null}
        </>
      }
    >
      {loading && tenants.length === 0 ? (
        <LoadingBlock label="正在加载租户列表…" rows={3} />
      ) : forbidden ? (
        <Alert
          tone="warning"
          title="仅平台管理员可管理租户"
          action={<Button size="sm" onClick={() => void load()}>重新检查权限</Button>}
        >
          <p>{error}</p>
          <p className="mt-1.5 text-xs text-slate-600">
            平台管理员由服务端 <code className="rounded bg-white px-1 font-mono">TRIAGELOOP_PLATFORM_ADMINS</code> 配置（格式 tenantId:userId，角色须为 admin）；认证关闭的本地默认模式 default/local 自动允许。
          </p>
        </Alert>
      ) : (
        <div className="space-y-5">
          {/* 初始化新租户 */}
          <form
            className="rounded-xl border border-gray-200 bg-slate-50/70 p-4"
            onSubmit={(event) => void handleCreate(event)}
            noValidate
          >
            <div className="grid grid-cols-1 items-end gap-3 md:grid-cols-[minmax(0,1fr)_auto]">
              <div>
                <label htmlFor={inputId} className={LABEL_CLASS}>
                  初始化新租户 tenantId
                </label>
                <input
                  id={inputId}
                  value={tenantId}
                  onChange={(event) => setTenantId(event.target.value)}
                  placeholder="例如 acme（字母或数字开头，1–64 位）"
                  disabled={busy !== null}
                  className={`${INPUT_CLASS} mt-1.5 font-mono`}
                />
              </div>
              <Button type="submit" variant="primary" icon="plus" loading={busy === 'create'} disabled={busy !== null && busy !== 'create'}>
                {busy === 'create' ? '正在初始化…' : '初始化租户'}
              </Button>
            </div>
          </form>

          {/* 重置选项 */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-200 bg-amber-50/60 px-3.5 py-2.5 text-xs text-amber-950">
            <label className="flex cursor-pointer items-center gap-2 font-medium">
              <input
                type="checkbox"
                checked={includeRuns}
                onChange={(event) => {
                  setIncludeRuns(event.target.checked);
                  setConfirmingReset(null);
                }}
                disabled={busy !== null}
                className="h-4 w-4 rounded border-gray-300 text-blue-600 focus:ring-2 focus:ring-blue-500 focus:ring-offset-2"
              />
              重置时同时清空该租户的 runs / traces
            </label>
            <span className="text-amber-800">
              {includeRuns ? '当前模式：清空全部运行历史与沙箱数据' : '当前模式：重置沙箱工单与审批，保留历史 Trace'}
            </span>
          </div>

          {error ? <Alert tone="error" live>{error}</Alert> : null}
          {notice ? <Alert tone="success" live>{notice}</Alert> : null}

          {tenants.length === 0 ? (
            <p className="py-4 text-center text-sm text-slate-500">暂无租户记录。</p>
          ) : (
            <div className="overflow-x-auto rounded-lg border border-gray-200">
              <table className="min-w-full text-left text-xs">
                <thead className="bg-slate-50 text-slate-600">
                  <tr className="border-b border-gray-200">
                    <th scope="col" className="px-4 py-3 font-medium">tenantId</th>
                    <th scope="col" className="px-4 py-3 font-medium">初始化状态</th>
                    <th scope="col" className="px-4 py-3 font-medium">存储类型</th>
                    <th scope="col" className="px-4 py-3 font-medium text-right">工单数</th>
                    <th scope="col" className="px-4 py-3 font-medium">重置操作</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100 bg-white">
                  {tenants.map((item) => {
                    const confirming = confirmingReset === item.tenantId;
                    return (
                      <tr key={item.tenantId} className="transition-colors duration-200 hover:bg-gray-50">
                        <td className="px-4 py-3">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-mono text-sm font-semibold text-gray-900">{item.tenantId}</span>
                            {item.isDefault ? <Badge tone="neutral">默认</Badge> : null}
                            {item.isCurrent ? <Badge tone="info">当前</Badge> : null}
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          {item.initialized ? (
                            <Badge tone="success">已初始化</Badge>
                          ) : (
                            <Badge tone="warning">未初始化</Badge>
                          )}
                        </td>
                        <td className="px-4 py-3 font-mono text-gray-700">{item.storageKind}</td>
                        <td className="px-4 py-3 text-right font-mono font-medium text-gray-900">{item.ticketCount}</td>
                        <td className="px-4 py-3">
                          {confirming ? (
                            <div className="flex flex-wrap items-center gap-2">
                              <Button
                                size="sm"
                                variant="danger"
                                onClick={() => void handleReset(item.tenantId)}
                                loading={busy === `reset:${item.tenantId}`}
                                disabled={busy !== null && busy !== `reset:${item.tenantId}`}
                              >
                                确认重置
                              </Button>
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={() => setConfirmingReset(null)}
                                disabled={busy !== null}
                              >
                                取消
                              </Button>
                              <p className="w-full text-[11px] text-rose-700">
                                将重置「{item.tenantId}」{includeRuns ? '并清空全部 runs/traces' : '（保留历史 runs/traces）'}，不可撤销。
                              </p>
                            </div>
                          ) : (
                            <Button
                              size="sm"
                              variant="dangerOutline"
                              onClick={() => {
                                setConfirmingReset(item.tenantId);
                                setNotice(null);
                              }}
                              disabled={busy !== null}
                            >
                              重置数据
                            </Button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          <p className="text-xs text-slate-400">
            说明：面板仅展示各租户摘要与工单数量，不跨租户读取工单正文；初始化与重置操作会写入审计日志（tenant.create / tenant.reset）。
          </p>
        </div>
      )}
    </Card>
  );
}
