export type FetchLike = (
  input: string | URL | Request,
  init?: RequestInit,
) => Promise<Response>;

export interface CreateTicketInput {
  message: string;
  userId?: string;
  deviceId?: string;
  channel?: 'portal' | 'email' | 'chat' | 'phone';
}

export class TriageLoopApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'TriageLoopApiError';
  }
}

export class TriageLoopApiClient {
  private readonly baseUrl: string;
  private readonly fetchImpl: FetchLike;
  private readonly apiToken?: string;

  constructor(options: {
    baseUrl: string;
    fetchImpl?: FetchLike;
    apiToken?: string;
  }) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, '');
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.apiToken = options.apiToken;
  }

  createTicket(input: CreateTicketInput): Promise<Record<string, unknown>> {
    return this.requestJson('/tickets', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  }

  startTicketRun(ticketId: string): Promise<Record<string, unknown>> {
    return this.requestJson(
      `/tickets/${encodeURIComponent(ticketId)}/run`,
      { method: 'POST' },
    );
  }

  private async requestJson(
    path: string,
    init: RequestInit,
  ): Promise<Record<string, unknown>> {
    let response: Response;
    try {
      response = await this.fetchImpl(`${this.baseUrl}${path}`, {
        ...init,
        headers: {
          Accept: 'application/json',
          ...(init.body ? { 'Content-Type': 'application/json' } : {}),
          ...(this.apiToken
            ? { Authorization: `Bearer ${this.apiToken}` }
            : {}),
        },
      });
    } catch {
      throw new TriageLoopApiError(
        0,
        `无法连接 TriageLoop API (${this.baseUrl})，请先启动 pnpm --dir server start`,
      );
    }
    if (!response.ok) {
      const message = await readErrorMessage(response);
      throw new TriageLoopApiError(response.status, message);
    }
    const text = await response.text();
    if (!text) {
      return {};
    }
    try {
      const parsed: unknown = JSON.parse(text);
      return typeof parsed === 'object' && parsed !== null
        ? (parsed as Record<string, unknown>)
        : { value: parsed };
    } catch {
      throw new TriageLoopApiError(
        response.status,
        'TriageLoop API 返回了无法解析的 JSON',
      );
    }
  }
}

async function readErrorMessage(response: Response): Promise<string> {
  try {
    const text = await response.text();
    if (!text) {
      return `请求失败（HTTP ${response.status}）`;
    }
    try {
      const parsed: unknown = JSON.parse(text);
      if (typeof parsed === 'object' && parsed !== null) {
        const message = (parsed as { message?: unknown }).message;
        if (typeof message === 'string' && message.trim()) {
          return message;
        }
        if (Array.isArray(message)) {
          return message.map(String).join('; ');
        }
      }
    } catch {
      return text.slice(0, 300);
    }
    return text.slice(0, 300);
  } catch {
    return `请求失败（HTTP ${response.status}）`;
  }
}
