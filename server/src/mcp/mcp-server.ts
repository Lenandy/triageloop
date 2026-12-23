import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  JsonRunStore,
  JsonSandboxStore,
  JsonTicketStore,
  SqliteRunStore,
  SqliteSandboxStore,
  SqliteTicketStore,
  getDefaultRuntimeDir,
  getDefaultSeedDir,
  loadSandboxSeed,
  resolveRuntimeStoreKind,
  sqliteRuntimePath,
  InMemoryRunStore,
  InMemorySandboxStore,
  InMemoryTicketStore,
  type RuntimeStoreKind,
} from '../infra';
import {
  MCP_INPUT_SCHEMAS,
  ReadOnlyMcpBackend,
  type McpToolOutput,
  type ReadOnlyMcpContext,
} from './mcp-tools';

export const MCP_SERVER_INFO = {
  name: 'triageloop-readonly',
  version: '0.1.0',
} as const;

const READ_ONLY_ANNOTATIONS = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} as const;

export interface CreateDefaultMcpContextOptions {
  runtimeDir?: string;
  seedDir?: string;
  runtimeStore?: RuntimeStoreKind;
}

function toCallToolResult(output: McpToolOutput) {
  const data = output.data ?? null;
  return {
    content: [
      {
        type: 'text' as const,
        text: `${output.summary}\n\n${JSON.stringify(data, null, 2)}`,
      },
    ],
    structuredContent: {
      summary: output.summary,
      data,
    },
  };
}

async function invokeSafely(
  backend: ReadOnlyMcpBackend,
  name: string,
  args: unknown,
) {
  try {
    return toCallToolResult(await backend.invokeTool(name, args));
  } catch (error) {
    return {
      isError: true as const,
      content: [
        {
          type: 'text' as const,
          text: error instanceof Error ? error.message : String(error),
        },
      ],
    };
  }
}

export async function createDefaultMcpContext(
  options: CreateDefaultMcpContextOptions = {},
): Promise<ReadOnlyMcpContext> {
  const runtimeDir = options.runtimeDir ?? getDefaultRuntimeDir();
  const seedDir = options.seedDir ?? getDefaultSeedDir();
  const runtimeStore =
    options.runtimeStore ?? resolveRuntimeStoreKind(process.env);

  if (runtimeStore === 'sqlite') {
    if (existsSync(sqliteRuntimePath(runtimeDir))) {
      return {
        sandbox: new SqliteSandboxStore({
          runtimeDir,
          seedDir,
          readOnly: true,
        }),
        tickets: new SqliteTicketStore({
          runtimeDir,
          seedDir,
          readOnly: true,
        }),
        runs: new SqliteRunStore({ runtimeDir, readOnly: true }),
      };
    }
    const seed = await loadSandboxSeed(seedDir);
    return {
      sandbox: new InMemorySandboxStore(seed.sandbox),
      tickets: new InMemoryTicketStore(seed.tickets),
      runs: new InMemoryRunStore(),
    };
  }

  const runs = new JsonRunStore({ runtimeDir });
  const hasRuntimeFiles =
    existsSync(join(runtimeDir, 'sandbox.json')) &&
    existsSync(join(runtimeDir, 'tickets.json'));

  if (hasRuntimeFiles) {
    return {
      sandbox: new JsonSandboxStore({ runtimeDir, seedDir }),
      tickets: new JsonTicketStore({ runtimeDir, seedDir }),
      runs,
    };
  }

  const seed = await loadSandboxSeed(seedDir);
  return {
    sandbox: new InMemorySandboxStore(seed.sandbox),
    tickets: new InMemoryTicketStore(seed.tickets),
    runs,
  };
}

export function createReadOnlyMcpServer(
  context: ReadOnlyMcpContext,
): McpServer {
  const server = new McpServer(MCP_SERVER_INFO, {
    instructions:
      'TriageLoop read-only MCP server. Query sandbox users, devices, services, tickets, history and RunTrace. High-risk write actions and approvals are intentionally not exposed.',
  });
  const backend = new ReadOnlyMcpBackend(context);

  server.registerTool(
    'get_user',
    {
      title: 'Get user',
      description: 'Read-only: query a sandbox user by userId.',
      inputSchema: MCP_INPUT_SCHEMAS.get_user,
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ userId }) =>
      invokeSafely(backend, 'get_user', { userId }),
  );

  server.registerTool(
    'get_device',
    {
      title: 'Get device',
      description:
        'Read-only: query a sandbox device by userId and/or deviceId.',
      inputSchema: MCP_INPUT_SCHEMAS.get_device,
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async (args) => invokeSafely(backend, 'get_device', args),
  );

  server.registerTool(
    'check_service_status',
    {
      title: 'Check service status',
      description:
        'Read-only: check a sandbox service status (vpn, identity, software).',
      inputSchema: MCP_INPUT_SCHEMAS.check_service_status,
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ service }) =>
      invokeSafely(backend, 'check_service_status', { service }),
  );

  server.registerTool(
    'get_ticket_history',
    {
      title: 'Get ticket history',
      description:
        'Read-only: query recent sandbox historical tickets for a user.',
      inputSchema: MCP_INPUT_SCHEMAS.get_ticket_history,
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async (args) => invokeSafely(backend, 'get_ticket_history', args),
  );

  server.registerTool(
    'list_tickets',
    {
      title: 'List tickets',
      description: 'Read-only: list current runtime tickets.',
      inputSchema: MCP_INPUT_SCHEMAS.list_tickets,
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async () => invokeSafely(backend, 'list_tickets', {}),
  );

  server.registerTool(
    'get_ticket',
    {
      title: 'Get ticket',
      description: 'Read-only: get one runtime ticket by ticketId.',
      inputSchema: MCP_INPUT_SCHEMAS.get_ticket,
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ ticketId }) =>
      invokeSafely(backend, 'get_ticket', { ticketId }),
  );

  server.registerTool(
    'get_run',
    {
      title: 'Get run trace',
      description: 'Read-only: get a persisted RunTrace by runId.',
      inputSchema: MCP_INPUT_SCHEMAS.get_run,
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ runId }) => invokeSafely(backend, 'get_run', { runId }),
  );

  return server;
}

export async function runStdioMcpServer(): Promise<void> {
  const context = await createDefaultMcpContext();
  const server = createReadOnlyMcpServer(context);
  const transport = new StdioServerTransport();
  await server.connect(transport);
}
