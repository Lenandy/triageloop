import { randomUUID } from 'node:crypto';
import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import { generateText } from 'ai';
import type { LlmClient, LlmRequest, LlmResult, LlmTask } from '../llm';
import { LlmConfigError, LlmProviderError } from '../llm';

export interface GenerateTextCallOptions {
  model: unknown;
  prompt: string;
  headers?: Record<string, string>;
  temperature?: number;
  maxRetries?: number;
  maxOutputTokens?: number;
  timeoutMs?: number;
}

export type SleepImpl = (ms: number) => Promise<void>;

const DEFAULT_MAX_RETRIES = 2;
const DEFAULT_RETRY_BASE_DELAY_MS = 500;
const DEFAULT_RETRY_MAX_DELAY_MS = 8000;
const DEFAULT_TIMEOUT_MS = 60000;
const MAX_RETRIES_LIMIT = 10;
const MAX_DELAY_LIMIT_MS = 600000;
const MAX_TIMEOUT_LIMIT_MS = 3600000;
const DEFAULT_LLM_USER_AGENT = 'triageloop/1.0';

const RETRYABLE_HTTP_STATUSES = new Set([408, 425, 429]);
const RETRYABLE_ERROR_CODES = new Set([
  'ECONNRESET',
  'ECONNREFUSED',
  'ETIMEDOUT',
  'EPIPE',
  'EAI_AGAIN',
  'ENOTFOUND',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'ABORT_ERR',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_HEADERS_TIMEOUT',
  'UND_ERR_BODY_TIMEOUT',
  'UND_ERR_SOCKET',
  'UND_ERR_CLOSED',
]);
const RETRYABLE_ERROR_NAMES = new Set([
  'TimeoutError',
  'AbortError',
  'RequestTimeoutError',
  'APIConnectionError',
  'APIConnectionTimeoutError',
  'FetchError',
]);
const RETRYABLE_MESSAGE_PATTERN =
  /fetch failed|network (error|timeout)|socket hang up|\btimeout\b|\btimed out\b|rate limit|too many requests|service unavailable|bad gateway|gateway timeout|connection (reset|refused|closed|terminated)|ECONNRESET/i;

const defaultSleep: SleepImpl = (ms) =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

export interface GenerateTextResultLike {
  text: string;
  usage?: unknown;
}

export type GenerateTextImpl = (
  options: GenerateTextCallOptions,
) => Promise<GenerateTextResultLike>;

export interface OpenAiCompatibleLlmConfig {
  baseUrl: string;
  apiKey?: string;
  model: string;
  name?: string;
  headers?: Record<string, string>;
  taskModels?: Partial<Record<LlmTask, string>>;
  inputCostPerMillion?: number;
  inputCacheHitCostPerMillion?: number;
  inputCacheMissCostPerMillion?: number;
  outputCostPerMillion?: number;
  maxRetries?: number;
  retryBaseDelayMs?: number;
  retryMaxDelayMs?: number;
  timeoutMs?: number;
  sleepImpl?: SleepImpl;
  randomImpl?: () => number;
  generateTextImpl?: GenerateTextImpl;
}

const defaultGenerateText: GenerateTextImpl = async (options) => {
  const abortSignal =
    options.timeoutMs && options.timeoutMs > 0
      ? AbortSignal.timeout(options.timeoutMs)
      : undefined;
  const result = await generateText({
    model: options.model as Parameters<typeof generateText>[0]['model'],
    prompt: options.prompt,
    ...(options.headers ? { headers: options.headers } : {}),
    temperature: options.temperature,
    maxRetries: options.maxRetries,
    maxOutputTokens: options.maxOutputTokens,
    ...(abortSignal ? { abortSignal } : {}),
  });
  return {
    text: result.text,
    usage: (result as unknown as { usage?: unknown }).usage,
  };
};

