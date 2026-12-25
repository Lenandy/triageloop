import { BadRequestException } from '@nestjs/common';
import { z } from 'zod';
import { JsonObjectSchema, TicketChannelSchema } from '../contracts';

export const CreateTicketBodySchema = z.object({
  id: z.string().min(1).optional(),
  message: z.string().min(1),
  userId: z.string().min(1).optional(),
  deviceId: z.string().min(1).optional(),
  channel: TicketChannelSchema.optional(),
});

export type CreateTicketBody = z.infer<typeof CreateTicketBodySchema>;

export const DecideApprovalBodySchema = z.object({
  decision: z.enum(['approved', 'rejected']),
  decidedBy: z.string().min(1),
  reason: z.string().min(1).optional(),
  modifiedArgs: JsonObjectSchema.optional(),
});

export type DecideApprovalBody = z.infer<
  typeof DecideApprovalBodySchema
>;

export const CreateTenantBodySchema = z.object({
  tenantId: z.string().min(1),
});

export type CreateTenantBody = z.infer<typeof CreateTenantBodySchema>;

export const ResetTenantBodySchema = z.object({
  includeRuns: z.boolean().optional(),
});

export type ResetTenantBody = z.infer<typeof ResetTenantBodySchema>;

export const KnowledgeSearchBodySchema = z.object({
  query: z.string().trim().min(1).max(500),
  topK: z.number().int().min(1).max(10).optional(),
});

export type KnowledgeSearchBody = z.infer<typeof KnowledgeSearchBodySchema>;

export function parseBodyWithSchema<T>(
  schema: z.ZodType<T>,
  raw: unknown,
): T {
  const parsed = schema.safeParse(raw);
  if (parsed.success) {
    return parsed.data;
  }
  const issues = parsed.error.issues
    .map((issue) => {
      const path = issue.path.map((segment) => String(segment)).join('.');
      return path ? `${path}: ${issue.message}` : issue.message;
    })
    .join('; ');
  throw new BadRequestException(`Invalid request body: ${issues}`);
}
