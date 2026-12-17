import type { z } from 'zod';
import type { TraceUsage } from '../contracts';

export type LlmTask = 'triage' | 'investigate' | 'diagnose';

export interface LlmRequest<T> {
  task: LlmTask;
  promptVersion: string;
  schemaVersion: number;
  context: unknown;
  outputSchema: z.ZodType<T>;
}

export interface LlmResult<T> {
  output: T;
  model: string;
  promptVersion: string;
  schemaVersion: number;
  usage: TraceUsage;
  latencyMs: number;
}

export interface LlmClient {
  readonly model: string;
  generate<T>(request: LlmRequest<T>): Promise<LlmResult<T>>;
}
