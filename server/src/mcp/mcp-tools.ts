import { z } from 'zod';
import {
  READ_ONLY_TOOL_NAMES,
  ServiceNameSchema,
  TicketCategorySchema,
} from '../contracts';
import type { RunStore } from '../runs';
import type { TicketStore } from '../tickets';
import {
  createBuiltinTools,
  ToolRegistry,
  type SandboxStore,
} from '../tools';

export const READ_ONLY_RUNTIME_TOOL_NAMES = [
  'list_tickets',
  'get_ticket',
  'get_run',
] as const;

export const READ_ONLY_MCP_TOOL_NAMES = [
  ...READ_ONLY_TOOL_NAMES,
  ...READ_ONLY_RUNTIME_TOOL_NAMES,
] as const;

export type ReadOnlyMcpToolName = (typeof READ_ONLY_MCP_TOOL_NAMES)[number];

const READ_ONLY_TOOL_NAME_SET = new Set<string>(READ_ONLY_TOOL_NAMES);
const READ_ONLY_MCP_TOOL_NAME_SET = new Set<string>(READ_ONLY_MCP_TOOL_NAMES);

export interface ReadOnlyMcpContext {
  sandbox: SandboxStore;
  tickets: TicketStore;
  runs: RunStore;
}

export interface McpToolOutput {
  summary: string;
  data: unknown;
}

export const MCP_INPUT_SCHEMAS = {
  get_user: {
    userId: z.string().min(1),
  },
  get_device: {
    userId: z.string().min(1).optional(),
    deviceId: z.string().min(1).optional(),
  },
  check_service_status: {
    service: ServiceNameSchema,
  },
  get_ticket_history: {
    userId: z.string().min(1),
    category: TicketCategorySchema.optional(),
  },
  list_tickets: {},
  get_ticket: {
    ticketId: z.string().min(1),
  },
  get_run: {
    runId: z.string().min(1),
  },
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readRequiredString(
  source: Record<string, unknown>,
  key: string,
): string {
  const value = source[key];
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new Error(`Argument "${key}" must be a non-empty string`);
  }
  return value;
}

export function isReadOnlyMcpToolName(
  name: string,
): name is ReadOnlyMcpToolName {
  return READ_ONLY_MCP_TOOL_NAME_SET.has(name);
}

/**
 * 只读 MCP 执行器：白名单只允许 7 个只读工具，内部 ToolRegistry 也只注册
 * kind=read 的工具，双重保证不会通过 MCP 触发任何写操作或审批。
 */
export class ReadOnlyMcpBackend {
  private readonly registry: ToolRegistry;

  constructor(private readonly context: ReadOnlyMcpContext) {
    const readOnlyTools = createBuiltinTools({
      sandbox: context.sandbox,
      tickets: context.tickets,
    }).filter((tool) => tool.kind === 'read');
    this.registry = new ToolRegistry(readOnlyTools);
  }

  async invokeTool(name: string, args: unknown): Promise<McpToolOutput> {
    if (!isReadOnlyMcpToolName(name)) {
      throw new Error(
        `Tool "${name}" is not available: TriageLoop MCP server is read-only`,
      );
    }

    if (READ_ONLY_TOOL_NAME_SET.has(name)) {
      const result = await this.registry.invoke(name, args, {
        phase: 'Investigate',
      });
      if (!result.ok) {
        const prefix = result.errorCode ? `${result.errorCode}: ` : '';
        throw new Error(`${prefix}${result.error ?? result.summary}`);
      }
      return {
        summary: result.summary,
        data: result.data ?? null,
      };
    }

    const parsedArgs = isRecord(args) ? args : {};
    if (name === 'list_tickets') {
      const tickets = [...(await this.context.tickets.list())].sort(
        (left, right) => left.id.localeCompare(right.id),
      );
      return {
        summary: `Found ${tickets.length} ticket(s).`,
        data: { count: tickets.length, tickets },
      };
    }
    if (name === 'get_ticket') {
      const ticketId = readRequiredString(parsedArgs, 'ticketId');
      const ticket = await this.context.tickets.get(ticketId);
      if (!ticket) {
        throw new Error(`Ticket not found: ${ticketId}`);
      }
      return {
        summary: `Ticket ${ticket.id} status=${ticket.status}.`,
        data: ticket,
      };
    }
    if (name === 'get_run') {
      const runId = readRequiredString(parsedArgs, 'runId');
      const trace = await this.context.runs.get(runId);
      if (!trace) {
        throw new Error(`Run not found: ${runId}`);
      }
      return {
        summary: `Run ${trace.runId} for ticket ${trace.ticketId}: ${trace.events.length} event(s), model ${trace.model}.`,
        data: trace,
      };
    }

    throw new Error(`Unsupported read-only tool: ${name}`);
  }
}
