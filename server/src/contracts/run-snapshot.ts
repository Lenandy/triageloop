import { z } from 'zod';
import {
  IsoDateTimeSchema,
  JsonObjectSchema,
  SchemaVersionSchema,
} from './common';
import { DiagnosisSchema } from './diagnosis';
import { RunTraceSchema } from './trace';

export const PausedRunSnapshotSchema = z.object({
  schemaVersion: SchemaVersionSchema,
  runId: z.string().min(1),
  ticketId: z.string().min(1),
  approvalId: z.string().min(1),
  tool: z.string().min(1),
  args: JsonObjectSchema,
  diagnosis: DiagnosisSchema,
  trace: RunTraceSchema,
  pausedAt: IsoDateTimeSchema,
});

export const PausedRunFileSchema = z.object({
  schemaVersion: SchemaVersionSchema,
  runs: z.array(PausedRunSnapshotSchema),
});

export type PausedRunSnapshot = z.infer<typeof PausedRunSnapshotSchema>;
export type PausedRunFile = z.infer<typeof PausedRunFileSchema>;
