import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import {
  AgentsOfflineError,
  decideSupervisorApproval,
  streamSupervisorChat,
} from '../lib/agentsSse';
import {
  clearAgentsToken,
  readAgentsToken,
  saveAgentsToken,
} from '../lib/auth';
import { Icon } from './Icons';
import { Alert, Badge, Button, Card, CopyButton, INPUT_CLASS, TEXTAREA_CLASS } from './ui';
import type { BadgeTone } from './ui';

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  notes: string[];
  status: 'streaming' | 'done' | 'error';
}

type ApprovalCardStatus =
  | 'pending'
  | 'submitting'
  | 'approved'
  | 'rejected'
  | 'error';

interface ApprovalCard {
  approvalId: string;
  toolName: string;
  arguments: string;
  status: ApprovalCardStatus;
  error?: string;
}

interface SupervisorChatProps {
  initialPrompt?: string;
  onServiceReachable?: () => void;
  onServiceUnreachable?: () => void;
}

const EXAMPLE_PROMPTS = [
  '帮我查一下工号 U1008 的账号状态，只查询不要执行任何动作',
  '帮我新建一张工单：VPN 连不上，设备 D-1008，工号 U1008',
  '帮我查一下 VPN 服务当前状态，只读查询即可',
];

function messageContent(message: ChatMessage): string {
  if (message.content.length > 0) {
    return message.content;
  }
  if (message.status === 'streaming') {
    return '正在思考并生成回复';
  }
  return '（无文本输出）';
}

function approvalStatusMeta(status: ApprovalCardStatus): { label: string; tone: BadgeTone } {
  switch (status) {
    case 'pending':
      return { label: '待决定', tone: 'warning' };
    case 'submitting':
      return { label: '提交中…', tone: 'neutral' };
    case 'approved':
      return { label: '已批准', tone: 'success' };
    case 'rejected':
      return { label: '已拒绝', tone: 'danger' };
    default:
      return { label: '提交失败', tone: 'danger' };
  }
}

function prettyArguments(raw: string): string {
  if (!raw) {
    return '';
  }
  try {
    return JSON.stringify(JSON.parse(raw), null, 2);
  } catch {
    return raw;
  }
}

