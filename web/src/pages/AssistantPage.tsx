import { useCallback, useEffect, useRef, useState } from 'react';
import { Icon } from '../components/Icons';
import { SupervisorChat } from '../components/SupervisorChat';
import {
  Badge,
  Button,
  Card,
  CopyButton,
  LinkButton,
  Spinner,
} from '../components/ui';
import { fetchAgentsHealth } from '../lib/agentsSse';
import { buildHash, useHashRoute } from '../lib/router';

type ServiceStatus = 'checking' | 'online' | 'offline';

export function AssistantPage() {
  const route = useHashRoute();
  const promptParam = route.query.get('prompt') ?? undefined;

  const [status, setStatus] = useState<ServiceStatus>('checking');
  const [lastCheckedAt, setLastCheckedAt] = useState<string | null>(null);
  const reqRef = useRef(0);

  const checkService = useCallback(async () => {
    reqRef.current += 1;
    const token = reqRef.current;
    setStatus('checking');
    const online = await fetchAgentsHealth();
    if (reqRef.current !== token) {
      return;
    }
    setStatus(online ? 'online' : 'offline');
    setLastCheckedAt(new Date().toLocaleTimeString('zh-CN', { hour12: false }));
  }, []);

  useEffect(() => {
    void checkService();
    return () => {
      reqRef.current += 1;
    };
  }, [checkService]);

  const handleReachable = useCallback(() => {
    setStatus('online');
  }, []);

  const handleUnreachable = useCallback(() => {
    setStatus('offline');
  }, []);

  return (
    <div className="space-y-6">
      {/* 能力边界说明 */}
      <Card
        title={
          <span className="inline-flex flex-wrap items-center gap-2">
            <Icon name="assistant" size={20} className="text-blue-600" />
            <span>Supervisor AI 助手（OpenAI Agents SDK）</span>
            {status === 'online' ? (
              <Badge tone="success" dot>服务在线</Badge>
            ) : status === 'offline' ? (
              <Badge tone="neutral" dot>服务离线</Badge>
            ) : (
              <Badge tone="info">检测中…</Badge>
            )}
          </span>
        }
        subtitle="独立的 Supervisor 服务通过只读 MCP 与核心 REST API 协助排查与创建工单，不替代核心审批 Gate"
        actions={
          <Button size="sm" icon="refresh" onClick={() => void checkService()} disabled={status === 'checking'}>
            {status === 'checking' ? '检测中…' : '重新检测服务'}
          </Button>
        }
      >
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-xl border border-gray-200 bg-slate-50/60 p-4">
            <div className="flex items-center gap-2 text-sm font-semibold text-gray-900">
              <span className="rounded-lg bg-blue-50 p-1.5 text-blue-600"><Icon name="knowledge" size={16} /></span>
              只读 MCP 工具
            </div>
            <p className="mt-2 text-xs leading-relaxed text-slate-600">
              仅可调用 7 个只读工具（查询用户、设备、服务状态、历史与当前工单、运行记录），不能修改沙箱状态。
            </p>
          </div>
          <div className="rounded-xl border border-gray-200 bg-slate-50/60 p-4">
            <div className="flex items-center gap-2 text-sm font-semibold text-gray-900">
              <span className="rounded-lg bg-blue-50 p-1.5 text-blue-600"><Icon name="workbench" size={16} /></span>
              创建 / 启动工单
            </div>
            <p className="mt-2 text-xs leading-relaxed text-slate-600">
              通过受限 function tools（create_ticket / start_ticket_run）协助建单与触发核心 Agent 运行。
            </p>
          </div>
          <div className="rounded-xl border border-gray-200 bg-slate-50/60 p-4">
            <div className="flex items-center gap-2 text-sm font-semibold text-gray-900">
              <span className="rounded-lg bg-amber-50 p-1.5 text-amber-700"><Icon name="approvals" size={16} /></span>
              工具级审批中断
            </div>
            <p className="mt-2 text-xs leading-relaxed text-slate-600">
              敏感工具调用会先弹出审批卡片（默认 60 秒超时或断线均按拒绝处理，绝不自动批准）。
            </p>
          </div>
          <div className="rounded-xl border border-amber-200 bg-amber-50/40 p-4">
            <div className="flex items-center gap-2 text-sm font-semibold text-amber-950">
              <span className="rounded-lg bg-amber-100 p-1.5 text-amber-800"><Icon name="shield" size={16} /></span>
              不执行高风险动作
            </div>
            <p className="mt-2 text-xs leading-relaxed text-amber-900">
              Supervisor 不暴露解锁、安装、授权、更新工单工具。核心运行进入的高风险动作仍须到审批中心/工作台人工批准。
            </p>
          </div>
        </div>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-gray-200 bg-white px-4 py-3 text-xs text-slate-600">
          <span>
            需要批准核心高风险动作？请前往
            <LinkButton href={routeHrefApprovals()} variant="ghost" size="sm" className="mx-1 px-2 py-0.5 text-blue-700">
              审批中心 →
            </LinkButton>
            或
            <LinkButton href={routeHrefWorkbench()} variant="ghost" size="sm" className="mx-1 px-2 py-0.5 text-blue-700">
              工单工作台 →
            </LinkButton>
          </span>
          {lastCheckedAt ? <span className="text-slate-400">最近检测：{lastCheckedAt}</span> : null}
        </div>
      </Card>

      {/* 离线提示 */}
      {status === 'checking' && !lastCheckedAt ? (
        <div role="status" className="flex items-center gap-2 rounded-xl border border-gray-200 bg-white px-4 py-3 text-sm text-slate-600">
          <Spinner size={16} className="text-blue-600" />
          正在检测 Supervisor 流式服务（GET /api/agents/health）…
        </div>
      ) : status === 'offline' ? (
        <Card accent="warning" className="border-amber-300 bg-amber-50/50">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-amber-100 text-amber-800">
              <Icon name="warning" size={22} />
            </div>
            <div className="min-w-0 flex-1">
              <h3 className="text-base font-semibold text-amber-950">Supervisor 服务当前离线（未检测到 127.0.0.1:3100）</h3>
              <p className="mt-1.5 text-sm leading-relaxed text-slate-700">
                Supervisor 是独立于核心 API（3000 端口）的可选服务。未启动它不会影响「工单工作台」「审批中心」等核心功能；如需使用本页流式对话，请在项目根目录另开终端启动：
              </p>
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-white px-3.5 py-2.5">
                <code className="font-mono text-sm font-semibold text-gray-900">pnpm --dir agents serve</code>
                <CopyButton text="pnpm --dir agents serve" label="复制启动命令" />
              </div>
              <ul className="mt-3 list-disc space-y-1 pl-5 text-xs leading-relaxed text-slate-600">
                <li>创建或启动工单还需要核心 API 已启动（<code className="font-mono">pnpm --dir server start</code>）及根目录 <code className="font-mono">.env</code> 中的模型配置。</li>
                <li>若服务端配置了 <code className="font-mono">AGENTS_HTTP_TOKEN</code>，请在下方输入框填写对应 Token（仅存 sessionStorage，与 Core Token 分开）。</li>
                <li>若核心 API 启用了认证，Supervisor 调用核心 REST 工具需要在服务端配置 <code className="font-mono">TRIAGELOOP_API_TOKEN</code>。</li>
              </ul>
              <div className="mt-4">
                <Button variant="primary" size="sm" icon="refresh" onClick={() => void checkService()}>
                  我已启动服务，重新检测
                </Button>
              </div>
            </div>
          </div>
        </Card>
      ) : null}

      <SupervisorChat
        initialPrompt={promptParam}
        onServiceReachable={handleReachable}
        onServiceUnreachable={handleUnreachable}
      />
    </div>
  );
}

function routeHrefApprovals(): string {
  return buildHash('/approvals');
}

function routeHrefWorkbench(): string {
  return buildHash('/workbench');
}
