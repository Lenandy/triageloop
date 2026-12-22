import {
  FAKE_LLM_MODEL_ID,
  PROMPT_VERSION,
  SCHEMA_VERSION,
} from '../contracts';
import { FakeLlm } from './fake-llm';

describe('FakeLlm', () => {
  it('returns raw scripted output with fake usage placeholders', async () => {
    const llm = new FakeLlm({
      triage: [{ schemaVersion: 1, value: 'first' }],
    });

    const result = await llm.generate({
      task: 'triage',
      promptVersion: PROMPT_VERSION,
      schemaVersion: SCHEMA_VERSION,
      context: { ticketId: 'T-1' },
    });

    expect(result.output).toEqual({ schemaVersion: 1, value: 'first' });
    expect(result.model).toBe(FAKE_LLM_MODEL_ID);
    expect(result.promptVersion).toBe(PROMPT_VERSION);
    expect(result.schemaVersion).toBe(SCHEMA_VERSION);
    expect(result.usage).toEqual({
      source: 'fake',
      inputTokens: null,
      outputTokens: null,
      costUsd: null,
    });
    expect(result.latencyMs).toBeGreaterThanOrEqual(0);
  });

  it('consumes scripted steps in order and supports function steps', async () => {
    const llm = new FakeLlm({
      investigate: [
        (request) => ({
          schemaVersion: 1,
          value: (request.context as { next: string }).next,
        }),
        { schemaVersion: 1, value: 'second' },
      ],
    });

    const first = await llm.generate({
      task: 'investigate',
      promptVersion: PROMPT_VERSION,
      schemaVersion: SCHEMA_VERSION,
      context: { next: 'computed' },
    });
    const second = await llm.generate({
      task: 'investigate',
      promptVersion: PROMPT_VERSION,
      schemaVersion: SCHEMA_VERSION,
      context: {},
    });

    expect(first.output).toEqual({ schemaVersion: 1, value: 'computed' });
    expect(second.output).toEqual({ schemaVersion: 1, value: 'second' });
  });

  it('returns raw output without schema validation (validation lives in the core pipeline)', async () => {
    const llm = new FakeLlm({
      triage: [{ schemaVersion: 1, value: '' }],
    });
    const result = await llm.generate({
      task: 'triage',
      promptVersion: PROMPT_VERSION,
      schemaVersion: SCHEMA_VERSION,
      context: {},
    });
    expect(result.output).toEqual({ schemaVersion: 1, value: '' });
  });

  it('fails when the script is exhausted', async () => {
    const empty = new FakeLlm({});
    await expect(
      empty.generate({
        task: 'diagnose',
        promptVersion: PROMPT_VERSION,
        schemaVersion: SCHEMA_VERSION,
        context: {},
      }),
    ).rejects.toThrow('no scripted response left');
  });
});
