import { useCallback, useEffect, useId, useMemo, useState } from 'react';
import { fetchAuditLogs, isHttpStatus, toErrorMessage } from '../lib/api';
import { auditActionLabel, formatDateTime } from '../lib/format';
import type { AuditRecord } from '../lib/types';
import { Icon } from './Icons';
import { Alert, Badge, Button, Card, INPUT_CLASS, LoadingBlock, SELECT_CLASS } from './ui';
import type { BadgeTone } from './ui';

const AUDIT_ACTIONS = [
  'ticket.create',
  'ticket.run',
  'ticket.stream',
  'approval.decide',
  'run.resume',
  'tenant.create',
  'tenant.reset',
  'auth.failure',
  'auth.forbidden',
  'rate.limited',
] as const;

const PAGE_SIZE = 25;

function statusTone(code: number): BadgeTone {
  if (code >= 200 && code < 300) return 'success';
  if (code >= 400 && code < 500) return 'warning';
  if (code >= 500) return 'danger';
  return 'neutral';
}

export function AuditLogPanel() {
  const uid = useId();
  const actionId = `${uid}-action`;
  const statusId = `${uid}-status`;
  const searchId = `${uid}-search`;
  const limitId = `${uid}-limit`;

  const [records, setRecords] = useState<AuditRecord[]>([]);
  const [limit, setLimit] = useState(200);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [forbidden, setForbidden] = useState(false);

  const [actionFilter, setActionFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    setForbidden(false);
    try {
      setRecords(await fetchAuditLogs(limit));
      setPage(1);
    } catch (caught) {
      setForbidden(isHttpStatus(caught, 403));
      setError(toErrorMessage(caught));
    } finally {
      setLoading(false);
    }
  }, [limit]);

  useEffect(() => {
    void load();
  }, [load]);

  const concreteStatuses = useMemo(() => {
    const set = new Set<number>();
    for (const record of records) {
      set.add(record.statusCode);
    }
    return Array.from(set).sort((a, b) => a - b);
  }, [records]);

  const filtered = useMemo(() => {
    const keyword = search.trim().toLowerCase();
    return records.filter((record) => {
      if (actionFilter !== 'all' && record.action !== actionFilter) {
        return false;
      }
      if (statusFilter === '2xx' && !(record.statusCode >= 200 && record.statusCode < 300)) {
        return false;
      }
      if (statusFilter === '4xx' && !(record.statusCode >= 400 && record.statusCode < 500)) {
        return false;
      }
      if (statusFilter === '5xx' && !(record.statusCode >= 500 && record.statusCode < 600)) {
        return false;
      }
      if (statusFilter !== 'all' && !['2xx', '4xx', '5xx'].includes(statusFilter)) {
        if (record.statusCode !== Number(statusFilter)) {
          return false;
        }
      }
      if (keyword) {
        const haystack = `${record.path} ${record.userId ?? ''} ${record.tenantId ?? ''} ${record.method} ${record.action}`.toLowerCase();
        if (!haystack.includes(keyword)) {
          return false;
        }
      }
      return true;
    });
  }, [records, actionFilter, statusFilter, search]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pageItems = filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  return (
    <Card
      title={
        <span className="inline-flex items-center gap-2">
          <Icon name="doc" size={18} className="text-blue-600" />
          <span>审计日志</span>
          <code className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] font-normal text-slate-500">/admin/audit-logs</code>
        </span>
      }
      subtitle="安全审计不记录 Token、认证请求头、请求体或 query 参数；数据来自单实例本地 JSONL 文件"
      actions={
        <>
          <label htmlFor={limitId} className="text-xs text-slate-500">拉取条数</label>
          <select
            id={limitId}
            value={limit}
            onChange={(event) => setLimit(Number(event.target.value))}
            disabled={loading}
            className={`${SELECT_CLASS} w-auto px-2 py-1 text-xs`}
          >
            <option value={100}>最近 100 条</option>
            <option value={200}>最近 200 条</option>
            <option value={500}>最近 500 条</option>
          </select>
          <Button size="sm" icon="refresh" onClick={() => void load()} loading={loading}>
            {loading ? '加载中…' : '刷新'}
          </Button>
        </>
      }
    >
      {loading && records.length === 0 ? (
        <LoadingBlock label="正在加载审计日志…" rows={4} />
      ) : forbidden ? (
        <Alert
          tone="warning"
          title="仅平台管理员可查看审计日志"
          action={<Button size="sm" onClick={() => void load()}>重新检查权限</Button>}
        >
          <p>GET /admin/audit-logs 需要平台管理员权限（同 /tenants 授权规则），当前返回 HTTP 403。</p>
          {error ? <p className="mt-1 text-xs text-slate-600">{error}</p> : null}
        </Alert>
      ) : (
        <div className="space-y-4">
          {error ? (
            <Alert tone="error" title="审计日志加载失败" action={<Button size="sm" onClick={() => void load()}>重试</Button>}>
              {error}
            </Alert>
          ) : null}

          <div className="grid grid-cols-1 gap-3 rounded-xl border border-gray-200 bg-slate-50/60 p-3.5 sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <label htmlFor={actionId} className="mb-1 block text-xs font-medium text-gray-700">动作类型</label>
              <select
                id={actionId}
                value={actionFilter}
                onChange={(event) => {
                  setActionFilter(event.target.value);
                  setPage(1);
                }}
                className={SELECT_CLASS}
              >
                <option value="all">全部动作</option>
                {AUDIT_ACTIONS.map((action) => (
                  <option key={action} value={action}>
                    {auditActionLabel(action)}（{action}）
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor={statusId} className="mb-1 block text-xs font-medium text-gray-700">HTTP 状态码</label>
              <select
                id={statusId}
                value={statusFilter}
                onChange={(event) => {
                  setStatusFilter(event.target.value);
                  setPage(1);
                }}
                className={SELECT_CLASS}
              >
                <option value="all">全部状态码</option>
                <option value="2xx">2xx 成功</option>
                <option value="4xx">4xx 客户端/权限错误</option>
                <option value="5xx">5xx 服务端错误</option>
                {concreteStatuses.map((code) => (
                  <option key={code} value={String(code)}>具体状态码：{code}</option>
                ))}
              </select>
            </div>
            <div className="sm:col-span-2">
              <label htmlFor={searchId} className="mb-1 block text-xs font-medium text-gray-700">文本搜索（路径 / 用户 / 租户）</label>
              <input
                id={searchId}
                type="search"
                value={search}
                onChange={(event) => {
                  setSearch(event.target.value);
                  setPage(1);
                }}
                placeholder="例如 /approvals、alice、acme…"
                className={INPUT_CLASS}
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
            <span>
              已加载 {records.length} 条（最新在前），当前筛选命中 <strong className="font-semibold text-gray-800">{filtered.length}</strong> 条
            </span>
            {(actionFilter !== 'all' || statusFilter !== 'all' || search.trim()) ? (
              <button
                type="button"
                onClick={() => {
                  setActionFilter('all');
                  setStatusFilter('all');
                  setSearch('');
                  setPage(1);
                }}
                className="rounded-lg font-medium text-blue-700 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2"
              >
                清除筛选
              </button>
            ) : null}
          </div>

          {pageItems.length === 0 ? (
            <p className="rounded-lg border border-dashed border-gray-300 px-4 py-8 text-center text-sm text-slate-500">
              {records.length === 0 ? '暂无审计日志记录。' : '没有符合当前筛选条件的审计记录。'}
            </p>
          ) : (
            <>
              <div className="overflow-x-auto rounded-lg border border-gray-200">
                <table className="min-w-[900px] w-full text-left text-xs">
                  <thead className="bg-slate-50 text-slate-600">
                    <tr className="border-b border-gray-200">
                      <th scope="col" className="px-3 py-2.5 font-medium">时间</th>
                      <th scope="col" className="px-3 py-2.5 font-medium">动作</th>
                      <th scope="col" className="px-3 py-2.5 font-medium">方法</th>
                      <th scope="col" className="px-3 py-2.5 font-medium">路径</th>
                      <th scope="col" className="px-3 py-2.5 font-medium">状态码</th>
                      <th scope="col" className="px-3 py-2.5 font-medium text-right">耗时</th>
                      <th scope="col" className="px-3 py-2.5 font-medium">租户 / 用户 / 角色</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100 bg-white">
                    {pageItems.map((record, index) => (
                      <tr key={`${record.timestamp}-${index}`} className="transition-colors duration-200 hover:bg-gray-50">
                        <td className="whitespace-nowrap px-3 py-2.5 text-slate-600">{formatDateTime(record.timestamp)}</td>
                        <td className="px-3 py-2.5">
                          <div className="flex flex-col items-start gap-0.5">
                            <Badge tone={record.action.startsWith('auth.') || record.action === 'rate.limited' ? 'warning' : 'info'}>
                              {auditActionLabel(record.action)}
                            </Badge>
                            <code className="font-mono text-[10px] text-slate-400">{record.action}</code>
                          </div>
                        </td>
                        <td className="px-3 py-2.5 font-mono font-medium text-gray-800">{record.method}</td>
                        <td className="max-w-xs px-3 py-2.5 font-mono text-gray-800">
                          <span className="break-all">{record.path}</span>
                        </td>
                        <td className="px-3 py-2.5">
                          <Badge tone={statusTone(record.statusCode)}>{record.statusCode}</Badge>
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono text-gray-700">{record.durationMs} ms</td>
                        <td className="px-3 py-2.5 font-mono text-[11px] leading-snug text-slate-600">
                          <div>租户：{record.tenantId ?? '—'}</div>
                          <div>用户：{record.userId ?? '—'}{record.role ? ` (${record.role})` : ''}</div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
                <span>
                  第 {safePage} / {totalPages} 页（每页 {PAGE_SIZE} 条）
                </span>
                <div className="flex items-center gap-2">
                  <Button size="sm" variant="secondary" disabled={safePage <= 1} onClick={() => setPage(safePage - 1)}>
                    上一页
                  </Button>
                  <Button size="sm" variant="secondary" disabled={safePage >= totalPages} onClick={() => setPage(safePage + 1)}>
                    下一页
                  </Button>
                </div>
              </div>
            </>
          )}
        </div>
      )}
    </Card>
  );
}