export class OpenAiCompatibleLlmClient implements LlmClient {
  readonly model: string;
  private readonly provider: ReturnType<typeof createOpenAICompatible>;
  private readonly requestHeaders: Record<string, string>;
  private readonly taskModels: Partial<Record<LlmTask, string>>;
  private readonly inputCostPerMillion?: number;
  private readonly inputCacheHitCostPerMillion?: number;
  private readonly inputCacheMissCostPerMillion?: number;
  private readonly outputCostPerMillion?: number;
  private readonly maxRetries: number;
  private readonly retryBaseDelayMs: number;
  private readonly retryMaxDelayMs: number;
  private readonly timeoutMs: number;
  private readonly sleepImpl: SleepImpl;
  private readonly randomImpl: () => number;
  private readonly generateTextImpl: GenerateTextImpl;

  constructor(config: OpenAiCompatibleLlmConfig) {
    const baseUrl = config.baseUrl.trim();
    const model = config.model.trim();
    if (!baseUrl) {
      throw new LlmConfigError('LLM_BASE_URL is required');
    }
    if (!model) {
      throw new LlmConfigError('LLM_MODEL is required');
    }
    try {
      new URL(baseUrl);
    } catch {
      throw new LlmConfigError('LLM_BASE_URL must be a valid URL');
    }
    const hasCachePricing =
      config.inputCacheHitCostPerMillion !== undefined ||
      config.inputCacheMissCostPerMillion !== undefined;
    if (
      hasCachePricing &&
      (config.inputCacheHitCostPerMillion === undefined ||
        config.inputCacheMissCostPerMillion === undefined)
    ) {
      throw new LlmConfigError(
        'Set both LLM_INPUT_CACHE_HIT_COST_PER_1M and LLM_INPUT_CACHE_MISS_COST_PER_1M',
      );
    }
    if (hasCachePricing) {
      if (config.outputCostPerMillion === undefined) {
        throw new LlmConfigError(
          'Set LLM_OUTPUT_COST_PER_1M when cache input prices are configured',
        );
      }
    } else if (
      (config.inputCostPerMillion === undefined) !==
      (config.outputCostPerMillion === undefined)
    ) {
      throw new LlmConfigError(
        'Set both LLM_INPUT_COST_PER_1M and LLM_OUTPUT_COST_PER_1M, or neither',
      );
    }
    for (const value of [
      config.inputCostPerMillion,
      config.inputCacheHitCostPerMillion,
      config.inputCacheMissCostPerMillion,
      config.outputCostPerMillion,
    ]) {
      if (value !== undefined && (!Number.isFinite(value) || value < 0)) {
        throw new LlmConfigError(
          'LLM cost prices must be non-negative numbers',
        );
      }
    }

    this.model = model;
    this.taskModels = config.taskModels ? { ...config.taskModels } : {};
    this.inputCostPerMillion = config.inputCostPerMillion;
    this.inputCacheHitCostPerMillion = config.inputCacheHitCostPerMillion;
    this.inputCacheMissCostPerMillion = config.inputCacheMissCostPerMillion;
    this.outputCostPerMillion = config.outputCostPerMillion;
    this.maxRetries = validateIntegerOption(
      config.maxRetries,
      'LLM_MAX_RETRIES',
      0,
      MAX_RETRIES_LIMIT,
      DEFAULT_MAX_RETRIES,
    );
    this.retryBaseDelayMs = validateIntegerOption(
      config.retryBaseDelayMs,
      'LLM_RETRY_BASE_DELAY_MS',
      0,
      MAX_DELAY_LIMIT_MS,
      DEFAULT_RETRY_BASE_DELAY_MS,
    );
    this.retryMaxDelayMs = validateIntegerOption(
      config.retryMaxDelayMs,
      'LLM_RETRY_MAX_DELAY_MS',
      0,
      MAX_DELAY_LIMIT_MS,
      DEFAULT_RETRY_MAX_DELAY_MS,
    );
    this.timeoutMs = validateIntegerOption(
      config.timeoutMs,
      'LLM_TIMEOUT_MS',
      1,
      MAX_TIMEOUT_LIMIT_MS,
      DEFAULT_TIMEOUT_MS,
    );
    this.sleepImpl = config.sleepImpl ?? defaultSleep;
    this.randomImpl = config.randomImpl ?? Math.random;
    this.generateTextImpl = config.generateTextImpl ?? defaultGenerateText;
    const headers = normalizeProviderHeaders(config.headers);
    this.requestHeaders = headers;
    this.provider = createOpenAICompatible({
      name: config.name ?? 'triage-loop',
      baseURL: baseUrl,
      ...(config.apiKey && config.apiKey.trim().length > 0
        ? { apiKey: config.apiKey.trim() }
        : {}),
      ...(Object.keys(headers).length > 0 ? { headers } : {}),
    });
  }

