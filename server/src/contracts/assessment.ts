import { z } from 'zod';
import { SchemaVersionSchema } from './common';

export const TicketCategorySchema = z.enum([
  'account_lock',
  'vpn_issue',
  'software_access',
  'out_of_scope',
]);

export const TicketPrioritySchema = z.enum(['P1', 'P2', 'P3', 'P4']);

export const TicketAssessmentSchema = z.object({
  schemaVersion: SchemaVersionSchema,
  category: TicketCategorySchema,
  priority: TicketPrioritySchema,
  userId: z.string().min(1).optional(),
  deviceId: z.string().min(1).optional(),
  missingInfo: z.array(z.string().min(1)),
  summary: z.string().min(1),
});

export type TicketAssessment = z.infer<typeof TicketAssessmentSchema>;
export type TicketCategory = z.infer<typeof TicketCategorySchema>;
export type TicketPriority = z.infer<typeof TicketPrioritySchema>;
