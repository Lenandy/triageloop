import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from 'node:http';
import {
  InputGuardrailTripwireTriggered,
  OutputGuardrailTripwireTriggered,
  type Agent,
  type AgentOutputType,
  type RunStreamEvent,
} from '@openai/agents';
import { z } from 'zod';
import {
  DEFAULT_HTTP_CONFIG,
  type HttpServerConfig,
} from './http-config.js';
import { ApprovalRegistry } from './pending-approvals.js';
import {
  SessionLimitError,
  SessionStore,
  InvalidSessionIdError,
  SESSION_ID_PATTERN,
} from './sessions.js';
import {
  runSupervisorTurn,
  type TriageLoopRuntime,
} from './runtime.js';

const ChatRequestSchema = z.object({
  message: z.string().trim().min(1).max(4000),
  sessionId: z
    .string()
    .trim()
    .regex(SESSION_ID_PATTERN)
    .optional(),
});

const ApprovalDecisionSchema = z.object({
  decision: z.enum(['approve', 'reject']),
});

class BodyTooLargeError extends Error {
  constructor() {
    super('Request body is too large');
    this.name = 'BodyTooLargeError';
  }
}

class InvalidJsonBodyError extends Error {
  constructor() {
    super('Request body must be valid JSON');
    this.name = 'InvalidJsonBodyError';
  }
}

export type SupervisorTextAgent = Agent<unknown, 'text'>;

export interface CreateSupervisorHttpServerOptions {
  runtime: TriageLoopRuntime;
  config?: Partial<HttpServerConfig>;
  agent?: SupervisorTextAgent;
  now?: () => number;
}

export interface ListeningAddress {
  host: string;
  port: number;
}

export interface SupervisorHttpServer {
  server: Server;
  config: HttpServerConfig;
  listen(): Promise<ListeningAddress>;
  close(): Promise<void>;
}

function digest(value: string): Buffer {
  return createHash('sha256').update(value, 'utf8').digest();
}

function isAuthorized(req: IncomingMessage, token?: string): boolean {
  if (!token) {
    return true;
  }
  const header = req.headers.authorization;
  if (typeof header !== 'string') {
    return false;
  }
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  const candidate = match?.[1]?.trim();
  if (!candidate) {
    return false;
  }
  return timingSafeEqual(digest(candidate), digest(token));
}

function writeJson(
  res: ServerResponse,
  status: number,
  payload: unknown,
): void {
  if (res.writableEnded) {
    return;
  }
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

function formatZodIssues(error: z.ZodError): string {
  return error.issues
    .map((issue) =>
      issue.path.length > 0
        ? `${issue.path.join('.')}: ${issue.message}`
        : issue.message,
    )
    .join('; ');
}

function readRequestBody(
  req: IncomingMessage,
  maxBytes: number,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let settled = false;
    const fail = (error: unknown): void => {
      if (settled) {
        return;
      }
      settled = true;
      reject(error);
    };
    req.on('data', (chunk: Buffer | string) => {
      if (settled) {
        return;
      }
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      size += buffer.length;
      if (size > maxBytes) {
        fail(new BodyTooLargeError());
        req.resume();
        return;
      }
      chunks.push(buffer);
    });
    req.on('end', () => {
      if (settled) {
        return;
      }
      settled = true;
      resolve(Buffer.concat(chunks).toString('utf8'));
    });
    req.on('error', (error) => fail(error));
    req.on('aborted', () => fail(new Error('Request aborted')));
  });
}

async function readJsonBody(
  req: IncomingMessage,
  maxBytes: number,
): Promise<unknown> {
  const raw = await readRequestBody(req, maxBytes);
  if (!raw.trim()) {
    throw new InvalidJsonBodyError();
  }
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    throw new InvalidJsonBodyError();
  }
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null
    ? (value as Record<string, unknown>)
    : undefined;
}

function readItemInfo(item: unknown): {
  name?: string;
  callId?: string;
} {
  const record = asRecord(item);
  if (!record) {
    return {};
  }
  const raw = asRecord(record.rawItem);
  let name: string | undefined;
  if (typeof raw?.name === 'string') {
    name = raw.name;
  } else if (typeof record.name === 'string') {
    name = record.name;
  }
  let callId: string | undefined;
  if (typeof raw?.callId === 'string') {
    callId = raw.callId;
  } else if (typeof record.callId === 'string') {
    callId = record.callId;
  }
  return {
    ...(name ? { name } : {}),
    ...(callId ? { callId } : {}),
  };
}