  modelForTask(task: LlmTask): string {
    const override = this.taskModels[task]?.trim();
    return override && override.length > 0 ? override : this.model;
  }

  async generate(request: LlmRequest): Promise<LlmResult> {
    const startedAt = performance.now();
    const modelId = this.modelForTask(request.task);
    const prompt = buildLlmPrompt(request);

    let response: GenerateTextResultLike | undefined;
    const totalAttempts = this.maxRetries + 1;
    for (let attempt = 1; attempt <= totalAttempts; attempt += 1) {
      try {
        response = await this.generateTextImpl({
          model: this.provider.chatModel(modelId),
          prompt,
          ...(Object.keys(this.requestHeaders).length > 0
            ? { headers: this.requestHeaders }
            : {}),
          temperature: 0,
          maxRetries: 0,
          timeoutMs: this.timeoutMs,
        });
        break;
      } catch (error) {
        const retryable = isRetryableError(error);
        if (!retryable || attempt >= totalAttempts) {
          throw new LlmProviderError(
            `LLM request failed for task "${request.task}" using model "${modelId}" after ${attempt} attempt${attempt === 1 ? '' : 's'}`,
            error,
          );
        }
        const delayMs = computeRetryDelayMs({
          attempt,
          baseDelayMs: this.retryBaseDelayMs,
          maxDelayMs: this.retryMaxDelayMs,
          random: clampRandom(this.randomImpl()),
          retryAfterMs: extractRetryAfterMs(error),
        });
        await this.sleepImpl(delayMs);
      }
    }
    if (!response) {
      throw new LlmProviderError(
        `LLM request failed for task "${request.task}" using model "${modelId}" after ${totalAttempts} attempts`,
      );
    }

    const text = typeof response.text === 'string' ? response.text : '';
    const usage = isRecord(response.usage) ? response.usage : {};
    const inputTokens = readTokenCount(usage.inputTokens ?? usage.promptTokens);
    const outputTokens = readTokenCount(
      usage.outputTokens ?? usage.completionTokens,
    );
    const cachedInputTokens = readCachedInputTokens(usage);

    return {
      output: parseModelJsonOutput(text),
      model: modelId,
      promptVersion: request.promptVersion,
      schemaVersion: request.schemaVersion,
      usage: {
        source: 'provider',
        inputTokens,
        outputTokens,
        costUsd: this.calculateCost(
          inputTokens,
          outputTokens,
          cachedInputTokens,
        ),
      },
      latencyMs: Math.max(0, Math.round(performance.now() - startedAt)),
    };
  }

  private calculateCost(
    inputTokens: number | null,
    outputTokens: number | null,
    cachedInputTokens: number | null,
  ): number | null {
    if (
      this.outputCostPerMillion === undefined ||
      inputTokens === null ||
      outputTokens === null
    ) {
      return null;
    }
    let inputCost: number;
    if (
      this.inputCacheHitCostPerMillion !== undefined &&
      this.inputCacheMissCostPerMillion !== undefined
    ) {
      const hitTokens = Math.min(
        inputTokens,
        Math.max(0, cachedInputTokens ?? 0),
      );
      const missTokens = inputTokens - hitTokens;
      inputCost =
        (hitTokens / 1_000_000) * this.inputCacheHitCostPerMillion +
        (missTokens / 1_000_000) * this.inputCacheMissCostPerMillion;
    } else if (this.inputCostPerMillion !== undefined) {
      inputCost = (inputTokens / 1_000_000) * this.inputCostPerMillion;
    } else {
      return null;
    }
    const cost =
      inputCost + (outputTokens / 1_000_000) * this.outputCostPerMillion;
    return Number(cost.toFixed(8));
  }
}

