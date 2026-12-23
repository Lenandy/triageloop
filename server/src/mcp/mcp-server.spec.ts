import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  RunTraceSchema,
  SCHEMA_VERSION,
  type SandboxState,
} from '../contracts';
import {
  InMemoryRunStore,
  InMemorySandboxStore,
  InMemoryTicketStore,
  SqliteSandboxStore,
  getDefaultSeedDir,
  loadSandboxSeed,
  resetRuntimeData,
  sqliteRuntimePath,
} from '../infra';
import {
  MCP_INPUT_SCHEMAS,
  READ_ONLY_MCP_TOOL_NAMES,
  ReadOnlyMcpBackend,
  createDefaultMcpContext,
  createReadOnlyMcpServer,
} from './index';

const NOW = '2026-12-17T02:00:00.000Z';

interface McpToolInfo {
  name: string;
  annotations?: {
    readOnlyHint?: boolean;
    destructiveHint?: boolean;
  };
  inputSchema: { type?: string };
}

interface McpCallResult {
  content: Array<{ type: string; text?: string }>;
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
}

interface TestClient {
  listTools(): Promise<{ tools: McpToolInfo[] }>;
  callTool(params: {
    name: string;
    arguments?: Record<string, unknown>;
  }): Promise<McpCallResult>;
  close(): Promise<void>;
}

interface TestEnvironment {
  server: McpServer;
  client: TestClient;
  sandbox: InMemorySandboxStore;
  tickets: InMemoryTicketStore;
  runs: InMemoryRunStore;
  backend: ReadOnlyMcpBackend;
}

function structuredContent(result: McpCallResult): {
  summary: string;
  data: unknown;
} {
  const value = result.structuredContent;
  if (!value) {
    throw new Error('missing structuredContent');
  }
  return value as { summary: string; data: unknown };
}

function firstText(result: McpCallResult): string {
  const first = result.content[0];
  return first?.type === 'text' ? (first.text ?? '') : '';
}

