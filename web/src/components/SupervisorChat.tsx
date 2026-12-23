import { useCallback, useEffect, useRef, useState } from 'react';
import {
  decideSupervisorApproval,
  streamSupervisorChat,
} from '../lib/agentsSse';
import {
  clearAgentsToken,
  readAgentsToken,
  saveAgentsToken,
} from '../lib/auth';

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

function messageContent(message: ChatMessage): string {
  if (message.content.length > 0) {
    return message.content;
  }
  if (message.status === 'streaming') {
    return '…';
  }
  return '（无文本输出）';
}

function approvalStatusLabel(status: ApprovalCardStatus): string {
  switch (status) {
    case 'pending':
      return '待决定';
    case 'submitting':
      return '提交中…';
    case 'approved':
      return '已批准';
    case 'rejected':
      return '已拒绝';
    default:
      return '提交失败';
  }
}

function approvalBadgeClass(status: ApprovalCardStatus): string {
  switch (status) {
    case 'approved':
      return 'bg-emerald-100 text-emerald-700';
    case 'rejected':
      return 'bg-rose-100 text-rose-700';
    case 'error':
      return 'bg-rose-100 text-rose-700';
    case 'submitting':
      return 'bg-slate-100 text-slate-600';
    default:
      return 'bg-amber-100 text-amber-700';
  }
}

export function SupervisorChat() {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [approvals, setApprovals] = useState<ApprovalCard[]>([]);
  const [sessionId, setSessionId] = useState<string | undefined>(undefined);
  const [input, setInput] = useState('');
  const [streaming, setStreaming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [agentsToken, setAgentsToken] = useState<string>(() =>
    readAgentsToken(),
  );
  const abortRef = useRef<AbortController | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);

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

  useEffect(
    () => () => {
      abortRef.current?.abort();
    },
    [],
  );

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ block: 'end' });
  }, [messages, approvals]);

  return (
    <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">
            Supervisor（OpenAI Agents SDK 流式）
          </h2>
          <p className="mt-0.5 text-xs text-slate-500">
            通过 agents HTTP SSE 实时输出 token、工具调用与审批卡片；需先启动
            <code className="ml-1 rounded bg-slate-100 px-1 py-0.5">
              pnpm --dir agents serve
            </code>
          </p>
        </div>
        <div className="flex items-center gap-2 text-xs">
          <span className="max-w-40 truncate rounded-full bg-slate-100 px-2 py-0.5 font-mono text-slate-600">
            {sessionId ?? '新会话'}
          </span>
          <button
            type="button"
            onClick={startNewSession}
            className="rounded-md border border-slate-200 px-2 py-1 text-slate-600 transition hover:bg-slate-50"
          >
            新会话
          </button>
        </div>
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-slate-500">
        <label htmlFor="agents-http-token" className="shrink-0">
          Agents HTTP Token（可选）：
        </label>
        <input
          id="agents-http-token"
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
          placeholder="Agents HTTP Token（可选）"
          autoComplete="off"
          className="w-56 max-w-full rounded-md border border-slate-200 px-2.5 py-1 text-xs text-slate-800 outline-none transition focus:border-slate-400"
        />
        <span className="text-[11px] text-slate-400">
          本地未启用 AGENTS_HTTP_TOKEN 时可留空，与 Core Token 独立保存
        </span>
      </div>

      {error ? (
        <p className="mt-2 rounded-md bg-rose-50 px-3 py-2 text-xs text-rose-700">
          {error}
        </p>
      ) : null}

      <div className="mt-3 max-h-[360px] space-y-2 overflow-y-auto rounded-lg border border-slate-100 bg-slate-50/60 p-3">
        {messages.length === 0 ? (
          <p className="text-xs text-slate-400">
            输入消息开始与 Supervisor 流式对话，例如“帮我查一下工号 U1008 的账号状态，只查询不要执行任何动作”。
          </p>
        ) : null}
        {messages.map((message) => {
          const isUser = message.role === 'user';
          const bubbleClass = isUser
            ? 'ml-auto max-w-[85%] rounded-lg bg-slate-900 px-3 py-2 text-white'
            : 'max-w-[90%] rounded-lg border border-slate-200 bg-white px-3 py-2 text-slate-800';
          const content = messageContent(message);
          return (
            <div key={message.id} className={bubbleClass}>
              {message.notes.length > 0 ? (
                <div className="mb-1.5 space-y-0.5 text-[10px] text-slate-500">
                  {message.notes.map((note, index) => (
                    <p key={`${message.id}-note-${index}`}>{note}</p>
                  ))}
                </div>
              ) : null}
              <p className="whitespace-pre-wrap break-words text-xs leading-relaxed">
                {content}
                {message.status === 'streaming' ? (
                  <span className="ml-0.5 inline-block h-3 w-1 animate-pulse bg-slate-400 align-middle" />
                ) : null}
              </p>
            </div>
          );
        })}
        {approvals.map((approval) => (
          <div
            key={approval.approvalId}
            className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-medium text-amber-900">
                工具审批请求：{approval.toolName}
              </span>
              <span
                className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${approvalBadgeClass(
                  approval.status,
                )}`}
              >
                {approvalStatusLabel(approval.status)}
              </span>
            </div>
            {approval.arguments ? (
              <pre className="mt-2 overflow-x-auto rounded bg-white/80 p-2 font-mono text-[10px] text-slate-700">
                {approval.arguments}
              </pre>
            ) : null}
            {approval.status === 'pending' ? (
              <div className="mt-2 flex gap-2">
                <button
                  type="button"
                  onClick={() =>
                    void handleApproval(approval.approvalId, 'approve')
                  }
                  className="rounded-md bg-emerald-600 px-2.5 py-1 text-[10px] font-medium text-white transition hover:bg-emerald-700"
                >
                  批准
                </button>
                <button
                  type="button"
                  onClick={() =>
                    void handleApproval(approval.approvalId, 'reject')
                  }
                  className="rounded-md bg-rose-600 px-2.5 py-1 text-[10px] font-medium text-white transition hover:bg-rose-700"
                >
                  拒绝
                </button>
              </div>
            ) : null}
            {approval.error ? (
              <p className="mt-1.5 text-[10px] text-rose-700">
                {approval.error}
              </p>
            ) : null}
          </div>
        ))}
        <div ref={bottomRef} />
      </div>

      <form
        className="mt-3 flex items-center gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          void sendMessage();
        }}
      >
        <input
          type="text"
          value={input}
          onChange={(event) => setInput(event.target.value)}
          disabled={streaming}
          placeholder="给 Supervisor 发消息…"
          className="min-w-0 flex-1 rounded-md border border-slate-200 px-3 py-1.5 text-xs text-slate-800 outline-none transition focus:border-slate-400 disabled:bg-slate-50"
        />
        {streaming ? (
          <button
            type="button"
            onClick={stopStreaming}
            className="rounded-md border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-medium text-rose-700 transition hover:bg-rose-100"
          >
            停止
          </button>
        ) : (
          <button
            type="submit"
            disabled={!input.trim()}
            className="rounded-md bg-slate-900 px-3 py-1.5 text-xs font-medium text-white transition hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50"
          >
            发送
          </button>
        )}
      </form>
    </section>
  );
}