export function createOpenAiCompatibleLlmClientFromEnv(
  env: NodeJS.ProcessEnv = process.env,
  overrides: Pick<
    OpenAiCompatibleLlmConfig,
    'generateTextImpl' | 'sleepImpl' | 'randomImpl'
  > = {},
): OpenAiCompatibleLlmClient {
  const provider = env.LLM_PROVIDER?.trim();
  if (provider && provider !== 'openai-compatible') {
    throw new LlmConfigError(
      'Unsupported LLM_PROVIDER; expected "openai-compatible"',
    );
  }
  const baseUrl = env.LLM_BASE_URL?.trim();
  if (!baseUrl) {
    throw new LlmConfigError(
      'LLM_BASE_URL is required for the OpenAI-compatible provider',
    );
  }
  const model = env.LLM_MODEL?.trim();
  if (!model) {
    throw new LlmConfigError(
      'LLM_MODEL is required for the OpenAI-compatible provider',
    );
  }

  const taskModels: Partial<Record<LlmTask, string>> = {};
  const triageModel = env.LLM_TRIAGE_MODEL?.trim();
  if (triageModel) {
    taskModels.triage = triageModel;
  }
  const investigateModel = env.LLM_INVESTIGATE_MODEL?.trim();
  if (investigateModel) {
    taskModels.investigate = investigateModel;
  }
  const diagnoseModel = env.LLM_DIAGNOSE_MODEL?.trim();
  if (diagnoseModel) {
    taskModels.diagnose = diagnoseModel;
  }

  const inputCost = parseOptionalPrice(
    env.LLM_INPUT_COST_PER_1M,
    'LLM_INPUT_COST_PER_1M',
  );
  const cacheHitCost = parseOptionalPrice(
    env.LLM_INPUT_CACHE_HIT_COST_PER_1M,
    'LLM_INPUT_CACHE_HIT_COST_PER_1M',
  );
  const cacheMissCost = parseOptionalPrice(
    env.LLM_INPUT_CACHE_MISS_COST_PER_1M,
    'LLM_INPUT_CACHE_MISS_COST_PER_1M',
  );
  const outputCost = parseOptionalPrice(
    env.LLM_OUTPUT_COST_PER_1M,
    'LLM_OUTPUT_COST_PER_1M',
  );
  if ((cacheHitCost === undefined) !== (cacheMissCost === undefined)) {
    throw new LlmConfigError(
      'Set both LLM_INPUT_CACHE_HIT_COST_PER_1M and LLM_INPUT_CACHE_MISS_COST_PER_1M',
    );
  }
  const hasCachePricing =
    cacheHitCost !== undefined && cacheMissCost !== undefined;
  if (hasCachePricing && outputCost === undefined) {
    throw new LlmConfigError(
      'Set LLM_OUTPUT_COST_PER_1M when cache input prices are configured',
    );
  }
  if (
    !hasCachePricing &&
    (inputCost === undefined) !== (outputCost === undefined)
  ) {
    throw new LlmConfigError(
      'Set both LLM_INPUT_COST_PER_1M and LLM_OUTPUT_COST_PER_1M, or neither',
    );
  }

  const maxRetries = parseIntegerEnv(
    env.LLM_MAX_RETRIES,
    'LLM_MAX_RETRIES',
    0,
    MAX_RETRIES_LIMIT,
    DEFAULT_MAX_RETRIES,
  );
  const retryBaseDelayMs = parseIntegerEnv(
    env.LLM_RETRY_BASE_DELAY_MS,
    'LLM_RETRY_BASE_DELAY_MS',
    0,
    MAX_DELAY_LIMIT_MS,
    DEFAULT_RETRY_BASE_DELAY_MS,
  );
  const retryMaxDelayMs = parseIntegerEnv(
    env.LLM_RETRY_MAX_DELAY_MS,
    'LLM_RETRY_MAX_DELAY_MS',
    0,
    MAX_DELAY_LIMIT_MS,
    DEFAULT_RETRY_MAX_DELAY_MS,
  );
  const timeoutMs = parseIntegerEnv(
    env.LLM_TIMEOUT_MS,
    'LLM_TIMEOUT_MS',
    1,
    MAX_TIMEOUT_LIMIT_MS,
    DEFAULT_TIMEOUT_MS,
  );

  const headers = buildProviderHeaders(env);

  return new OpenAiCompatibleLlmClient({
    baseUrl,
    apiKey: env.LLM_API_KEY?.trim() || undefined,
    model,
    headers,
    taskModels,
    inputCostPerMillion: inputCost,
    inputCacheHitCostPerMillion: cacheHitCost,
    inputCacheMissCostPerMillion: cacheMissCost,
    outputCostPerMillion: outputCost,
    maxRetries,
    retryBaseDelayMs,
    retryMaxDelayMs,
    timeoutMs,
    sleepImpl: overrides.sleepImpl,
    randomImpl: overrides.randomImpl,
    generateTextImpl: overrides.generateTextImpl,
  });
}

