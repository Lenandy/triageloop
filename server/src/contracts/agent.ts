import { z } from 'zod';
import { JsonObjectSchema, SchemaVersionSchema } from './common';

export const AgentStateSchema = z.enum([
  'Triage',
  'Investigate',
  'Diagnose',
  'AwaitApproval',
  'Act',
  'Verify',
  'Closed',
  'Escalated',
]);

export const InvestigateDecisionSchema = z.discriminatedUnion('type', [
  z.object({
    schemaVersion: SchemaVersionSchema,
    type: z.literal('tool_call'),
    tool: z.string().min(1),
    args: JsonObjectSchema,
  }),
  z.object({
    schemaVersion: SchemaVersionSchema,
    type: z.literal('finish'),
    reason: z.string().min(1),
  }),
]);

export const AgentOutcomeSchema = z.enum([
  'resolved',
  'escalate',
  'awaiting_approval',
]);

export type AgentState = z.infer<typeof AgentStateSchema>;
export type InvestigateDecision = z.infer<typeof InvestigateDecisionSchema>;
export type AgentOutcome = z.infer<typeof AgentOutcomeSchema>;