describe('read-only MCP server', () => {
  let seedSandbox: SandboxState;

  beforeAll(async () => {
    const seed = await loadSandboxSeed(getDefaultSeedDir());
    seedSandbox = seed.sandbox;
  });

  async function createTestEnvironment(): Promise<TestEnvironment> {
    const seed = await loadSandboxSeed(getDefaultSeedDir());
    const sandbox = new InMemorySandboxStore(seed.sandbox);
    const tickets = new InMemoryTicketStore(seed.tickets);
    const runs = new InMemoryRunStore();
    await runs.save(
      RunTraceSchema.parse({
        schemaVersion: SCHEMA_VERSION,
        runId: 'run-mcp-test',
        ticketId: 'T-2001',
        promptVersion: 'bootstrap-v2',
        model: 'fake-llm-v1',
        usage: {
          source: 'fake',
          inputTokens: null,
          outputTokens: null,
          costUsd: null,
        },
        latencyMs: 1,
        startedAt: NOW,
        endedAt: NOW,
        events: [],
      }),
    );
    const context = { sandbox, tickets, runs };
    const server = createReadOnlyMcpServer(context);
    const [clientTransport, serverTransport] =
      InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    const rawClient = new Client({
      name: 'triageloop-test',
      version: '0.0.1',
    });
    await rawClient.connect(clientTransport);
    const client = rawClient as unknown as TestClient;
    return {
      server,
      client,
      sandbox,
      tickets,
      runs,
      backend: new ReadOnlyMcpBackend(context),
    };
  }

  it('lists only the seven read-only tools with readOnlyHint', async () => {
    const env = await createTestEnvironment();
    try {
      const result = await env.client.listTools();
      const names = result.tools.map((tool) => tool.name).sort();
      expect(names).toEqual([...READ_ONLY_MCP_TOOL_NAMES].sort());
      expect(names).toHaveLength(7);
      for (const tool of result.tools) {
        expect(tool.annotations?.readOnlyHint).toBe(true);
        expect(tool.annotations?.destructiveHint).toBe(false);
        expect(tool.inputSchema.type).toBe('object');
      }
      expect(Object.keys(MCP_INPUT_SCHEMAS).sort()).toEqual(
        [...READ_ONLY_MCP_TOOL_NAMES].sort(),
      );
    } finally {
      await env.client.close();
      await env.server.close();
    }
  });

  it('serves the four read-only agent tools and runtime queries', async () => {
    const env = await createTestEnvironment();
    try {
      const user = await env.client.callTool({
        name: 'get_user',
        arguments: { userId: 'U1008' },
      });
      expect(user.isError).not.toBe(true);
      expect(structuredContent(user).summary).toContain('U1008');
      expect(structuredContent(user).data).toMatchObject({
        found: true,
        user: {
          userId: 'U1008',
          accountStatus: 'locked',
          locked: true,
          permissions: ['git:read', 'jira:read'],
        },
      });

      const device = await env.client.callTool({
        name: 'get_device',
        arguments: { userId: 'U1005', deviceId: 'D-1005' },
      });
      expect(device.isError).not.toBe(true);
      expect(structuredContent(device).data).toMatchObject({
        found: true,
        device: {
          deviceId: 'D-1005',
          vpnClient: 'installed',
        },
      });

      const service = await env.client.callTool({
        name: 'check_service_status',
        arguments: { service: 'vpn' },
      });
      expect(service.isError).not.toBe(true);
      expect(structuredContent(service).data).toMatchObject({
        found: true,
        service: {
          service: 'vpn',
          status: 'operational',
        },
      });

      const history = await env.client.callTool({
        name: 'get_ticket_history',
        arguments: { userId: 'U1008', category: 'account_lock' },
      });
      expect(history.isError).not.toBe(true);
      const historyData = structuredContent(history).data as {
        items: unknown[];
      };
      expect(Array.isArray(historyData.items)).toBe(true);

      const list = await env.client.callTool({
        name: 'list_tickets',
        arguments: {},
      });
      expect(list.isError).not.toBe(true);
      expect(structuredContent(list).data).toMatchObject({ count: 6 });

      const ticket = await env.client.callTool({
        name: 'get_ticket',
        arguments: { ticketId: 'T-2001' },
      });
      expect(ticket.isError).not.toBe(true);
      expect(structuredContent(ticket).data).toMatchObject({
        id: 'T-2001',
      });

      const run = await env.client.callTool({
        name: 'get_run',
        arguments: { runId: 'run-mcp-test' },
      });
      expect(run.isError).not.toBe(true);
      expect(structuredContent(run).data).toMatchObject({
        runId: 'run-mcp-test',
        ticketId: 'T-2001',
      });
    } finally {
      await env.client.close();
      await env.server.close();
    }
  });

  it('returns tool errors for missing records and invalid args without crashing', async () => {
    const env = await createTestEnvironment();
    try {
      const missingTicket = await env.client.callTool({
        name: 'get_ticket',
        arguments: { ticketId: 'T-NOPE' },
      });
      expect(missingTicket.isError).toBe(true);
      expect(firstText(missingTicket)).toContain('Ticket not found: T-NOPE');

      const missingRun = await env.client.callTool({
        name: 'get_run',
        arguments: { runId: 'run-nope' },
      });
      expect(missingRun.isError).toBe(true);
      expect(firstText(missingRun)).toContain('Run not found: run-nope');

      const invalidDevice = await env.client.callTool({
        name: 'get_device',
        arguments: {},
      });
      expect(invalidDevice.isError).toBe(true);
      expect(firstText(invalidDevice)).toContain('INVALID_ARGS');

      const stillWorks = await env.client.callTool({
        name: 'get_user',
        arguments: { userId: 'U1005' },
      });
      expect(stillWorks.isError).not.toBe(true);
      expect(structuredContent(stillWorks).summary).toContain('U1005');
    } finally {
      await env.client.close();
      await env.server.close();
    }
  });

  it('rejects write tools and approvals without mutating stores', async () => {
    const env = await createTestEnvironment();
    try {
      const sandboxBefore = await env.sandbox.read();
      const ticketsBefore = await env.tickets.list();
      const writeCalls: Array<[string, Record<string, unknown>]> = [
        [
          'unlock_account',
          { userId: 'U1008', reason: 'bypass approval' },
        ],
        [
          'install_software',
          { userId: 'U1006', deviceId: 'D-1006', softwareId: 'SW-7ZIP' },
        ],
        [
          'grant_permission',
          {
            userId: 'U1009',
            system: 'finance',
            permission: 'read',
            justification: 'test',
          },
        ],
        ['update_ticket', { ticketId: 'T-2001', status: 'closed' }],
        ['escalate', { ticketId: 'T-2001', reason: 'test' }],
        ['decide_approval', { approvalId: 'APR-1', decision: 'approved' }],
      ];

      for (const [name, args] of writeCalls) {
        const outcome = await env.client
          .callTool({ name, arguments: args })
          .catch((error: unknown) =>
            error instanceof Error ? error : new Error(String(error)),
          );
        if (outcome instanceof Error) {
          expect(outcome.message).toMatch(/not found|unknown/i);
        } else {
          expect(outcome.isError).toBe(true);
        }
      }

      await expect(
        env.backend.invokeTool('unlock_account', {
          userId: 'U1008',
          reason: 'test',
        }),
      ).rejects.toThrow('read-only');

      expect(await env.sandbox.read()).toEqual(sandboxBefore);
      expect(await env.tickets.list()).toEqual(ticketsBefore);
    } finally {
      await env.client.close();
      await env.server.close();
    }
  });

  it('falls back to seed data read-only when runtime files are missing', async () => {
    const tempRoot = await mkdtemp(join(tmpdir(), 'triageloop-mcp-fallback-'));
    try {
      const runtimeDir = join(tempRoot, 'runtime');
      const context = await createDefaultMcpContext({
        runtimeDir,
        seedDir: getDefaultSeedDir(),
      });
      const sandbox = await context.sandbox.read();
      expect(sandbox).toEqual(seedSandbox);
      expect(await context.tickets.list()).toHaveLength(6);
      expect(existsSync(join(runtimeDir, 'sandbox.json'))).toBe(false);
      expect(existsSync(join(runtimeDir, 'tickets.json'))).toBe(false);
    } finally {
      await rm(tempRoot, { recursive: true, force: true });
    }
  });

  it('reads existing runtime files without writing them', async () => {
    const tempRoot = await mkdtemp(join(tmpdir(), 'triageloop-mcp-runtime-'));
    try {
      const runtimeDir = join(tempRoot, 'runtime');
      const seedDir = getDefaultSeedDir();
      await resetRuntimeData({ runtimeDir, seedDir });
      const context = await createDefaultMcpContext({
        runtimeDir,
        seedDir,
      });
      const tickets = await context.tickets.list();
      expect(tickets).toHaveLength(6);
      expect(
        await context.sandbox.read().then((state) => state.users.length),
      ).toBeGreaterThan(0);
      expect(existsSync(join(runtimeDir, 'sandbox.json'))).toBe(true);
    } finally {
      await rm(tempRoot, { recursive: true, force: true });
    }
  });

  it('reads SQLite runtime data read-only and falls back without creating a database', async () => {
    const tempRoot = await mkdtemp(join(tmpdir(), 'triageloop-mcp-sqlite-'));
    try {
      const runtimeDir = join(tempRoot, 'runtime');
      const seedDir = getDefaultSeedDir();
      await resetRuntimeData({ runtimeDir, seedDir });
      const sqliteSandbox = new SqliteSandboxStore({ runtimeDir, seedDir });
      const state = await sqliteSandbox.read();
      state.users = state.users.map((user) =>
        user.userId === 'U1008'
          ? { ...user, locked: false, accountStatus: 'active' as const }
          : user,
      );
      await sqliteSandbox.write(state);

      const context = await createDefaultMcpContext({
        runtimeDir,
        seedDir,
        runtimeStore: 'sqlite',
      });
      const user = (await context.sandbox.read()).users.find(
        (item) => item.userId === 'U1008',
      );
      expect(user?.locked).toBe(false);
      await expect(
        context.sandbox.write(await context.sandbox.read()),
      ).rejects.toThrow();

      const missingDir = join(tempRoot, 'missing-runtime');
      const fallback = await createDefaultMcpContext({
        runtimeDir: missingDir,
        seedDir,
        runtimeStore: 'sqlite',
      });
      expect(await fallback.sandbox.read()).toEqual(seedSandbox);
      expect(await fallback.tickets.list()).toHaveLength(6);
      expect(await fallback.runs.list()).toEqual([]);
      expect(existsSync(sqliteRuntimePath(missingDir))).toBe(false);
    } finally {
      await rm(tempRoot, { recursive: true, force: true });
    }
  });
});