function buildProviderHeaders(
  env: NodeJS.ProcessEnv,
): Record<string, string> {
  const userAgent = readHeaderEnv(
    env,
    'LLM_USER_AGENT',
    DEFAULT_LLM_USER_AGENT,
  );
  const sessionId = readHeaderEnv(
    env,
    'LLM_SESSION_ID',
    `ses_triageloop_${randomUUID()}`,
  );
  return {
    'User-Agent': userAgent,
    'x-opencode-session': sessionId,
  };
}

function readHeaderEnv(
  env: NodeJS.ProcessEnv,
  name: string,
  fallback: string,
): string {
  const value = env[name]?.trim();
  if (!value) {
    return fallback;
  }
  if (/[\r\n]/.test(value)) {
    throw new LlmConfigError(`${name} must not contain line breaks`);
  }
  return value;
}

function normalizeProviderHeaders(
  headers: Record<string, string> | undefined,
): Record<string, string> {
  const normalized: Record<string, string> = {};
  if (!headers) {
    return normalized;
  }
  for (const [name, value] of Object.entries(headers)) {
    const headerName = name.trim();
    const headerValue = value.trim();
    if (!headerName || !headerValue) {
      continue;
    }
    if (/[\r\n]/.test(headerName) || /[\r\n]/.test(headerValue)) {
      throw new LlmConfigError(
        'LLM header names/values must not contain line breaks',
      );
    }
    normalized[headerName] = headerValue;
  }
  return normalized;
}

function validateIntegerOption(
  value: number | undefined,
  name: string,
  min: number,
  max: number,
  fallback: number,
): number {
  if (value === undefined) {
    return fallback;
  }
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new LlmConfigError(
      `${name} must be an integer between ${min} and ${max}`,
    );
  }
  return value;
}

function parseIntegerEnv(
  raw: string | undefined,
  name: string,
  min: number,
  max: number,
  fallback: number,
): number {
  const value = raw?.trim();
  if (!value) {
    return fallback;
  }
  if (!/^[-+]?\d+$/.test(value)) {
    throw new LlmConfigError(
      `${name} must be an integer between ${min} and ${max}`,
    );
  }
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
    throw new LlmConfigError(
      `${name} must be an integer between ${min} and ${max}`,
    );
  }
  return parsed;
}

function clampRandom(value: number): number {
  if (!Number.isFinite(value)) {
    return 0.5;
  }
  return Math.min(1, Math.max(0, value));
}

