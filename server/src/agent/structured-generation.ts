import type { z } from 'zod';
import {
  SCHEMA_VERSION,
  type JsonObject,
} from '../contracts';
import {
  createStructuredOutput,
  mergeTraceUsage,
  StructuredOutputError,
  type LlmClient,
  type LlmTask,
  type StructuredOutputEvent,
} from '../llm';
import type { RunTraceRecorder } from './run-trace-recorder';
import type {
  ActiveRun,
  AgentRunResult,
  StructuredCallOutcome,
} from './run-types';

export interface StructuredGenerationOptions {
  llm: LlmClient;
  maxRepairAttempts: number;
  promptVersion: string;
  recorder: RunTraceRecorder;
  onExhausted: (
    run: ActiveRun,
    error: StructuredOutputError,
  ) => Promise<AgentRunResult>;
}

export class StructuredGeneration {
  constructor(private readonly options: StructuredGenerationOptions) {}

  async generate<T>(
    run: ActiveRun,
    task: LlmTask,
    context: unknown,
    outputSchema: z.ZodType<T>,
  ): Promise<StructuredCallOutcome<T>> {
    const structured = createStructuredOutput(this.options.llm, {
      maxRepairAttempts: this.options.maxRepairAttempts,
      onEvent: async (event: StructuredOutputEvent) => {
        const payload: JsonObject = {
          phase: event.type,
          task: event.task,
          attempt: event.attempt,
          maxAttempts: event.maxAttempts,
          errors: event.errors,
          promptVersion: this.options.promptVersion,
          schemaVersion: SCHEMA_VERSION,
        };
        if (event.willRetry !== undefined) {
          payload.willRetry = event.willRetry;
        }
        await this.options.recorder.recordEvent(
          run,
          'structured_output',
          payload,
        );
      },
    });
    try {
      const result = await structured({
        task,
        promptVersion: this.options.promptVersion,
        schemaVersion: SCHEMA_VERSION,
        context,
        outputSchema,
      });
      run.trace.usage = mergeTraceUsage(run.trace.usage, result.usage);
      await this.options.recorder.recordEvent(run, 'llm_call', {
        task,
        model: result.model,
        promptVersion: result.promptVersion,
        schemaVersion: result.schemaVersion,
        attempts: result.attempts.length,
        repaired: result.repaired,
        usage: result.usage,
        latencyMs: result.latencyMs,
      });
      return { ok: true, output: result.output };
    } catch (error) {
      if (error instanceof StructuredOutputError) {
        run.trace.usage = mergeTraceUsage(run.trace.usage, error.usage);
        await this.options.recorder.recordEvent(run, 'error', {
          code: 'STRUCTURED_OUTPUT_EXHAUSTED',
          task: error.task,
          attempts: error.attempts.length,
          maxAttempts: 1 + this.options.maxRepairAttempts,
          errors: error.errors,
        });
        const result = await this.options.onExhausted(run, error);
        return { ok: false, result };
      }
      throw error;
    }
  }
}
