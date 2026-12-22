import { z } from 'zod';
import { JsonObjectSchema, SchemaVersionSchema } from './common';

export const READ_ONLY_TOOL_NAMES = [
  'get_user',
  'get_device',
  'get_ticket_history',
  'check_service_status',
] as const;

export const HIGH_RISK_TOOL_NAMES = [
  'unlock_account',
  'install_software',
  'grant_permission',
] as const;

export const LIFECYCLE_TOOL_NAMES = ['update_ticket', 'escalate'] as const;

export const AGENT_TOOL_NAMES = [
  ...READ_ONLY_TOOL_NAMES,
  ...HIGH_RISK_TOOL_NAMES,
] as const;

export const ALL_TOOL_NAMES = [
  ...AGENT_TOOL_NAMES,
  ...LIFECYCLE_TOOL_NAMES,
] as const;

export const ToolKindSchema = z.enum(['read', 'write', 'lifecycle']);
export const ToolRiskSchema = z.enum(['low', 'high']);

export const ToolErrorCodeSchema = z.enum([
  'UNKNOWN_TOOL',
  'INVALID_ARGS',
  'FORBIDDEN_IN_PHASE',
  'APPROVAL_REQUIRED',
  'APPROVAL_MISMATCH',
  'EXECUTION_FAILED',
]);

export const ToolCallSchema = z.object({
  schemaVersion: SchemaVersionSchema,
  tool: z.string().min(1),
  args: JsonObjectSchema,
});

export const ToolResultSchema = z.object({
  schemaVersion: SchemaVersionSchema,
  tool: z.string().min(1),
  ok: z.boolean(),
  summary: z.string(),
  data: z.unknown().optional(),
  error: z.string().optional(),
  errorCode: ToolErrorCodeSchema.optional(),
  durationMs: z.number().nonnegative(),
  risk: ToolRiskSchema.optional(),
  approvalId: z.string().min(1).optional(),
  idempotencyKey: z.string().min(1).optional(),
});

export type ToolKind = z.infer<typeof ToolKindSchema>;
export type ToolRisk = z.infer<typeof ToolRiskSchema>;
export type ToolErrorCode = z.infer<typeof ToolErrorCodeSchema>;
export type ToolCall = z.infer<typeof ToolCallSchema>;
export type ToolResult = z.infer<typeof ToolResultSchema>;
export type AgentToolName = (typeof AGENT_TOOL_NAMES)[number];
export type LifecycleToolName = (typeof LIFECYCLE_TOOL_NAMES)[number];
export type AnyToolName = (typeof ALL_TOOL_NAMES)[number];