function computeRetryDelayMs(input: {
  attempt: number;
  baseDelayMs: number;
  maxDelayMs: number;
  random: number;
  retryAfterMs?: number;
}): number {
  if (input.retryAfterMs !== undefined) {
    return Math.max(0, Math.min(input.maxDelayMs, input.retryAfterMs));
  }
  const exponential = input.baseDelayMs * 2 ** (input.attempt - 1);
  const jittered = exponential * (0.5 + input.random * 0.5);
  return Math.max(0, Math.min(input.maxDelayMs, Math.round(jittered)));
}

function collectErrorRecords(error: unknown): Record<string, unknown>[] {
  const records: Record<string, unknown>[] = [];
  const visited = new Set<unknown>();
  let current: unknown = error;
  for (let depth = 0; depth < 6 && current !== undefined; depth += 1) {
    if (
      typeof current !== 'object' ||
      current === null ||
      visited.has(current)
    ) {
      break;
    }
    visited.add(current);
    const record = current as Record<string, unknown>;
    records.push(record);
    const next =
      record.cause ?? record.lastError ?? record.originalError ?? record.error;
    if (next === undefined) {
      break;
    }
    current = next;
  }
  return records;
}

function readHttpStatus(record: Record<string, unknown>): number | undefined {
  const candidates: unknown[] = [record.statusCode, record.status];
  const response = record.response;
  if (typeof response === 'object' && response !== null) {
    const responseRecord = response as Record<string, unknown>;
    candidates.push(responseRecord.statusCode, responseRecord.status);
  }
  for (const candidate of candidates) {
    if (
      typeof candidate === 'number' &&
      Number.isInteger(candidate) &&
      candidate >= 100 &&
      candidate <= 599
    ) {
      return candidate;
    }
  }
  return undefined;
}

function isRetryableError(error: unknown): boolean {
  const records = collectErrorRecords(error);
  for (const record of records) {
    const status = readHttpStatus(record);
    if (status !== undefined) {
      return (
        RETRYABLE_HTTP_STATUSES.has(status) || (status >= 500 && status <= 599)
      );
    }
  }
  for (const record of records) {
    if (typeof record.isRetryable === 'boolean') {
      return record.isRetryable;
    }
  }
  for (const record of records) {
    const candidateCodes = [record.code, record.errno];
    for (const candidate of candidateCodes) {
      if (
        typeof candidate === 'string' &&
        (RETRYABLE_ERROR_CODES.has(candidate) ||
          candidate.startsWith('UND_ERR_'))
      ) {
        return true;
      }
    }
  }
  for (const record of records) {
    if (
      typeof record.name === 'string' &&
      RETRYABLE_ERROR_NAMES.has(record.name)
    ) {
      return true;
    }
    if (
      typeof record.message === 'string' &&
      RETRYABLE_MESSAGE_PATTERN.test(record.message)
    ) {
      return true;
    }
  }
  return false;
}

function findHeaderValue(
  error: unknown,
  headerName: string,
): string | undefined {
  for (const record of collectErrorRecords(error)) {
    const headersCandidates: unknown[] = [
      record.responseHeaders,
      record.headers,
    ];
    const response = record.response;
    if (typeof response === 'object' && response !== null) {
      headersCandidates.push((response as Record<string, unknown>).headers);
    }
    for (const headers of headersCandidates) {
      if (!headers) {
        continue;
      }
      if (typeof Headers !== 'undefined' && headers instanceof Headers) {
        const value = headers.get(headerName);
        if (value !== null && value !== undefined) {
          return value;
        }
        continue;
      }
      if (typeof headers !== 'object') {
        continue;
      }
      for (const [key, value] of Object.entries(
        headers as Record<string, unknown>,
      )) {
        if (key.toLowerCase() === headerName && typeof value === 'string') {
          return value;
        }
      }
    }
  }
  return undefined;
}

function extractRetryAfterMs(error: unknown): number | undefined {
  const raw = findHeaderValue(error, 'retry-after');
  if (!raw) {
    return undefined;
  }
  const trimmed = raw.trim();
  if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
    const seconds = Number(trimmed);
    return Number.isFinite(seconds)
      ? Math.max(0, Math.round(seconds * 1000))
      : undefined;
  }
  const dateMs = Date.parse(trimmed);
  if (Number.isFinite(dateMs)) {
    return Math.max(0, dateMs - Date.now());
  }
  return undefined;
}

