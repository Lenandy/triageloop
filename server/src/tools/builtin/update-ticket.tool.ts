import { z } from 'zod';
import {
  TicketSchema,
  TicketStatusSchema,
  type Ticket,
} from '../../contracts';
import type { TicketStore } from '../../tickets';
import { defineTool, type AgentTool } from '../agent-tool';

const UpdateTicketArgsSchema = z
  .object({
    ticketId: z.string().min(1),
    status: TicketStatusSchema.optional(),
    note: z.string().min(1).optional(),
  })
  .refine((args) => args.status !== undefined || args.note !== undefined, {
    message: 'status or note is required',
  });

type UpdateTicketArgs = z.infer<typeof UpdateTicketArgsSchema>;

interface UpdateTicketData {
  ticket: Ticket;
}

export function createUpdateTicketTool(tickets: TicketStore): AgentTool {
  return defineTool<UpdateTicketArgs, UpdateTicketData>({
    name: 'update_ticket',
    description:
      'Lifecycle operation: update ticket status and append a note. Internal to the orchestrator, not model-visible.',
    kind: 'lifecycle',
    risk: 'low',
    requiresApproval: false,
    modelVisible: false,
    argsSchema: UpdateTicketArgsSchema,
    async execute(args) {
      const existing = await tickets.get(args.ticketId);
      if (!existing) {
        throw new Error(`Ticket ${args.ticketId} not found`);
      }
      const targetStatus = args.status ?? existing.status;
      const noteAlreadyPresent =
        args.note === undefined || existing.notes.includes(args.note);
      if (existing.status === targetStatus && noteAlreadyPresent) {
        return {
          summary: `Ticket ${existing.id} already up to date: status=${existing.status}.`,
          data: { ticket: existing },
        };
      }
      const updated = TicketSchema.parse({
        ...existing,
        status: targetStatus,
        notes:
          args.note && !existing.notes.includes(args.note)
            ? [...existing.notes, args.note]
            : existing.notes,
        updatedAt: new Date().toISOString(),
      });
      await tickets.save(updated);
      return {
        summary: `Ticket ${updated.id} updated: status=${updated.status}${
          args.note ? `, note="${args.note}"` : ''
        }.`,
        data: { ticket: updated },
      };
    },
  });
}
