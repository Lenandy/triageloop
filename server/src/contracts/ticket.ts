import { z } from 'zod';
import { IsoDateTimeSchema, SchemaVersionSchema } from './common';

export const TicketChannelSchema = z.enum(['portal', 'email', 'chat', 'phone']);

export const TicketStatusSchema = z.enum([
  'new',
  'in_progress',
  'awaiting_approval',
  'closed',
  'escalated',
]);

export const TicketSchema = z.object({
  schemaVersion: SchemaVersionSchema,
  id: z.string().min(1),
  message: z.string().min(1),
  userId: z.string().min(1).optional(),
  deviceId: z.string().min(1).optional(),
  channel: TicketChannelSchema,
  status: TicketStatusSchema,
  notes: z.array(z.string()),
  createdAt: IsoDateTimeSchema,
  updatedAt: IsoDateTimeSchema,
});

export type Ticket = z.infer<typeof TicketSchema>;
export type TicketStatus = z.infer<typeof TicketStatusSchema>;
export type TicketChannel = z.infer<typeof TicketChannelSchema>;

export const TicketSeedFileSchema = z.object({
  schemaVersion: SchemaVersionSchema,
  tickets: z.array(TicketSchema),
});
