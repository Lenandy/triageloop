import { z } from 'zod';
import {
  PROMPT_VERSION,
  SCHEMA_VERSION,
  type TraceUsage,
} from '../contracts';
import { FakeLlm } from './fake-llm';
import type {
  LlmClient,
  LlmRequest,
  LlmResult,
} from './llm-client';
import {
  callLlm,
  createStructuredOutput,
  StructuredOutputError,
  withRepair,
  withValidation,
  type StructuredOutputEvent,
} from './structured-output';

const OutputSchema = z.object({
  schemaVersion: z.literal(SCHEMA_VERSION),
  value: z.string().min(1),
});

interface UsageClientStep {
  output: unknown;
  usage: TraceUsage;
  latencyMs: number;
}

class UsageLlmClient implements LlmClient {
  readonly model = 'usage-test-model';
  private readonly steps: UsageClientStep[];

  constructor(steps: UsageClientStep[]) {
    this.steps = [...steps];
  }

  async generate(request: LlmRequest): Promise<LlmResult> {
    const step = this.steps.shift();
    if (!step) {
      throw new Error('no usage test step');
    }
    return {
      output: step.output,
      model: this.model,
      promptVersion: request.promptVersion,
      schemaVersion: request.schemaVersion,
      usage: step.usage,
      latencyMs: step.latencyMs,
    };
  }
}

function request(context: unknown = {}) {
  return {
    task: 'triage' as const,
    promptVersion: PROMPT_VERSION,
    schemaVersion: SCHEMA_VERSION,
    context,
    outputSchema: OutputSchema,
  };
}

