import { z } from 'zod';
import {
  TicketCategorySchema,
  type SandboxHistoryTicket,
} from '../../contracts';
import { defineTool, type AgentTool } from '../agent-tool';
import type { SandboxStore } from '../sandbox-store';

const GetTicketHistoryArgsSchema = z.object({
  userId: z.string().min(1),
  category: TicketCategorySchema.optional(),
});

type GetTicketHistoryArgs = z.infer<typeof GetTicketHistoryArgsSchema>;

interface GetTicketHistoryData {
  items: SandboxHistoryTicket[];
}

export function createGetTicketHistoryTool(sandbox: SandboxStore): AgentTool {
  return defineTool<GetTicketHistoryArgs, GetTicketHistoryData>({
    name: 'get_ticket_history',
    description:
      'Query the most recent historical tickets for a user, optionally filtered by category.',
    kind: 'read',
    risk: 'low',
    requiresApproval: false,
    modelVisible: true,
    argsSchema: GetTicketHistoryArgsSchema,
    async execute(args) {
      const state = await sandbox.read();
      const items = state.history
        .filter(
          (item) =>
            item.userId === args.userId &&
            (!args.category || item.category === args.category),
        )
        .sort((left, right) => right.resolvedAt.localeCompare(left.resolvedAt))
        .slice(0, 5);

      if (items.length === 0) {
        return {
          summary: `No historical tickets found for user ${args.userId}${
            args.category ? ` in category ${args.category}` : ''
          }.`,
          data: { items },
        };
      }

      const detail = items
        .map((item) => `${item.id}[${item.status}] ${item.summary}`)
        .join(' | ');
      return {
        summary: `Found ${items.length} historical ticket(s) for user ${args.userId}${
          args.category ? ` in category ${args.category}` : ''
        }: ${detail}`,
        data: { items },
      };
    },
  });
}
