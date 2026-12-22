import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import { generateText } from 'ai';
import type {
  LlmClient,
  LlmRequest,
  LlmResult,
  LlmTask,
} from '../llm';
import { LlmConfigError, LlmProviderError } from '../llm';

export interface GenerateTextCallOptions {
  model: unknown;
  prompt: string;
  temperature?: number;
  maxRetries?: number;
  maxOutputTokens?: number;
}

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
  taskModels?: Partial<Record<LlmTask, string>>;
  inputCostPerMillion?: number;
  inputCacheHitCostPerMillion?: number;
  inputCacheMissCostPerMillion?: number;
  outputCostPerMillion?: number;
  generateTextImpl?: GenerateTextImpl;
}

const defaultGenerateText: GenerateTextImpl = async (options) => {
  const result = await generateText({
    model: options.model as Parameters<typeof generateText>[0]['model'],
    prompt: options.prompt,
    temperature: options.temperature,
    maxRetries: options.maxRetries,
    maxOutputTokens: options.maxOutputTokens,
  });
  return {
    text: result.text,
    usage: (result as unknown as { usage?: unknown }).usage,
  };
};

export class OpenAiCompatibleLlmClient implements LlmClient {
  readonly model: string;
  private readonly provider: ReturnType<typeof createOpenAICompatible>;
  private readonly taskModels: Partial<Record<LlmTask, string>>;
  private readonly inputCostPerMillion?: number;
  private readonly inputCacheHitCostPerMillion?: number;
  private readonly inputCacheMissCostPerMillion?: number;
  private readonly outputCostPerMillion?: number;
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
      if (
        value !== undefined &&
        (!Number.isFinite(value) || value < 0)
      ) {
        throw new LlmConfigError(
          'LLM cost prices must be non-negative numbers',
        );
      }
    }

    this.model = model;
    this.taskModels = config.taskModels
      ? { ...config.taskModels }
      : {};
    this.inputCostPerMillion = config.inputCostPerMillion;
    this.inputCacheHitCostPerMillion = config.inputCacheHitCostPerMillion;
    this.inputCacheMissCostPerMillion = config.inputCacheMissCostPerMillion;
    this.outputCostPerMillion = config.outputCostPerMillion;
    this.generateTextImpl = config.generateTextImpl ?? defaultGenerateText;
    this.provider = createOpenAICompatible({
      name: config.name ?? 'triage-loop',
      baseURL: baseUrl,
      ...(config.apiKey && config.apiKey.trim().length > 0
        ? { apiKey: config.apiKey.trim() }
        : {}),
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

    let response: GenerateTextResultLike;
    try {
      response = await this.generateTextImpl({
        model: this.provider.chatModel(modelId),
        prompt,
        temperature: 0,
        maxRetries: 0,
      });
    } catch (error) {
      throw new LlmProviderError(
        `LLM request failed for task "${request.task}" using model "${modelId}"`,
        error,
      );
    }

    const text = typeof response.text === 'string' ? response.text : '';
    const usage = isRecord(response.usage) ? response.usage : {};
    const inputTokens = readTokenCount(
      usage.inputTokens ?? usage.promptTokens,
    );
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
      latencyMs: Math.max(
        0,
        Math.round(performance.now() - startedAt),
      ),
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
  overrides: Pick<OpenAiCompatibleLlmConfig, 'generateTextImpl'> = {},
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

  return new OpenAiCompatibleLlmClient({
    baseUrl,
    apiKey: env.LLM_API_KEY?.trim() || undefined,
    model,
    taskModels,
    inputCostPerMillion: inputCost,
    inputCacheHitCostPerMillion: cacheHitCost,
    inputCacheMissCostPerMillion: cacheMissCost,
    outputCostPerMillion: outputCost,
    generateTextImpl: overrides.generateTextImpl,
  });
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
    throw new LlmConfigError(
      `${envName} must be a non-negative number`,
    );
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
  return typeof value === 'number' &&
    Number.isFinite(value) &&
    value >= 0
    ? Math.trunc(value)
    : null;
}

function readTokenCount(value: unknown): number | null {
  return readNumber(value);
}

function readCachedInputTokens(
  usage: Record<string, unknown>,
): number | null {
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