describe('structured output validation and repair pipeline', () => {
  it('validates a successful raw output through callLlm + withValidation', async () => {
    const client = new UsageLlmClient([
      {
        output: { schemaVersion: 1, value: 'ok' },
        usage: {
          source: 'provider',
          inputTokens: 4,
          outputTokens: 2,
          costUsd: 0.01,
        },
        latencyMs: 7,
      },
    ]);
    const validate = withValidation(callLlm(client));
    const outcome = await validate(request());

    expect(outcome.ok).toBe(true);
    if (outcome.ok) {
      expect(outcome.output).toEqual({ schemaVersion: 1, value: 'ok' });
      expect(outcome.raw.latencyMs).toBe(7);
    }
  });

  it('returns formatted Zod errors from withValidation for invalid output', async () => {
    const client = new UsageLlmClient([
      {
        output: { schemaVersion: 1, value: '' },
        usage: {
          source: 'provider',
          inputTokens: 4,
          outputTokens: 2,
          costUsd: 0.01,
        },
        latencyMs: 7,
      },
    ]);
    const validate = withValidation(callLlm(client));
    const outcome = await validate(request());

    expect(outcome.ok).toBe(false);
    if (!outcome.ok) {
      expect(outcome.errors.join('; ')).toContain('value:');
      expect(outcome.rawOutput).toEqual({ schemaVersion: 1, value: '' });
    }
  });

  it('does not retry or convert non-validation raw call errors', async () => {
    const events: StructuredOutputEvent[] = [];
    const client = new FakeLlm({});
    const generate = createStructuredOutput(client, {
      maxRepairAttempts: 2,
      onEvent: (event) => {
        events.push(event);
      },
    });

    await expect(generate(request())).rejects.toThrow(
      'no scripted response left',
    );
    expect(events).toEqual([]);
  });

  it('feeds validation errors into the next attempt and records recovery events', async () => {
    const events: StructuredOutputEvent[] = [];
    let secondAttemptRepair: unknown;
    const client = new FakeLlm({
      triage: [
        { schemaVersion: 1, value: '' },
        (llmRequest) => {
          secondAttemptRepair = (
            llmRequest.context as {
              repair?: {
                attempt: number;
                maxAttempts: number;
                previousErrors: string[];
              };
            }
          ).repair;
          return { schemaVersion: 1, value: 'fixed' };
        },
      ],
    });
    const generate = createStructuredOutput(client, {
      maxRepairAttempts: 2,
      onEvent: (event) => {
        events.push(event);
      },
    });

    const result = await generate(request({ ticketId: 'T-1' }));

    expect(result.output).toEqual({ schemaVersion: 1, value: 'fixed' });
    expect(result.repaired).toBe(true);
    expect(result.attempts).toEqual([
      { attempt: 1, ok: false, errors: [expect.stringContaining('value:')] },
      { attempt: 2, ok: true, errors: [] },
    ]);
    expect(secondAttemptRepair).toMatchObject({
      attempt: 2,
      maxAttempts: 3,
    });
    expect(
      (secondAttemptRepair as { previousErrors: string[] }).previousErrors[0],
    ).toContain('value:');
    expect(events.map((event) => event.type)).toEqual([
      'validation_failed',
      'recovered',
    ]);
    expect(events[0]).toMatchObject({
      task: 'triage',
      attempt: 1,
      maxAttempts: 3,
      willRetry: true,
    });
    expect(events[1]).toMatchObject({
      task: 'triage',
      attempt: 2,
      maxAttempts: 3,
      errors: [],
    });
  });

  it('exhausts after the default 2 repair attempts (3 total attempts)', async () => {
    const events: StructuredOutputEvent[] = [];
    const client = new FakeLlm({
      triage: [
        { schemaVersion: 1, value: '' },
        { schemaVersion: 0, value: 'bad-version' },
        { schemaVersion: 1, value: '' },
      ],
    });
    const generate = createStructuredOutput(client, {
      onEvent: (event) => {
        events.push(event);
      },
    });

    const error = await generate(request()).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(StructuredOutputError);
    const structuredError = error as StructuredOutputError;
    expect(structuredError.code).toBe('VALIDATION_EXHAUSTED');
    expect(structuredError.task).toBe('triage');
    expect(structuredError.attempts).toHaveLength(3);
    expect(structuredError.attempts.every((attempt) => !attempt.ok)).toBe(
      true,
    );
    expect(structuredError.errors.length).toBeGreaterThan(0);
    expect(structuredError.usage.source).toBe('fake');
    expect(structuredError.lastRawOutput).toEqual({
      schemaVersion: 1,
      value: '',
    });
    expect(events.map((event) => event.type)).toEqual([
      'validation_failed',
      'validation_failed',
      'validation_failed',
      'exhausted',
    ]);
    expect(events[0].willRetry).toBe(true);
    expect(events[1].willRetry).toBe(true);
    expect(events[2].willRetry).toBe(false);
    expect(events[3].attempt).toBe(3);
  });

  it('supports maxRepairAttempts=0 with a single attempt', async () => {
    const events: StructuredOutputEvent[] = [];
    const client = new FakeLlm({
      triage: [{ schemaVersion: 1, value: '' }],
    });
    const generate = createStructuredOutput(client, {
      maxRepairAttempts: 0,
      onEvent: (event) => {
        events.push(event);
      },
    });

    await expect(generate(request())).rejects.toBeInstanceOf(
      StructuredOutputError,
    );
    expect(events.map((event) => [event.type, event.maxAttempts])).toEqual([
      ['validation_failed', 1],
      ['exhausted', 1],
    ]);
    expect(events[0].willRetry).toBe(false);
  });

  it('aggregates usage and latency across all attempts with provider source', async () => {
    const client = new UsageLlmClient([
      {
        output: { schemaVersion: 1, value: '' },
        usage: {
          source: 'provider',
          inputTokens: 10,
          outputTokens: 5,
          costUsd: 0.001,
        },
        latencyMs: 10,
      },
      {
        output: { schemaVersion: 1, value: 'fixed' },
        usage: {
          source: 'provider',
          inputTokens: 20,
          outputTokens: 10,
          costUsd: 0.002,
        },
        latencyMs: 15,
      },
    ]);
    const validate = withValidation(callLlm(client));
    const generate = withRepair(validate, { maxRepairAttempts: 1 });

    const result = await generate(request());

    expect(result.usage).toEqual({
      source: 'provider',
      inputTokens: 30,
      outputTokens: 15,
      costUsd: 0.003,
    });
    expect(result.latencyMs).toBe(25);
    expect(result.repaired).toBe(true);
    expect(result.model).toBe('usage-test-model');
  });

  it('rejects negative or non-integer maxRepairAttempts', () => {
    const validate = withValidation(
      callLlm(
        new UsageLlmClient([
          {
            output: { schemaVersion: 1, value: 'x' },
            usage: {
              source: 'provider',
              inputTokens: null,
              outputTokens: null,
              costUsd: null,
            },
            latencyMs: 1,
          },
        ]),
      ),
    );
    expect(() => withRepair(validate, { maxRepairAttempts: -1 })).toThrow(
      'non-negative integer',
    );
    expect(() => withRepair(validate, { maxRepairAttempts: 1.5 })).toThrow(
      'non-negative integer',
    );
  });
});
