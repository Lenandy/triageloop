import {
  FAKE_LLM_MODEL_ID,
  PROMPT_VERSION,
  type TraceUsage,
} from '../contracts';
import type { LlmClient, LlmRequest, LlmResult, LlmTask } from './llm-client';

export type FakeLlmScriptFunction = (
  request: LlmRequest<unknown>,
) => unknown;

export type FakeLlmScriptStep =
  | FakeLlmScriptFunction
  | object
  | string
  | number
  | boolean
  | null;

export interface FakeLlmScript {
  triage?: FakeLlmScriptStep[];
  investigate?: FakeLlmScriptStep[];
  diagnose?: FakeLlmScriptStep[];
}

const FAKE_USAGE: TraceUsage = {
  source: 'fake',
  inputTokens: null,
  outputTokens: null,
  costUsd: null,
};

export class FakeLlm implements LlmClient {
  readonly model = FAKE_LLM_MODEL_ID;
  readonly promptVersion = PROMPT_VERSION;
  private readonly scripts: Record<LlmTask, FakeLlmScriptStep[]>;

  constructor(script: FakeLlmScript = {}) {
    this.scripts = {
      triage: [...(script.triage ?? [])],
      investigate: [...(script.investigate ?? [])],
      diagnose: [...(script.diagnose ?? [])],
    };
  }

  async generate<T>(request: LlmRequest<T>): Promise<LlmResult<T>> {
    const queue = this.scripts[request.task];
    const step = queue.shift();
    if (step === undefined) {
      throw new Error(
        `FakeLlm has no scripted response left for task "${request.task}"`,
      );
    }

    const startedAt = performance.now();
    const raw =
      typeof step === 'function'
        ? (step as FakeLlmScriptFunction)(request as LlmRequest<unknown>)
        : step;
    const output = request.outputSchema.parse(raw);

    return {
      output,
      model: this.model,
      promptVersion: request.promptVersion || this.promptVersion,
      schemaVersion: request.schemaVersion,
      usage: { ...FAKE_USAGE },
      latencyMs: Math.max(0, Math.round(performance.now() - startedAt)),
    };
  }
}
