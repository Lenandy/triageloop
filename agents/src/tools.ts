import { MCPServerStdio, tool } from '@openai/agents';
import { z } from 'zod';
import type { TriageLoopApiClient } from './api.js';

export const READ_ONLY_MCP_TOOL_NAMES = [
  'get_user',
  'get_device',
  'check_service_status',
  'get_ticket_history',
  'list_tickets',
  'get_ticket',
  'get_run',
] as const;

export const TicketChannelSchema = z.enum([
  'portal',
  'email',
  'chat',
  'phone',
]);

export function createTriageLoopTools(apiClient: TriageLoopApiClient) {
  const createTicket = tool({
    name: 'create_ticket',
    description:
      'Create a TriageLoop ticket via POST /tickets. Safe metadata write only; does not execute or approve high-risk actions.',
    parameters: z.object({
      message: z.string().min(1).describe('Original user ticket message'),
      userId: z.string().min(1).optional().describe('Employee ID like U1008'),
      deviceId: z.string().min(1).optional().describe('Device ID like D-1008'),
      channel: TicketChannelSchema.optional(),
    }),
    execute: async (input) => {
      const ticket = await apiClient.createTicket(input);
      return JSON.stringify({ ticket });
    },
  });

  const startTicketRun = tool({
    name: 'start_ticket_run',
    description:
      'Start the TriageLoop agent run for an existing ticket via POST /tickets/:id/run. This requires human confirmation; high-risk actions still pause at TriageLoop approval gate and cannot be approved by this SDK agent.',
    parameters: z.object({
      ticketId: z.string().min(1).describe('Ticket ID like T-2001'),
    }),
    needsApproval: true,
    execute: async (input) => {
      const result = await apiClient.startTicketRun(input.ticketId);
      return JSON.stringify({ result });
    },
  });

  return { createTicket, startTicketRun };
}

export function createTriageLoopMcpServer(options: {
  projectRoot: string;
  serverDir: string;
  command?: string;
}): MCPServerStdio {
  return new MCPServerStdio({
    name: 'triageloop-readonly',
    command: options.command ?? 'pnpm',
    args: ['--dir', options.serverDir, 'mcp'],
    cwd: options.projectRoot,
    cacheToolsList: true,
    toolFilter: {
      allowedToolNames: [...READ_ONLY_MCP_TOOL_NAMES],
    },
  });
}
