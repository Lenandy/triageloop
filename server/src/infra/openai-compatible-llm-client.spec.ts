import { createServer, type IncomingHttpHeaders } from 'node:http';
import type { AddressInfo } from 'node:net';
import { PROMPT_VERSION, SCHEMA_VERSION } from '../contracts';
import { LlmConfigError, LlmProviderError, type LlmRequest } from '../llm';
import {
  OpenAiCompatibleLlmClient,
  buildLlmPrompt,
  createOpenAiCompatibleLlmClientFromEnv,
  parseModelJsonOutput,
  type GenerateTextCallOptions,
  type GenerateTextImpl,
} from './openai-compatible-llm-client';

const API_KEY = 'super-secret-key-do-not-leak';

function httpError(
  statusCode: number,
  options: { retryAfter?: string; isRetryable?: boolean } = {},
): Error {
  const error = new Error(`HTTP ${statusCode}`) as Error & {
    statusCode: number;
    responseHeaders?: Record<string, string>;
    isRetryable?: boolean;
  };
  error.statusCode = statusCode;
  if (options.retryAfter !== undefined) {
    error.responseHeaders = { 'retry-after': options.retryAfter };
  }
  if (options.isRetryable !== undefined) {
    error.isRetryable = options.isRetryable;
  }
  return error;
}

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
    ).toThrow(
      'Set both LLM_INPUT_CACHE_HIT_COST_PER_1M and LLM_INPUT_CACHE_MISS_COST_PER_1M',
    );

    expect(() =>
      createOpenAiCompatibleLlmClientFromEnv({
        LLM_BASE_URL: 'https://example.invalid/v1',
        LLM_MODEL: 'model-a',
        LLM_INPUT_CACHE_HIT_COST_PER_1M: '0.028',
        LLM_INPUT_CACHE_MISS_COST_PER_1M: '0.28',
      }),
    ).toThrow(
      'Set LLM_OUTPUT_COST_PER_1M when cache input prices are configured',
    );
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
    expect(captured?.timeoutMs).toBe(60000);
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

  it('retries transient HTTP failures with exponential backoff and success usage', async () => {
    let calls = 0;
    const sleeps: number[] = [];
    const client = new OpenAiCompatibleLlmClient({
      baseUrl: 'https://example.invalid/v1',
      model: 'base-model',
      maxRetries: 2,
      retryBaseDelayMs: 100,
      retryMaxDelayMs: 1000,
      randomImpl: () => 1,
      sleepImpl: async (ms) => {
        sleeps.push(ms);
      },
      generateTextImpl: async () => {
        calls += 1;
        if (calls === 1) {
          throw httpError(503);
        }
        if (calls === 2) {
          throw httpError(429);
        }
        return {
          text: '{"ok":true}',
          usage: { inputTokens: 10, outputTokens: 5 },
        };
      },
    });

    const result = await client.generate(request());

    expect(calls).toBe(3);
    expect(sleeps).toEqual([100, 200]);
    expect(result.output).toEqual({ ok: true });
    expect(result.usage).toEqual({
      source: 'provider',
      inputTokens: 10,
      outputTokens: 5,
      costUsd: null,
    });
  });

  it('fails immediately on non-retryable HTTP statuses', async () => {
    for (const status of [400, 401, 403, 404, 422]) {
      let calls = 0;
      const sleeps: number[] = [];
      const client = new OpenAiCompatibleLlmClient({
        baseUrl: 'https://example.invalid/v1',
        apiKey: API_KEY,
        model: 'base-model',
        maxRetries: 3,
        sleepImpl: async (ms) => {
          sleeps.push(ms);
        },
        generateTextImpl: async () => {
          calls += 1;
          throw httpError(status, { isRetryable: true });
        },
      });

      await expect(client.generate(request())).rejects.toBeInstanceOf(
        LlmProviderError,
      );
      expect(calls).toBe(1);
      expect(sleeps).toEqual([]);
    }
  });

  it('exhausts retries with capped delay and reports attempts without key', async () => {
    let calls = 0;
    const sleeps: number[] = [];
    const client = new OpenAiCompatibleLlmClient({
      baseUrl: 'https://example.invalid/v1',
      apiKey: API_KEY,
      model: 'base-model',
      maxRetries: 2,
      retryBaseDelayMs: 100,
      retryMaxDelayMs: 150,
      randomImpl: () => 1,
      sleepImpl: async (ms) => {
        sleeps.push(ms);
      },
      generateTextImpl: async () => {
        calls += 1;
        throw httpError(500);
      },
    });

    const error = await client
      .generate(request())
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(LlmProviderError);
    expect((error as Error).message).toContain('after 3 attempts');
    expect((error as Error).message).not.toContain(API_KEY);
    expect(calls).toBe(3);
    expect(sleeps).toEqual([100, 150]);

    let zeroRetryCalls = 0;
    const zeroRetrySleeps: number[] = [];
    const zeroRetry = new OpenAiCompatibleLlmClient({
      baseUrl: 'https://example.invalid/v1',
      model: 'base-model',
      maxRetries: 0,
      sleepImpl: async (ms) => {
        zeroRetrySleeps.push(ms);
      },
      generateTextImpl: async () => {
        zeroRetryCalls += 1;
        throw httpError(503);
      },
    });
    await expect(zeroRetry.generate(request())).rejects.toThrow(
      'after 1 attempt',
    );
    expect(zeroRetryCalls).toBe(1);
    expect(zeroRetrySleeps).toEqual([]);
  });

  it('honors Retry-After seconds and caps it at the max delay', async () => {
    let calls = 0;
    const sleeps: number[] = [];
    const client = new OpenAiCompatibleLlmClient({
      baseUrl: 'https://example.invalid/v1',
      model: 'base-model',
      maxRetries: 2,
      retryBaseDelayMs: 100,
      retryMaxDelayMs: 5000,
      randomImpl: () => 0,
      sleepImpl: async (ms) => {
        sleeps.push(ms);
      },
      generateTextImpl: async () => {
        calls += 1;
        if (calls === 1) {
          throw httpError(429, { retryAfter: '2' });
        }
        if (calls === 2) {
          throw httpError(429, { retryAfter: '10' });
        }
        return { text: '{"ok":true}' };
      },
    });

    await client.generate(request());
    expect(calls).toBe(3);
    expect(sleeps).toEqual([2000, 5000]);
  });

  it('retries network errors and timeout errors but not unknown plain errors', async () => {
    let calls = 0;
    const sleeps: number[] = [];
    const client = new OpenAiCompatibleLlmClient({
      baseUrl: 'https://example.invalid/v1',
      model: 'base-model',
      maxRetries: 2,
      retryBaseDelayMs: 50,
      retryMaxDelayMs: 1000,
      randomImpl: () => 0,
      sleepImpl: async (ms) => {
        sleeps.push(ms);
      },
      generateTextImpl: async () => {
        calls += 1;
        if (calls === 1) {
          const cause = Object.assign(new Error('reset by peer'), {
            code: 'ECONNRESET',
          });
          throw new Error('fetch failed', { cause });
        }
        if (calls === 2) {
          const timeout = new Error('The operation was aborted due to timeout');
          timeout.name = 'TimeoutError';
          throw timeout;
        }
        return { text: '{"ok":true}' };
      },
    });

    await client.generate(request());
    expect(calls).toBe(3);
    expect(sleeps).toEqual([25, 50]);

    let unknownCalls = 0;
    const unknownSleeps: number[] = [];
    const unknownClient = new OpenAiCompatibleLlmClient({
      baseUrl: 'https://example.invalid/v1',
      model: 'base-model',
      maxRetries: 2,
      sleepImpl: async (ms) => {
        unknownSleeps.push(ms);
      },
      generateTextImpl: async () => {
        unknownCalls += 1;
        throw new Error('upstream failed');
      },
    });
    await expect(unknownClient.generate(request())).rejects.toBeInstanceOf(
      LlmProviderError,
    );
    expect(unknownCalls).toBe(1);
    expect(unknownSleeps).toEqual([]);
  });

  it('validates retry and timeout configuration from env and constructor', () => {
    const baseEnv = {
      LLM_BASE_URL: 'https://example.invalid/v1',
      LLM_MODEL: 'model-a',
      LLM_API_KEY: API_KEY,
    };
    for (const value of ['-1', 'abc', '1.5', '11']) {
      try {
        createOpenAiCompatibleLlmClientFromEnv({
          ...baseEnv,
          LLM_MAX_RETRIES: value,
        });
        throw new Error('expected config error');
      } catch (error) {
        expect(error).toBeInstanceOf(LlmConfigError);
        expect((error as Error).message).toContain('LLM_MAX_RETRIES');
        expect((error as Error).message).not.toContain(API_KEY);
      }
    }
    expect(() =>
      createOpenAiCompatibleLlmClientFromEnv({
        ...baseEnv,
        LLM_RETRY_BASE_DELAY_MS: '-1',
      }),
    ).toThrow('LLM_RETRY_BASE_DELAY_MS');
    expect(() =>
      createOpenAiCompatibleLlmClientFromEnv({
        ...baseEnv,
        LLM_RETRY_MAX_DELAY_MS: 'abc',
      }),
    ).toThrow('LLM_RETRY_MAX_DELAY_MS');
    expect(() =>
      createOpenAiCompatibleLlmClientFromEnv({
        ...baseEnv,
        LLM_TIMEOUT_MS: '0',
      }),
    ).toThrow('LLM_TIMEOUT_MS');
    expect(
      () =>
        new OpenAiCompatibleLlmClient({
          baseUrl: 'https://example.invalid/v1',
          model: 'model-a',
          timeoutMs: 1.5,
        }),
    ).toThrow('LLM_TIMEOUT_MS');
  });

  it('applies env max retries and timeout values to calls', async () => {
    let calls = 0;
    const sleeps: number[] = [];
    const client = createOpenAiCompatibleLlmClientFromEnv(
      {
        LLM_BASE_URL: 'https://example.invalid/v1',
        LLM_MODEL: 'model-a',
        LLM_API_KEY: API_KEY,
        LLM_MAX_RETRIES: '2',
        LLM_RETRY_BASE_DELAY_MS: '10',
        LLM_RETRY_MAX_DELAY_MS: '40',
        LLM_TIMEOUT_MS: '2500',
      },
      {
        randomImpl: () => 0,
        sleepImpl: async (ms) => {
          sleeps.push(ms);
        },
        generateTextImpl: async (options) => {
          calls += 1;
          expect(options.timeoutMs).toBe(2500);
          expect(options.maxRetries).toBe(0);
          if (calls < 3) {
            throw httpError(503);
          }
          return { text: '{"ok":true}' };
        },
      },
    );

    await client.generate(request());
    expect(calls).toBe(3);
    expect(sleeps).toEqual([5, 10]);
  });

  it('sends client identity and session headers to OpenAI-compatible gateways', async () => {
    const captured: Array<{ url?: string; headers: IncomingHttpHeaders }> = [];
    const server = createServer((req, res) => {
      captured.push({ url: req.url, headers: req.headers });
      req.resume();
      req.on('end', () => {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({
            id: 'chatcmpl-test',
            object: 'chat.completion',
            created: 1,
            model: 'deepseek-v4.1-flash',
            choices: [
              {
                index: 0,
                message: { role: 'assistant', content: '{"ok":true}' },
                finish_reason: 'stop',
              },
            ],
            usage: { prompt_tokens: 12, completion_tokens: 3, total_tokens: 15 },
          }),
        );
      });
    });
    await new Promise<void>((resolve) =>
      server.listen(0, '127.0.0.1', resolve),
    );
    const address = server.address() as AddressInfo;
    const baseUrl = `http://127.0.0.1:${address.port}/v1`;
    try {
      const client = createOpenAiCompatibleLlmClientFromEnv({
        LLM_BASE_URL: baseUrl,
        LLM_API_KEY: API_KEY,
        LLM_MODEL: 'deepseek-v4.1-flash',
        LLM_USER_AGENT: 'triageloop-test/9.9',
        LLM_SESSION_ID: 'ses_test_stable_123',
      });
      const result = await client.generate(request('diagnose'));
      expect(result.output).toEqual({ ok: true });
      expect(result.model).toBe('deepseek-v4.1-flash');
      expect(result.usage).toMatchObject({
        source: 'provider',
        inputTokens: 12,
        outputTokens: 3,
      });
      expect(captured).toHaveLength(1);
      expect(captured[0]?.url).toBe('/v1/chat/completions');
      expect(String(captured[0]?.headers.authorization)).toBe(
        `Bearer ${API_KEY}`,
      );
      expect(String(captured[0]?.headers['user-agent'])).toContain(
        'triageloop-test/9.9',
      );
      expect(captured[0]?.headers['x-opencode-session']).toBe(
        'ses_test_stable_123',
      );

      const defaultsClient = createOpenAiCompatibleLlmClientFromEnv({
        LLM_BASE_URL: baseUrl,
        LLM_MODEL: 'deepseek-v4.1-flash',
      });
      await defaultsClient.generate(request());
      await defaultsClient.generate(request());
      expect(captured).toHaveLength(3);
      expect(String(captured[1]?.headers['user-agent'])).toContain(
        'triageloop/1.0',
      );
      const generatedSession = String(
        captured[1]?.headers['x-opencode-session'],
      );
      expect(generatedSession).toMatch(/^ses_triageloop_/);
      expect(String(captured[2]?.headers['x-opencode-session'])).toBe(
        generatedSession,
      );
    } finally {
      await new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      });
    }

    expect(() =>
      createOpenAiCompatibleLlmClientFromEnv({
        LLM_BASE_URL: baseUrl,
        LLM_MODEL: 'deepseek-v4.1-flash',
        LLM_SESSION_ID: 'bad\nvalue',
      }),
    ).toThrow('LLM_SESSION_ID');
  });
});