export function SupervisorChat({
  initialPrompt,
  onServiceReachable,
  onServiceUnreachable,
}: SupervisorChatProps) {
  const uid = useId();
  const tokenInputId = `${uid}-agents-token`;
  const messageInputId = `${uid}-chat-input`;

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [approvals, setApprovals] = useState<ApprovalCard[]>([]);
  const [sessionId, setSessionId] = useState<string | undefined>(undefined);
  const [input, setInput] = useState(() => initialPrompt ?? '');
  const [streaming, setStreaming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [agentsToken, setAgentsToken] = useState<string>(() => readAgentsToken());
  const abortRef = useRef<AbortController | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const reachRef = useRef(onServiceReachable);
  const unreachRef = useRef(onServiceUnreachable);
  reachRef.current = onServiceReachable;
  unreachRef.current = onServiceUnreachable;

  const appendAssistantText = useCallback((id: string, delta: string) => {
    setMessages((previous) =>
      previous.map((message) =>
        message.id === id
          ? { ...message, content: message.content + delta }
          : message,
      ),
    );
  }, []);

  const appendAssistantNote = useCallback((id: string, note: string) => {
    setMessages((previous) =>
      previous.map((message) => {
        if (message.id !== id) {
          return message;
        }
        if (message.notes.at(-1) === note) {
          return message;
        }
        return { ...message, notes: [...message.notes, note] };
      }),
    );
  }, []);

  const setAssistantStatus = useCallback(
    (id: string, status: ChatMessage['status']) => {
      setMessages((previous) =>
        previous.map((message) =>
          message.id === id ? { ...message, status } : message,
        ),
      );
    },
    [],
  );

  const finalizeAssistant = useCallback((id: string) => {
    setMessages((previous) =>
      previous.map((message) =>
        message.id === id && message.status === 'streaming'
          ? { ...message, status: 'done' }
          : message,
      ),
    );
  }, []);

  const sendMessage = useCallback(async () => {
    const text = input.trim();
    if (!text || streaming) {
      return;
    }
    const stamp = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
    const assistantId = `assistant-${stamp}`;
    const userMessage: ChatMessage = {
      id: `user-${stamp}`,
      role: 'user',
      content: text,
      notes: [],
      status: 'done',
    };
    const assistantMessage: ChatMessage = {
      id: assistantId,
      role: 'assistant',
      content: '',
      notes: [],
      status: 'streaming',
    };
    setMessages((previous) => [...previous, userMessage, assistantMessage]);
    setInput('');
    setError(null);
    setApprovals([]);
    setStreaming(true);

    const controller = new AbortController();
    abortRef.current = controller;
    try {
      await streamSupervisorChat(
        {
          message: text,
          ...(sessionId ? { sessionId } : {}),
          signal: controller.signal,
        },
        {
          onSession: (payload) => {
            reachRef.current?.();
            setSessionId(payload.sessionId);
          },
          onAgent: (payload) => {
            appendAssistantNote(assistantId, `当前 Agent：${payload.agent}`);
          },
          onToken: (payload) => {
            appendAssistantText(assistantId, payload.delta);
          },
          onTool: (payload) => {
            const label =
              payload.phase === 'called'
                ? `调用工具：${payload.name}`
                : `工具返回：${payload.name}`;
            appendAssistantNote(assistantId, label);
          },
          onHandoff: (payload) => {
            const label =
              payload.phase === 'handoff_requested'
                ? '请求转交专员…'
                : '已转交专员';
            appendAssistantNote(assistantId, label);
          },
          onApprovalRequired: (payload) => {
            setApprovals((previous) => [
              ...previous,
              {
                approvalId: payload.approvalId,
                toolName: payload.toolName,
                arguments: payload.arguments,
                status: 'pending',
              },
            ]);
          },
          onApprovalResolved: (payload) => {
            setApprovals((previous) =>
              previous.map((approval) =>
                approval.approvalId === payload.approvalId
                  ? {
                      ...approval,
                      status: payload.approved ? 'approved' : 'rejected',
                      error: undefined,
                    }
                  : approval,
              ),
            );
          },
          onDone: (payload) => {
            setMessages((previous) =>
              previous.map((message) => {
                if (message.id !== assistantId) {
                  return message;
                }
                const finalText =
                  typeof payload.finalOutput === 'string'
                    ? payload.finalOutput
                    : '';
                const content =
                  message.content.length > 0
                    ? message.content
                    : finalText;
                return { ...message, content, status: 'done' };
              }),
            );
          },
          onError: (payload) => {
            setError(payload.message);
            setAssistantStatus(assistantId, 'error');
          },
        },
      );
    } catch (caught: unknown) {
      if (!controller.signal.aborted) {
        if (caught instanceof AgentsOfflineError) {
          unreachRef.current?.();
        }
        const message =
          caught instanceof Error ? caught.message : '流式请求失败';
        setError(message);
        setAssistantStatus(assistantId, 'error');
      }
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
      }
      setStreaming(false);
      finalizeAssistant(assistantId);
    }
  }, [
    appendAssistantNote,
    appendAssistantText,
    finalizeAssistant,
    input,
    sessionId,
    setAssistantStatus,
    streaming,
  ]);

  const stopStreaming = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    setStreaming(false);
    setMessages((previous) =>
      previous.map((message) =>
        message.status === 'streaming'
          ? { ...message, status: 'done' }
          : message,
      ),
    );
  }, []);

  const startNewSession = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    setMessages([]);
    setApprovals([]);
    setSessionId(undefined);
    setError(null);
    setInput('');
    setStreaming(false);
  }, []);

  const handleApproval = useCallback(
    async (approvalId: string, decision: 'approve' | 'reject') => {
      setApprovals((previous) =>
        previous.map((approval) =>
          approval.approvalId === approvalId
            ? { ...approval, status: 'submitting', error: undefined }
            : approval,
        ),
      );
      try {
        await decideSupervisorApproval(approvalId, decision);
        setApprovals((previous) =>
          previous.map((approval) =>
            approval.approvalId === approvalId
              ? {
                  ...approval,
                  status: decision === 'approve' ? 'approved' : 'rejected',
                  error: undefined,
                }
              : approval,
          ),
        );
      } catch (caught: unknown) {
        const message =
          caught instanceof Error ? caught.message : '审批提交失败';
        setApprovals((previous) =>
          previous.map((approval) =>
            approval.approvalId === approvalId
              ? { ...approval, status: 'error', error: message }
              : approval,
          ),
        );
      }
    },
    [],
  );

  const prevPromptRef = useRef(initialPrompt);
  useEffect(() => {
    if (prevPromptRef.current !== initialPrompt && initialPrompt !== undefined) {
      prevPromptRef.current = initialPrompt;
      if (!streaming) {
        setInput(initialPrompt);
      }
    }
  }, [initialPrompt, streaming]);

  useEffect(
    () => () => {
      abortRef.current?.abort();
    },
    [],
  );

  useEffect(() => {
    const container = listRef.current;
    if (!container || (messages.length === 0 && approvals.length === 0)) {
      return;
    }
    container.scrollTop = container.scrollHeight;
  }, [messages, approvals]);

  const handleComposerKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void sendMessage();
    }
  };

  return (
    <Card
      title={
        <span className="inline-flex items-center gap-2">
          <Icon name="assistant" size={18} className="text-blue-600" />
          <span>Supervisor 流式对话</span>
        </span>
      }
      subtitle="OpenAI Agents SDK · fetch POST SSE token 级实时输出（流事件不写入核心 RunTrace）"
      actions={
        <>
          <span className="inline-flex max-w-52 items-center gap-1 rounded-md border border-gray-200 bg-slate-50 px-2 py-1 font-mono text-xs text-slate-600" title={sessionId ? `会话 ID：${sessionId}` : '尚未分配 sessionId'}>
            <span className="truncate">{sessionId ? `session: ${sessionId.slice(0, 12)}…` : '新会话（未分配 sessionId）'}</span>
            {sessionId ? <CopyButton text={sessionId} label="复制 sessionId" /> : null}
          </span>
          <Button size="sm" variant="secondary" icon="refresh" onClick={startNewSession}>
            新会话
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {/* 独立的 Agents Token 配置 */}
        <div className="flex flex-wrap items-end gap-3 rounded-lg border border-gray-200 bg-slate-50 p-3">
          <div className="min-w-0 flex-1">
            <label htmlFor={tokenInputId} className="block text-xs font-medium text-gray-700">
              AGENTS_HTTP_TOKEN（可选，与 Core API Token 相互独立）
            </label>
            <input
              id={tokenInputId}
              type="password"
              value={agentsToken}
              onChange={(event) => {
                const value = event.target.value;
                setAgentsToken(value);
                if (value.trim()) {
                  saveAgentsToken(value);
                } else {
                  clearAgentsToken();
                }
              }}
              placeholder="未启用 AGENTS_HTTP_TOKEN 时留空"
              autoComplete="off"
              className={`${INPUT_CLASS} mt-1.5 font-mono text-xs`}
            />
          </div>
          <p className="text-xs text-slate-500">
            {agentsToken.trim()
              ? '已保存至当前标签页 sessionStorage'
              : '留空则不发送 Authorization 头'}
          </p>
        </div>

        {error ? (
          <Alert tone="error" title="Supervisor 返回错误或连接异常" live>
            {error}
          </Alert>
        ) : null}

        {/* 消息流区域 */}
        <div
          ref={listRef}
          className="max-h-[480px] min-h-[320px] space-y-3 overflow-y-auto rounded-xl border border-gray-200 bg-slate-50/70 p-3 sm:p-4"
          aria-label="对话消息记录"
        >
          {messages.length === 0 ? (
            <div className="py-6 text-center">
              <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl bg-blue-50 text-blue-600">
                <Icon name="assistant" size={22} />
              </div>
              <p className="mt-3 text-sm font-semibold text-gray-900">开始与 Supervisor 对话</p>
              <p className="mt-1 text-xs text-slate-500">
                点击下方示例填入输入框（不会自动发送），确认后再点击发送。
              </p>
              <div className="mx-auto mt-4 flex max-w-2xl flex-col gap-2 sm:flex-row sm:flex-wrap sm:justify-center">
                {EXAMPLE_PROMPTS.map((example) => (
                  <button
                    key={example}
                    type="button"
                    onClick={() => setInput(example)}
                    className="rounded-lg border border-gray-200 bg-white px-3 py-2 text-left text-xs text-slate-700 transition-all duration-200 hover:border-blue-300 hover:bg-blue-50/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2 active:scale-[0.98]"
                  >
                    {example}
                  </button>
                ))}
              </div>
            </div>
          ) : null}

          {messages.map((message) => {
            const isUser = message.role === 'user';
            return (
              <div key={message.id} className={isUser ? 'flex justify-end' : 'flex justify-start'}>
                <div
                  className={
                    isUser
                      ? 'max-w-[88%] rounded-xl bg-blue-600 px-4 py-2.5 text-white shadow-sm sm:max-w-[78%]'
                      : 'max-w-[94%] rounded-xl border border-gray-200 bg-white px-4 py-3 text-gray-900 shadow-sm sm:max-w-[85%]'
                  }
                >
                  <div className={`mb-1 text-[11px] font-medium ${isUser ? 'text-blue-100' : 'text-slate-400'}`}>
                    {isUser ? '我' : 'Supervisor'}
                    {message.status === 'error' ? ' · 本轮异常结束' : ''}
                  </div>
                  {!isUser && message.notes.length > 0 ? (
                    <ul className="mb-2 space-y-1 border-b border-gray-100 pb-2 text-[11px] text-slate-500" aria-label="Agent 执行动态">
                      {message.notes.map((note, index) => (
                        <li key={`${message.id}-note-${index}`} className="flex items-start gap-1.5">
                          <span className="mt-1.5 h-1 w-1 shrink-0 rounded-md bg-blue-400" aria-hidden="true" />
                          <span>{note}</span>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                  <p className={`whitespace-pre-wrap break-words text-sm leading-relaxed ${isUser ? 'text-white' : 'text-gray-900'}`}>
                    {messageContent(message)}
                    {message.status === 'streaming' ? (
                      <span className="ml-1 inline-block h-3.5 w-1.5 animate-pulse bg-blue-500 align-middle" aria-hidden="true" />
                    ) : null}
                  </p>
                </div>
              </div>
            );
          })}

          {approvals.length > 0 ? (
            <div className="space-y-2.5" aria-label="Supervisor 工具审批">
              {approvals.map((approval) => {
                const meta = approvalStatusMeta(approval.status);
                return (
                  <div
                    key={approval.approvalId}
                    className="rounded-xl border border-amber-200 bg-amber-50/80 p-4"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-sm font-semibold text-amber-950">
                        工具审批请求：<span className="font-mono">{approval.toolName}</span>
                      </span>
                      <Badge tone={meta.tone} dot>{meta.label}</Badge>
                    </div>
                    {approval.arguments ? (
                      <pre className="mt-2.5 max-h-40 overflow-auto rounded-lg border border-amber-100 bg-white p-3 font-mono text-xs text-slate-700">
                        {prettyArguments(approval.arguments)}
                      </pre>
                    ) : null}
                    {approval.status === 'pending' || approval.status === 'error' ? (
                      <div className="mt-3 flex flex-wrap items-center gap-2">
                        <Button
                          size="sm"
                          variant="primary"
                          onClick={() => void handleApproval(approval.approvalId, 'approve')}
                        >
                          批准工具调用
                        </Button>
                        <Button
                          size="sm"
                          variant="dangerOutline"
                          onClick={() => void handleApproval(approval.approvalId, 'reject')}
                        >
                          拒绝（默认安全）
                        </Button>
                        <span className="text-xs text-amber-900">
                          超时或断开会按拒绝处理；批准 start_ticket_run 也仍需核心审批中心复核高风险动作。
                        </span>
                      </div>
                    ) : null}
                    {approval.error ? (
                      <p role="alert" className="mt-2 text-xs text-rose-700">
                        {approval.error}
                      </p>
                    ) : null}
                  </div>
                );
              })}
            </div>
          ) : null}

        </div>

        {/* 输入区 */}
        <form
          className="space-y-2"
          onSubmit={(event) => {
            event.preventDefault();
            void sendMessage();
          }}
        >
          <label htmlFor={messageInputId} className="sr-only">给 Supervisor 发送消息</label>
          <textarea
            id={messageInputId}
            rows={2}
            value={input}
            onChange={(event) => setInput(event.target.value)}
            onKeyDown={handleComposerKeyDown}
            disabled={streaming}
            placeholder="给 Supervisor 发消息…（Enter 发送，Shift + Enter 换行）"
            className={TEXTAREA_CLASS}
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-slate-400">
              会话保存在 Supervisor 服务内存中，重启后失效；多轮上下文由 sessionId 关联。
            </p>
            <div className="flex items-center gap-2">
              {streaming ? (
                <Button type="button" variant="dangerOutline" icon="stop" onClick={stopStreaming}>
                  停止生成
                </Button>
              ) : (
                <Button type="submit" variant="primary" icon="send" disabled={!input.trim()}>
                  发送
                </Button>
              )}
            </div>
          </div>
        </form>
      </div>
    </Card>
  );
}
