import { PROMPT_VERSION, SCHEMA_VERSION } from '../contracts';
import {
  LlmConfigError,
  LlmProviderError,
  type LlmRequest,
} from '../llm';
import {
  OpenAiCompatibleLlmClient,
  buildLlmPrompt,
  createOpenAiCompatibleLlmClientFromEnv,
  parseModelJsonOutput,
  type GenerateTextCallOptions,
  type GenerateTextImpl,
} from './openai-compatible-llm-client';

const API_KEY = 'super-secret-key-do-not-leak';

function request(
  task: LlmRequest['task'] = 'triage',
  context: unknown = { prompt: { text: 'BASE PROMPT' } },
): LlmRequest {
  return {
    task,
    promptVersion: PROMPT_VERSION,
    schemaVersion: SCHEMA_VERSION,
    context,
  };
}

describe('OpenAI-compatible LLM client', () => {
  it('validates required environment configuration without leaking keys', () => {
    expect(() =>
      createOpenAiCompatibleLlmClientFromEnv({
        LLM_API_KEY: API_KEY,
        LLM_MODEL: 'model-a',
      }),
    ).toThrow('LLM_BASE_URL is required');
    try {
      createOpenAiCompatibleLlmClientFromEnv({
        LLM_BASE_URL: 'https://example.invalid/v1',
        LLM_API_KEY: API_KEY,
      });
      throw new Error('expected config error');
    } catch (error) {
      expect(error).toBeInstanceOf(LlmConfigError);
      const message = (error as Error).message;
      expect(message).toContain('LLM_MODEL');
      expect(message).not.toContain(API_KEY);
    }

    expect(() =>
      createOpenAiCompatibleLlmClientFromEnv({
        LLM_BASE_URL: 'https://example.invalid/v1',
        LLM_MODEL: 'model-a',
        LLM_PROVIDER: 'other-provider',
      }),
    ).toThrow('Unsupported LLM_PROVIDER');

    expect(() =>
      createOpenAiCompatibleLlmClientFromEnv({
        LLM_BASE_URL: 'not-a-url',
        LLM_MODEL: 'model-a',
      }),
    ).toThrow('LLM_BASE_URL must be a valid URL');

    expect(() =>
      createOpenAiCompatibleLlmClientFromEnv({
        LLM_BASE_URL: 'https://example.invalid/v1',
        LLM_MODEL: 'model-a',
        LLM_INPUT_COST_PER_1M: '1',
      }),
    ).toThrow('Set both LLM_INPUT_COST_PER_1M and LLM_OUTPUT_COST_PER_1M');

    expect(() =>
      createOpenAiCompatibleLlmClientFromEnv({
        LLM_BASE_URL: 'https://example.invalid/v1',
        LLM_MODEL: 'model-a',
        LLM_INPUT_COST_PER_1M: 'abc',
        LLM_OUTPUT_COST_PER_1M: '1',
      }),
    ).toThrow('LLM_INPUT_COST_PER_1M must be a non-negative number');

    expect(() =>
      createOpenAiCompatibleLlmClientFromEnv({
        LLM_BASE_URL: 'https://example.invalid/v1',
        LLM_MODEL: 'model-a',
        LLM_INPUT_CACHE_HIT_COST_PER_1M: '0.028',
        LLM_OUTPUT_COST_PER_1M: '0.42',
      }),
    ).toThrow('Set both LLM_INPUT_CACHE_HIT_COST_PER_1M and LLM_INPUT_CACHE_MISS_COST_PER_1M');

    expect(() =>
      createOpenAiCompatibleLlmClientFromEnv({
        LLM_BASE_URL: 'https://example.invalid/v1',
        LLM_MODEL: 'model-a',
        LLM_INPUT_CACHE_HIT_COST_PER_1M: '0.028',
        LLM_INPUT_CACHE_MISS_COST_PER_1M: '0.28',
      }),
    ).toThrow('Set LLM_OUTPUT_COST_PER_1M when cache input prices are configured');
  });

  it('calculates cached and uncached input costs separately', async () => {
    const client = createOpenAiCompatibleLlmClientFromEnv(
      {
        LLM_BASE_URL: 'https://example.invalid/v1',
        LLM_MODEL: 'deepseek-chat',
        LLM_INPUT_CACHE_HIT_COST_PER_1M: '0.028',
        LLM_INPUT_CACHE_MISS_COST_PER_1M: '0.28',
        LLM_OUTPUT_COST_PER_1M: '0.42',
      },
      {
        generateTextImpl: async () => ({
          text: '{"ok":true}',
          usage: {
            inputTokens: 1_000_000,
            outputTokens: 500_000,
            inputTokenDetails: {
              cacheReadTokens: 400_000,
              noCacheTokens: 600_000,
            },
          },
        }),
      },
    );

    const result = await client.generate(request());
    expect(result.usage).toEqual({
      source: 'provider',
      inputTokens: 1_000_000,
      outputTokens: 500_000,
      costUsd: 0.3892,
    });
  });

  it('treats unknown cached tokens as cache-miss input', async () => {
    const client = createOpenAiCompatibleLlmClientFromEnv(
      {
        LLM_BASE_URL: 'https://example.invalid/v1',
        LLM_MODEL: 'deepseek-chat',
        LLM_INPUT_CACHE_HIT_COST_PER_1M: '0.028',
        LLM_INPUT_CACHE_MISS_COST_PER_1M: '0.28',
        LLM_OUTPUT_COST_PER_1M: '0.42',
      },
      {
        generateTextImpl: async () => ({
          text: '{"ok":true}',
          usage: { inputTokens: 1_000_000, outputTokens: 0 },
        }),
      },
    );

    const result = await client.generate(request());
    expect(result.usage.costUsd).toBe(0.28);
  });

  it('maps provider response, model tiering, usage and cost', async () => {
    let captured: GenerateTextCallOptions | undefined;
    const generateTextImpl: GenerateTextImpl = async (options) => {
      captured = options;
      return {
        text: '```json\n{"schemaVersion":1,"category":"account_lock"}\n```',
        usage: { inputTokens: 1_000_000, outputTokens: 500_000 },
      };
    };
    const client = createOpenAiCompatibleLlmClientFromEnv(
      {
        LLM_BASE_URL: 'https://example.invalid/v1',
        LLM_API_KEY: API_KEY,
        LLM_MODEL: 'base-model',
        LLM_TRIAGE_MODEL: 'fast-model',
        LLM_DIAGNOSE_MODEL: 'strong-model',
        LLM_INPUT_COST_PER_1M: '1',
        LLM_OUTPUT_COST_PER_1M: '2',
      },
      { generateTextImpl },
    );

    expect(client.model).toBe('base-model');
    expect(client.modelForTask('triage')).toBe('fast-model');
    expect(client.modelForTask('investigate')).toBe('base-model');
    expect(client.modelForTask('diagnose')).toBe('strong-model');

    const result = await client.generate(request('diagnose'));

    expect(result.output).toEqual({
      schemaVersion: 1,
      category: 'account_lock',
    });
    expect(result.model).toBe('strong-model');
    expect(result.promptVersion).toBe(PROMPT_VERSION);
    expect(result.schemaVersion).toBe(SCHEMA_VERSION);
    expect(result.usage).toEqual({
      source: 'provider',
      inputTokens: 1_000_000,
      outputTokens: 500_000,
      costUsd: 2,
    });
    expect(result.latencyMs).toBeGreaterThanOrEqual(0);
    expect(captured?.prompt).toContain('BASE PROMPT');
    expect(captured?.prompt).toContain('Response format:');
    expect(captured?.prompt).not.toContain(API_KEY);
    expect(captured?.temperature).toBe(0);
    expect(captured?.maxRetries).toBe(0);
  });

  it('leaves costUsd null without pricing or token usage', async () => {
    const client = new OpenAiCompatibleLlmClient({
      baseUrl: 'https://example.invalid/v1',
      model: 'base-model',
      generateTextImpl: async () => ({
        text: '{"ok":true}',
        usage: { inputTokens: 12, outputTokens: 3 },
      }),
    });
    const noPrice = await client.generate(request());
    expect(noPrice.usage).toEqual({
      source: 'provider',
      inputTokens: 12,
      outputTokens: 3,
      costUsd: null,
    });

    const noUsageClient = new OpenAiCompatibleLlmClient({
      baseUrl: 'https://example.invalid/v1',
      model: 'base-model',
      generateTextImpl: async () => ({ text: '{"ok":true}' }),
    });
    const noUsage = await noUsageClient.generate(request());
    expect(noUsage.usage).toEqual({
      source: 'provider',
      inputTokens: null,
      outputTokens: null,
      costUsd: null,
    });
  });

  it('wraps provider failures without exposing the API key', async () => {
    const client = new OpenAiCompatibleLlmClient({
      baseUrl: 'https://example.invalid/v1',
      apiKey: API_KEY,
      model: 'base-model',
      generateTextImpl: async () => {
        throw new Error('upstream failed');
      },
    });

    const error = await client
      .generate(request())
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(LlmProviderError);
    expect((error as Error).message).toContain('LLM request failed');
    expect((error as Error).message).not.toContain(API_KEY);
  });

  it('renders repair feedback and JSON-only instructions into the prompt', () => {
    const prompt = buildLlmPrompt(
      request('triage', {
        prompt: { text: 'BASE PROMPT' },
        repair: {
          attempt: 2,
          maxAttempts: 3,
          previousErrors: ['category: Invalid option', 'priority: Required'],
          instruction: 'Fix the schema errors.',
        },
      }),
    );

    expect(prompt).toContain('BASE PROMPT');
    expect(prompt).toContain('Repair attempt 2 of 3:');
    expect(prompt).toContain('- category: Invalid option');
    expect(prompt).toContain('- priority: Required');
    expect(prompt).toContain('Fix the schema errors.');
    expect(prompt).toContain('Response format:');

    const fallback = buildLlmPrompt(request('triage', { ticket: 'T-1' }));
    expect(fallback).toContain('"ticket":"T-1"');
    expect(fallback).toContain('Task: triage');
  });

  it('extracts JSON from plain, fenced and prose-wrapped model output', () => {
    expect(parseModelJsonOutput('{"a":1}')).toEqual({ a: 1 });
    expect(parseModelJsonOutput('```json\n{"a":2}\n```')).toEqual({
      a: 2,
    });
    expect(
      parseModelJsonOutput('Here is the result:\n{"a":3}\nThanks!'),
    ).toEqual({ a: 3 });
    expect(parseModelJsonOutput('[1,2,3]')).toEqual([1, 2, 3]);
    expect(parseModelJsonOutput('not json at all')).toBe('not json at all');
    expect(parseModelJsonOutput('')).toBe('');
  });
});