function emitStreamEvent(
  event: RunStreamEvent,
  write: (event: string, data: unknown) => void,
  toolNamesByCallId: Map<string, string>,
): void {
  if (event.type === 'agent_updated_stream_event') {
    write('agent', { agent: event.agent.name });
    return;
  }
  if (event.type !== 'run_item_stream_event') {
    return;
  }
  switch (event.name) {
    case 'handoff_requested':
    case 'handoff_occurred':
      write('handoff', { phase: event.name });
      return;
    case 'tool_called': {
      const info = readItemInfo(event.item);
      const name = info.name ?? 'unknown';
      if (info.callId) {
        toolNamesByCallId.set(info.callId, name);
      }
      write('tool', {
        phase: 'called',
        name,
        ...(info.callId ? { callId: info.callId } : {}),
      });
      return;
    }
    case 'tool_output': {
      const info = readItemInfo(event.item);
      const resolvedName = info.callId
        ? toolNamesByCallId.get(info.callId)
        : undefined;
      const name = info.name ?? resolvedName ?? 'unknown';
      write('tool', {
        phase: 'output',
        name,
        ...(info.callId ? { callId: info.callId } : {}),
      });
      return;
    }
    default:
      return;
  }
}

function mapRunError(error: unknown): { code: string; message: string } {
  if (error instanceof InputGuardrailTripwireTriggered) {
    return {
      code: 'guardrail_blocked',
      message:
        '安全护栏拦截：输入包含绕过审批相关指令，已阻止运行。',
    };
  }
  if (error instanceof OutputGuardrailTripwireTriggered) {
    return {
      code: 'output_blocked',
      message:
        '安全护栏拦截：模型输出包含疑似密钥/敏感内容，已阻止输出。',
    };
  }
  return { code: 'run_failed', message: '运行失败，请稍后重试。' };
}

async function handleChatStream(params: {
  req: IncomingMessage;
  res: ServerResponse;
  runtime: TriageLoopRuntime;
  config: HttpServerConfig;
  agent?: SupervisorTextAgent;
  sessions: SessionStore;
  approvals: ApprovalRegistry;
}): Promise<void> {
  const { req, res, runtime, config, agent, sessions, approvals } = params;

  let rawBody: unknown;
  try {
    rawBody = await readJsonBody(req, config.maxBodyBytes);
  } catch (error) {
    if (error instanceof BodyTooLargeError) {
      writeJson(res, 413, {
        code: 'payload_too_large',
        message: 'Request body is too large',
      });
      return;
    }
    writeJson(res, 400, {
      code: 'invalid_json',
      message: 'Request body must be valid JSON',
    });
    return;
  }

  const parsed = ChatRequestSchema.safeParse(rawBody);
  if (!parsed.success) {
    writeJson(res, 400, {
      code: 'invalid_request',
      message: formatZodIssues(parsed.error),
    });
    return;
  }

  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.flushHeaders();

  let closed = false;
  const pendingApprovals = new Set<{
    cancel: () => void;
  }>();
  const toolNamesByCallId = new Map<string, string>();

  const write = (event: string, data: unknown): void => {
    if (closed || res.writableEnded) {
      return;
    }
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };

  const heartbeat = setInterval(() => {
    if (!closed && !res.writableEnded) {
      res.write(': ping\n\n');
    }
  }, config.heartbeatMs);
  heartbeat.unref?.();

  const onClose = (): void => {
    if (closed) {
      return;
    }
    closed = true;
    clearInterval(heartbeat);
    for (const pending of pendingApprovals) {
      pending.cancel();
    }
    pendingApprovals.clear();
  };
  res.on('close', onClose);

  try {
    await sessions.run(parsed.data.sessionId, async ({ sessionId, session }) => {
      if (closed) {
        return;
      }
      write('session', { sessionId });
      const turnId = `turn-${randomUUID()}`;
      const result = await runSupervisorTurn(runtime, {
        ...(agent
          ? {
              agent: agent as unknown as Agent<
                unknown,
                AgentOutputType
              >,
            }
          : {}),
        input: parsed.data.message,
        session,
        stream: true,
        maxTurns: 12,
        autoApproveTools: false,
        confirmTool: async (item) => {
          if (closed) {
            throw new Error('Client disconnected');
          }
          const toolName = item.name ?? 'unknown';
          const args = item.arguments ?? '';
          const pendingApproval = approvals.request({
            sessionId,
            toolName,
            arguments: args,
            timeoutMs: config.approvalTimeoutMs,
          });
          pendingApprovals.add(pendingApproval);
          write('approval_required', {
            approvalId: pendingApproval.id,
            sessionId,
            turnId,
            toolName,
            arguments: args,
          });
          const approved = await pendingApproval.decision;
          pendingApprovals.delete(pendingApproval);
          if (closed) {
            throw new Error('Client disconnected');
          }
          write('approval_resolved', {
            approvalId: pendingApproval.id,
            approved,
          });
          return approved;
        },
        onTextDelta: (delta) => {
          if (delta.length > 0) {
            write('token', { delta });
          }
        },
        onEvent: (event) => {
          emitStreamEvent(event, write, toolNamesByCallId);
        },
      });
      if (!closed) {
        write('done', {
          sessionId,
          turnId,
          finalOutput: result.finalOutput ?? null,
          approvals: result.approvals,
        });
      }
    });
  } catch (error) {
    if (!closed) {
      write('error', mapRunError(error));
    }
  } finally {
    res.removeListener('close', onClose);
    clearInterval(heartbeat);
    for (const pending of pendingApprovals) {
      pending.cancel();
    }
    pendingApprovals.clear();
    if (!res.writableEnded) {
      res.end();
    }
  }
}

