import { z } from 'zod';
import {
  IsoDateTimeSchema,
  JsonObjectSchema,
  SchemaVersionSchema,
} from './common';
import { AgentStateSchema } from './agent';

export const TraceEventTypeSchema = z.enum([
  'state_transition',
  'retrieval',
  'tool_call',
  'tool_result',
  'diagnosis',
  'approval_requested',
  'approval_decision',
  'action_executed',
  'verification',
  'structured_output',
  'llm_call',
  'error',
]);

export const TraceUsageSchema = z.object({
  source: z.enum(['fake', 'provider', 'unavailable']),
  inputTokens: z.number().int().nonnegative().nullable(),
  outputTokens: z.number().int().nonnegative().nullable(),
  costUsd: z.number().nonnegative().nullable(),
});

export const TraceEventSchema = z.object({
  schemaVersion: SchemaVersionSchema,
  seq: z.number().int().nonnegative(),
  at: IsoDateTimeSchema,
  type: TraceEventTypeSchema,
  state: AgentStateSchema.optional(),
  payload: JsonObjectSchema,
});

export const RunTraceSchema = z.object({
  schemaVersion: SchemaVersionSchema,
  runId: z.string().min(1),
  ticketId: z.string().min(1),
  promptVersion: z.string().min(1),
  model: z.string().min(1),
  usage: TraceUsageSchema,
  latencyMs: z.number().nonnegative().nullable(),
  startedAt: IsoDateTimeSchema,
  endedAt: IsoDateTimeSchema.optional(),
  events: z.array(TraceEventSchema),
});

export type TraceEventType = z.infer<typeof TraceEventTypeSchema>;
export type TraceUsage = z.infer<typeof TraceUsageSchema>;
export type TraceEvent = z.infer<typeof TraceEventSchema>;
export type RunTrace = z.infer<typeof RunTraceSchema>;