function parseOptionalPrice(
  raw: string | undefined,
  envName: string,
): number | undefined {
  const value = raw?.trim();
  if (!value) {
    return undefined;
  }
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0) {
    throw new LlmConfigError(`${envName} must be a non-negative number`);
  }
  return parsed;
}

export function buildLlmPrompt(request: LlmRequest): string {
  const context = request.context;
  if (
    isRecord(context) &&
    isRecord(context.prompt) &&
    typeof context.prompt.text === 'string'
  ) {
    const parts = [context.prompt.text];
    if (isRecord(context.repair)) {
      const attempt = readNumber(context.repair.attempt) ?? '?';
      const maxAttempts = readNumber(context.repair.maxAttempts) ?? '?';
      const previousErrors = Array.isArray(context.repair.previousErrors)
        ? context.repair.previousErrors.map((item) => String(item))
        : [];
      parts.push(
        '',
        `Repair attempt ${attempt} of ${maxAttempts}:`,
        'The previous output failed schema validation with these errors:',
        ...previousErrors.map((error) => `- ${error}`),
      );
      if (typeof context.repair.instruction === 'string') {
        parts.push(context.repair.instruction);
      }
      parts.push(
        'Return a corrected JSON value that strictly matches the Output schema and fixes every listed error.',
      );
    }
    parts.push(
      '',
      'Response format: return ONLY a single JSON value that matches the Output schema above. Do not use markdown fences and do not add explanations.',
    );
    return parts.join('\n');
  }

  return `${JSON.stringify(context)}\n\nTask: ${request.task}\nReturn ONLY a single JSON value matching the required schema.`;
}

export function parseModelJsonOutput(text: string): unknown {
  const trimmed = text.trim();
  if (!trimmed) {
    return text;
  }
  const direct = tryParseJson(trimmed);
  if (direct.ok) {
    return direct.value;
  }

  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
  if (fenced) {
    const parsedFence = tryParseJson(fenced[1].trim());
    if (parsedFence.ok) {
      return parsedFence.value;
    }
  }

  const objectStart = trimmed.indexOf('{');
  const arrayStart = trimmed.indexOf('[');
  const starts = [objectStart, arrayStart].filter((index) => index >= 0);
  if (starts.length > 0) {
    const start = Math.min(...starts);
    const closing = trimmed[start] === '{' ? '}' : ']';
    const end = trimmed.lastIndexOf(closing);
    if (end > start) {
      const candidate = tryParseJson(trimmed.slice(start, end + 1));
      if (candidate.ok) {
        return candidate.value;
      }
    }
  }

  // Return the raw text so the core validation/repair pipeline reports
  // a schema error and can feed it back to the next attempt.
  return text;
}

function tryParseJson(
  text: string,
): { ok: true; value: unknown } | { ok: false } {
  try {
    return { ok: true, value: JSON.parse(text) as unknown };
  } catch {
    return { ok: false };
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? Math.trunc(value)
    : null;
}

function readTokenCount(value: unknown): number | null {
  return readNumber(value);
}

function readCachedInputTokens(usage: Record<string, unknown>): number | null {
  const details = isRecord(usage.inputTokenDetails)
    ? usage.inputTokenDetails
    : undefined;
  const raw = isRecord(usage.raw) ? usage.raw : undefined;
  const rawPromptDetails =
    raw && isRecord(raw.prompt_tokens_details)
      ? raw.prompt_tokens_details
      : undefined;
  const candidates = [
    details?.cacheReadTokens,
    usage.cachedInputTokens,
    usage.prompt_cache_hit_tokens,
    raw?.prompt_cache_hit_tokens,
    rawPromptDetails?.cached_tokens,
  ];
  for (const candidate of candidates) {
    const parsed = readTokenCount(candidate);
    if (parsed !== null) {
      return parsed;
    }
  }
  return null;
}
