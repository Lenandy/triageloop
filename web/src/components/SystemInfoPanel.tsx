import { useCallback, useEffect, useState } from 'react';
import { fetchSystemInfo, isHttpStatus, toErrorMessage } from '../lib/api';
import type { SystemInfoResponse } from '../lib/types';
import { Icon } from './Icons';
import { Alert, Badge, Button, Card, LoadingBlock } from './ui';

export function SystemInfoPanel() {
  const [info, setInfo] = useState<SystemInfoResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [forbidden, setForbidden] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    setForbidden(false);
    try {
      setInfo(await fetchSystemInfo());
    } catch (caught) {
      setForbidden(isHttpStatus(caught, 403));
      setError(toErrorMessage(caught));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <Card
      title={
        <span className="inline-flex items-center gap-2">
          <Icon name="admin" size={18} className="text-blue-600" />
          <span>系统配置摘要</span>
          <code className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] font-normal text-slate-500">/system/info</code>
        </span>
      }
      subtitle="只读配置概览，不包含任何密钥、Token 或服务器绝对路径"
      actions={
        <Button size="sm" icon="refresh" onClick={() => void load()} disabled={loading}>
          刷新
        </Button>
      }
    >
      {loading && !info ? (
        <LoadingBlock label="正在加载系统配置摘要…" rows={3} />
      ) : forbidden ? (
        <Alert
          tone="warning"
          title="无权查看系统配置（需要 admin 角色）"
          action={<Button size="sm" onClick={() => void load()}>重试</Button>}
        >
          GET /system/info 仅允许 principal.role 为 admin 的身份访问，当前服务端返回 HTTP 403（{error}）。
        </Alert>
      ) : error && !info ? (
        <Alert
          tone="error"
          title="加载系统信息失败"
          action={<Button size="sm" onClick={() => void load()}>重试</Button>}
        >
          {error}
        </Alert>
      ) : info ? (
        <div className="space-y-5">
          {error ? (
            <Alert tone="warning" title="刷新失败，当前显示上次加载的配置">
              {error}
            </Alert>
          ) : null}

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            <div className="rounded-xl border border-gray-200 bg-slate-50/50 p-4">
              <h3 className="text-sm font-semibold text-gray-900">认证与存储</h3>
              <dl className="mt-3 space-y-2.5 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-slate-500">API 认证</dt>
                  <dd>
                    {info.authEnabled ? <Badge tone="success" dot>已启用</Badge> : <Badge tone="neutral" dot>未启用（本地模式）</Badge>}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-slate-500">OIDC 单点登录</dt>
                  <dd>
                    {info.oidcEnabled ? <Badge tone="success" dot>已启用</Badge> : <Badge tone="neutral">未启用</Badge>}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-slate-500">运行期存储类型</dt>
                  <dd className="font-mono font-semibold text-gray-900">{info.storageKind}</dd>
                </div>
              </dl>
            </div>

            <div className="rounded-xl border border-gray-200 bg-slate-50/50 p-4">
              <h3 className="text-sm font-semibold text-gray-900">检索与 Embedding</h3>
              <dl className="mt-3 space-y-2.5 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-slate-500">检索策略</dt>
                  <dd>
                    <Badge tone="info" className="font-mono">{info.retrieval.strategy}</Badge>
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-slate-500">向量模型配置</dt>
                  <dd>
                    {info.retrieval.embeddingConfigured ? (
                      <Badge tone="success">已配置</Badge>
                    ) : (
                      <Badge tone="neutral">未配置</Badge>
                    )}
                  </dd>
                </div>
                <div className="pt-1">
                  <dt className="text-slate-500">模型文件</dt>
                  <dd className="mt-1 break-all font-mono text-gray-900">
                    {info.retrieval.embeddingModel ?? '（未配置，仅使用 BM25 检索）'}
                  </dd>
                </div>
              </dl>
            </div>

            <div className="rounded-xl border border-gray-200 bg-slate-50/50 p-4">
              <h3 className="text-sm font-semibold text-gray-900">LLM 运行时</h3>
              <dl className="mt-3 space-y-2.5 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-slate-500">Provider / 配置状态</dt>
                  <dd className="flex items-center gap-1.5">
                    <span className="font-mono text-gray-800">{info.llm.provider}</span>
                    {info.llm.configured ? <Badge tone="success">已配置</Badge> : <Badge tone="warning">未配置</Badge>}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-slate-500">模型</dt>
                  <dd className="font-mono text-gray-900">{info.llm.model ?? '—'}</dd>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-slate-500">Prompt / Schema 版本</dt>
                  <dd className="font-mono text-gray-900">
                    {info.llm.promptVersion} / v{info.llm.schemaVersion}
                  </dd>
                </div>
              </dl>
            </div>
          </div>

          {!info.llm.configured ? (
            <Alert tone="info" title="未配置真实 LLM 模型">
              服务仍可正常启动并提供只读查询与健康检查，但「运行工单」与实时 SSE 启动运行会返回 503 提示。可在服务端 .env 中配置 LLM_BASE_URL、LLM_API_KEY、LLM_MODEL 后重启。
            </Alert>
          ) : null}
        </div>
      ) : null}
    </Card>
  );
}
