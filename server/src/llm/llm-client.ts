import type { TraceUsage } from '../contracts';

export type LlmTask = 'triage' | 'investigate' | 'diagnose';

export interface LlmRequest {
  task: LlmTask;
  promptVersion: string;
  schemaVersion: number;
  context: unknown;
}

export interface LlmResult {
  output: unknown;
  model: string;
  promptVersion: string;
  schemaVersion: number;
  usage: TraceUsage;
  latencyMs: number;
}

export interface LlmClient {
  readonly model: string;
  generate(request: LlmRequest): Promise<LlmResult>;
}
