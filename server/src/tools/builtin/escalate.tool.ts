import { z } from 'zod';
import { TicketSchema, type Ticket } from '../../contracts';
import type { TicketStore } from '../../tickets';
import { defineTool, type AgentTool } from '../agent-tool';

const EscalateArgsSchema = z.object({
  ticketId: z.string().min(1),
  reason: z.string().min(1),
});

type EscalateArgs = z.infer<typeof EscalateArgsSchema>;

interface EscalateData {
  ticket: Ticket;
}

export function createEscalateTool(tickets: TicketStore): AgentTool {
  return defineTool<EscalateArgs, EscalateData>({
    name: 'escalate',
    description:
      'Lifecycle operation: mark a ticket as escalated to a human with a reason. Internal to the orchestrator, not model-visible.',
    kind: 'lifecycle',
    risk: 'low',
    requiresApproval: false,
    modelVisible: false,
    argsSchema: EscalateArgsSchema,
    async execute(args) {
      const existing = await tickets.get(args.ticketId);
      if (!existing) {
        throw new Error(`Ticket ${args.ticketId} not found`);
      }
      const note = `Escalated: ${args.reason}`;
      if (existing.status === 'escalated' && existing.notes.includes(note)) {
        return {
          summary: `Ticket ${existing.id} already escalated to human: ${args.reason}`,
          data: { ticket: existing },
        };
      }
      const updated = TicketSchema.parse({
        ...existing,
        status: 'escalated',
        notes: existing.notes.includes(note)
          ? existing.notes
          : [...existing.notes, note],
        updatedAt: new Date().toISOString(),
      });
      await tickets.save(updated);
      return {
        summary: `Ticket ${updated.id} escalated to human: ${args.reason}`,
        data: { ticket: updated },
      };
    },
  });
}