async function handleApprovalDecision(params: {
  req: IncomingMessage;
  res: ServerResponse;
  approvalId: string;
  config: HttpServerConfig;
  approvals: ApprovalRegistry;
}): Promise<void> {
  const { req, res, approvalId, config, approvals } = params;
  if (!approvalId) {
    writeJson(res, 404, {
      code: 'approval_not_found',
      message: 'Approval not found or expired',
    });
    return;
  }
  let rawBody: unknown;
  try {
    rawBody = await readJsonBody(req, config.maxBodyBytes);
  } catch (error) {
    if (error instanceof BodyTooLargeError) {
      writeJson(res, 413, {
        code: 'payload_too_large',
        message: 'Request body is too large',
      });
      return;
    }
    writeJson(res, 400, {
      code: 'invalid_json',
      message: 'Request body must be valid JSON',
    });
    return;
  }
  const parsed = ApprovalDecisionSchema.safeParse(rawBody);
  if (!parsed.success) {
    writeJson(res, 400, {
      code: 'invalid_request',
      message: formatZodIssues(parsed.error),
    });
    return;
  }
  const outcome = approvals.decide(approvalId, parsed.data.decision);
  if (outcome === 'not_found') {
    writeJson(res, 404, {
      code: 'approval_not_found',
      message: 'Approval not found or expired',
    });
    return;
  }
  writeJson(res, 200, {
    approvalId,
    decision: parsed.data.decision,
  });
}

export function createSupervisorHttpServer(
  options: CreateSupervisorHttpServerOptions,
): SupervisorHttpServer {
  const config: HttpServerConfig = {
    ...DEFAULT_HTTP_CONFIG,
    ...options.config,
  };
  const sessions = new SessionStore({
    ttlMs: config.sessionTtlMs,
    maxSessions: config.maxSessions,
    ...(options.now ? { now: options.now } : {}),
  });
  const approvals = new ApprovalRegistry();

  const handleRequest = async (
    req: IncomingMessage,
    res: ServerResponse,
  ): Promise<void> => {
    const pathname = new URL(
      req.url ?? '/',
      'http://localhost',
    ).pathname;

    if (req.method === 'GET' && pathname === '/api/agents/health') {
      writeJson(res, 200, {
        status: 'ok',
        service: 'triageloop-agents',
      });
      return;
    }

    if (!isAuthorized(req, config.token)) {
      writeJson(res, 401, {
        code: 'unauthorized',
        message: 'Missing or invalid API token',
      });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/agents/chat/stream') {
      await handleChatStream({
        req,
        res,
        runtime: options.runtime,
        config,
        ...(options.agent ? { agent: options.agent } : {}),
        sessions,
        approvals,
      });
      return;
    }

    if (
      req.method === 'POST' &&
      pathname.startsWith('/api/agents/approvals/')
    ) {
      let approvalId = '';
      try {
        approvalId = decodeURIComponent(
          pathname.slice('/api/agents/approvals/'.length),
        );
      } catch {
        approvalId = '';
      }
      await handleApprovalDecision({
        req,
        res,
        approvalId,
        config,
        approvals,
      });
      return;
    }

    writeJson(res, 404, {
      code: 'not_found',
      message: 'Not found',
    });
  };

  const server = createServer((req, res) => {
    void handleRequest(req, res).catch((error: unknown) => {
      if (!res.headersSent) {
        if (error instanceof SessionLimitError) {
          writeJson(res, 503, {
            code: 'session_limit',
            message: 'Too many active sessions',
          });
          return;
        }
        if (error instanceof InvalidSessionIdError) {
          writeJson(res, 400, {
            code: 'invalid_session',
            message: 'Invalid sessionId',
          });
          return;
        }
        writeJson(res, 500, {
          code: 'internal_error',
          message: 'Internal server error',
        });
        return;
      }
      if (!res.writableEnded) {
        res.end();
      }
    });
  });

  const listen = (): Promise<ListeningAddress> =>
    new Promise((resolve, reject) => {
      const onError = (error: Error): void => {
        reject(error);
      };
      server.once('error', onError);
      server.listen(config.port, config.host, () => {
        server.removeListener('error', onError);
        const address = server.address();
        const port =
          typeof address === 'object' && address
            ? address.port
            : config.port;
        resolve({ host: config.host, port });
      });
    });

  const close = (): Promise<void> => {
    approvals.cancelAll();
    if (!server.listening) {
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      server.close(() => resolve());
      server.closeAllConnections?.();
    });
  };

  return { server, config, listen, close };
}
