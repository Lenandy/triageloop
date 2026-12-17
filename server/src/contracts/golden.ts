import { z } from 'zod';
import { SchemaVersionSchema } from './common';
import { TicketCategorySchema, TicketPrioritySchema } from './assessment';
import { TicketChannelSchema } from './ticket';

export const GoldenInputSchema = z.object({
  message: z.string().min(1),
  userId: z.string().min(1).optional(),
  deviceId: z.string().min(1).optional(),
  channel: TicketChannelSchema,
});

export const GoldenLabelsSchema = z.object({
  category: TicketCategorySchema,
  priority: TicketPrioritySchema,
  relevant_doc_ids: z.array(z.string().min(1)),
  required_tools: z.array(z.string().min(1)),
  expected_action: z.string().min(1).nullable(),
  needs_approval: z.boolean(),
  expected_outcome: z.enum(['resolved', 'escalate']),
});

export const GoldenCaseSchema = z.object({
  schemaVersion: SchemaVersionSchema,
  id: z.string().regex(/^GT-\d{3}$/),
  input: GoldenInputSchema,
  labels: GoldenLabelsSchema,
  tags: z.array(z.string().min(1)),
});

export type GoldenCase = z.infer<typeof GoldenCaseSchema>;
