import { z } from 'zod';
import { IsoDateTimeSchema, JsonObjectSchema, SchemaVersionSchema } from './common';
import { ToolRiskSchema } from './tool';

export const ApprovalStatusSchema = z.enum(['pending', 'approved', 'rejected']);

export const ApprovalRequestSchema = z.object({
  schemaVersion: SchemaVersionSchema,
  id: z.string().min(1),
  runId: z.string().min(1),
  ticketId: z.string().min(1),
  tool: z.string().min(1),
  args: JsonObjectSchema,
  originalArgs: JsonObjectSchema.optional(),
  modified: z.boolean().optional(),
  summary: z.string().min(1),
  risk: ToolRiskSchema,
  status: ApprovalStatusSchema,
  requestedAt: IsoDateTimeSchema,
  decidedBy: z.string().min(1).optional(),
  reason: z.string().min(1).optional(),
  decidedAt: IsoDateTimeSchema.optional(),
});

export const ApprovalDecisionSchema = z.object({
  schemaVersion: SchemaVersionSchema,
  approvalId: z.string().min(1),
  decision: z.enum(['approved', 'rejected']),
  decidedBy: z.string().min(1),
  reason: z.string().min(1).optional(),
  decidedAt: IsoDateTimeSchema,
});

export const ApprovalFileSchema = z.object({
  schemaVersion: SchemaVersionSchema,
  approvals: z.array(ApprovalRequestSchema),
});

export type ApprovalRequest = z.infer<typeof ApprovalRequestSchema>;
export type ApprovalStatus = z.infer<typeof ApprovalStatusSchema>;
export type ApprovalDecision = z.infer<typeof ApprovalDecisionSchema>;
