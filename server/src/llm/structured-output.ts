import type { z } from 'zod';
import type { TraceUsage } from '../contracts';
import type {
  LlmClient,
  LlmRequest,
  LlmResult,
  LlmTask,
} from './llm-client';
import { createUnavailableUsage, mergeTraceUsage } from './usage';

export const DEFAULT_MAX_REPAIR_ATTEMPTS = 2;

export interface StructuredRequest<T> extends LlmRequest {
  outputSchema: z.ZodType<T>;
}

export interface StructuredAttemptRecord {
  attempt: number;
  ok: boolean;
  errors: string[];
}

export interface StructuredGenerationResult<T> {
  output: T;
  model: string;
  promptVersion: string;
  schemaVersion: number;
  usage: TraceUsage;
  latencyMs: number;
  attempts: StructuredAttemptRecord[];
  repaired: boolean;
}

export type StructuredOutputEventType =
  | 'validation_failed'
  | 'recovered'
  | 'exhausted';

export interface StructuredOutputEvent {
  type: StructuredOutputEventType;
  task: LlmTask;
  attempt: number;
  maxAttempts: number;
  errors: string[];
  willRetry?: boolean;
}

export type StructuredOutputObserver = (
  event: StructuredOutputEvent,
) => Promise<void> | void;

export interface StructuredRepairFeedback {
  attempt: number;
  maxAttempts: number;
  previousErrors: string[];
  instruction: string;
}

export interface ValidatedLlmSuccess<T> {
  ok: true;
  output: T;
  errors: [];
  raw: LlmResult;
}

export interface ValidatedLlmFailure {
  ok: false;
  errors: string[];
  rawOutput: unknown;
  raw: LlmResult;
}

export type ValidatedLlmOutcome<T> =
  | ValidatedLlmSuccess<T>
  | ValidatedLlmFailure;

export type RawLlmCall = (request: LlmRequest) => Promise<LlmResult>;
export type ValidateStructuredFn = <T>(
  request: StructuredRequest<T>,
) => Promise<ValidatedLlmOutcome<T>>;
export type StructuredGenerateFn = <T>(
  request: StructuredRequest<T>,
) => Promise<StructuredGenerationResult<T>>;

export interface RepairOptions {
  maxRepairAttempts?: number;
  onEvent?: StructuredOutputObserver;
}

export class StructuredOutputError extends Error {
  readonly code = 'VALIDATION_EXHAUSTED' as const;

  constructor(
    readonly task: LlmTask,
    readonly attempts: StructuredAttemptRecord[],
    readonly errors: string[],
    readonly usage: TraceUsage,
    readonly lastRawOutput: unknown,
  ) {
    super(
      `Structured output validation failed for task "${task}" after ${attempts.length} attempt(s): ${errors.join('; ')}`,
    );
    this.name = 'StructuredOutputError';
  }
}

export function formatValidationIssues(error: z.ZodError): string[] {
  return error.issues.map((issue) => {
    const path = issue.path
      .map((segment) => String(segment))
      .join('.');
    return path.length > 0 ? `${path}: ${issue.message}` : issue.message;
  });
}

export function callLlm(client: LlmClient): RawLlmCall {
  return (request) =>
    client.generate({
      task: request.task,
      promptVersion: request.promptVersion,
      schemaVersion: request.schemaVersion,
      context: request.context,
    });
}

export function withValidation(
  rawCall: RawLlmCall,
): ValidateStructuredFn {
  return async <T>(
    request: StructuredRequest<T>,
  ): Promise<ValidatedLlmOutcome<T>> => {
    const raw = await rawCall(request);
    const parsed = request.outputSchema.safeParse(raw.output);
    if (parsed.success) {
      return {
        ok: true,
        output: parsed.data,
        errors: [],
        raw,
      };
    }
    return {
      ok: false,
      errors: formatValidationIssues(parsed.error),
      rawOutput: raw.output,
      raw,
    };
  };
}

function attachRepairFeedback(
  context: unknown,
  feedback: StructuredRepairFeedback,
): unknown {
  if (
    context !== null &&
    typeof context === 'object' &&
    !Array.isArray(context)
  ) {
    return {
      ...(context as Record<string, unknown>),
      repair: feedback,
    };
  }
  return { context, repair: feedback };
}

export function withRepair(
  validate: ValidateStructuredFn,
  options: RepairOptions = {},
): StructuredGenerateFn {
  const maxRepairAttempts =
    options.maxRepairAttempts ?? DEFAULT_MAX_REPAIR_ATTEMPTS;
  if (
    !Number.isInteger(maxRepairAttempts) ||
    maxRepairAttempts < 0
  ) {
    throw new Error(
      'maxRepairAttempts must be a non-negative integer',
    );
  }
  const maxAttempts = 1 + maxRepairAttempts;
  const observer = options.onEvent;

  return async <T>(
    request: StructuredRequest<T>,
  ): Promise<StructuredGenerationResult<T>> => {
    const attempts: StructuredAttemptRecord[] = [];
    let totalUsage = createUnavailableUsage();
    let totalLatencyMs = 0;
    let previousErrors: string[] = [];
    let lastErrors: string[] = [];
    let lastRawOutput: unknown = undefined;

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      const attemptRequest: StructuredRequest<T> =
        attempt === 1
          ? request
          : {
              ...request,
              context: attachRepairFeedback(request.context, {
                attempt,
                maxAttempts,
                previousErrors: [...previousErrors],
                instruction:
                  'The previous output failed schema validation. Return a new output that strictly matches the required schema and fixes the listed errors.',
              }),
            };

      const outcome = await validate(attemptRequest);
      totalUsage = mergeTraceUsage(totalUsage, outcome.raw.usage);
      totalLatencyMs += outcome.raw.latencyMs;

      if (outcome.ok) {
        attempts.push({ attempt, ok: true, errors: [] });
        if (attempt > 1) {
          await observer?.({
            type: 'recovered',
            task: request.task,
            attempt,
            maxAttempts,
            errors: [],
          });
        }
        return {
          output: outcome.output,
          model: outcome.raw.model,
          promptVersion: outcome.raw.promptVersion,
          schemaVersion: outcome.raw.schemaVersion,
          usage: totalUsage,
          latencyMs: totalLatencyMs,
          attempts,
          repaired: attempt > 1,
        };
      }

      previousErrors = outcome.errors;
      lastErrors = outcome.errors;
      lastRawOutput = outcome.rawOutput;
      const willRetry = attempt < maxAttempts;
      attempts.push({
        attempt,
        ok: false,
        errors: outcome.errors,
      });
      await observer?.({
        type: 'validation_failed',
        task: request.task,
        attempt,
        maxAttempts,
        errors: outcome.errors,
        willRetry,
      });
      if (!willRetry) {
        break;
      }
    }

    await observer?.({
      type: 'exhausted',
      task: request.task,
      attempt: maxAttempts,
      maxAttempts,
      errors: lastErrors,
      willRetry: false,
    });
    throw new StructuredOutputError(
      request.task,
      attempts,
      lastErrors,
      totalUsage,
      lastRawOutput,
    );
  };
}

export function createStructuredOutput(
  client: LlmClient,
  options: RepairOptions = {},
): StructuredGenerateFn {
  return withRepair(withValidation(callLlm(client)), options);
}
