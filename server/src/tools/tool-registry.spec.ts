import { z } from 'zod';
import {
  AGENT_TOOL_NAMES,
  HIGH_RISK_TOOL_NAMES,
  READ_ONLY_TOOL_NAMES,
  SCHEMA_VERSION,
  type ApprovalRequest,
  type ToolResult,
} from '../contracts';
import {
  InMemorySandboxStore,
  InMemoryTicketStore,
  getDefaultSeedDir,
  loadSandboxSeed,
  type LoadedSandboxSeed,
} from '../infra';
import { defineTool } from './agent-tool';
import { createBuiltinTools } from './builtin';
import { ToolRegistry } from './tool-registry';

const NOW = '2026-12-17T02:00:00.000Z';

function approved(
  tool: string,
  args: Record<string, unknown>,
): ApprovalRequest {
  return {
    schemaVersion: SCHEMA_VERSION,
    id: `APR-${tool}`,
    runId: 'run-tools',
    ticketId: 'T-2001',
    tool,
    args,
    summary: `Approve ${tool}`,
    risk: 'high',
    status: 'approved',
    requestedAt: NOW,
    decidedBy: 'manager',
    decidedAt: NOW,
  };
}

function dataOf<T>(result: ToolResult): T {
  return result.data as T;
}

describe('built-in mock tools and ToolRegistry', () => {
  let seed: LoadedSandboxSeed;
  let sandbox: InMemorySandboxStore;
  let tickets: InMemoryTicketStore;
  let registry: ToolRegistry;

  beforeAll(async () => {
    seed = await loadSandboxSeed(getDefaultSeedDir());
  });

  beforeEach(() => {
    sandbox = new InMemorySandboxStore(seed.sandbox);
    tickets = new InMemoryTicketStore(seed.tickets);
    registry = new ToolRegistry(createBuiltinTools({ sandbox, tickets }));
  });

  it('exposes 7 agent tools and only 4 read-only tools in Investigate', () => {
    expect(registry.list()).toHaveLength(9);
    expect(registry.listAgentTools().map((tool) => tool.name)).toEqual([
      ...AGENT_TOOL_NAMES,
    ]);
    expect(registry.listForPhase('Investigate').map((tool) => tool.name)).toEqual(
      [...READ_ONLY_TOOL_NAMES],
    );
    expect(registry.listForPhase('Verify').map((tool) => tool.name)).toEqual([
      ...READ_ONLY_TOOL_NAMES,
    ]);
    expect(registry.listForPhase('Act')).toEqual([]);
    for (const name of ['update_ticket', 'escalate']) {
      expect(registry.get(name)?.modelVisible).toBe(false);
    }
  });

  it('enforces registration invariants', () => {
    const unlock = registry.get('unlock_account');
    const update = registry.get('update_ticket');
    expect(unlock).toBeDefined();
    expect(update).toBeDefined();
    if (!unlock || !update) {
      return;
    }
    expect(() => new ToolRegistry([unlock, unlock])).toThrow(
      'Tool already registered',
    );
    expect(
      () =>
        new ToolRegistry([
          { ...unlock, name: 'bad_high_risk', requiresApproval: false },
        ]),
    ).toThrow('High-risk tool must require approval');
    expect(
      () =>
        new ToolRegistry([
          { ...update, name: 'bad_lifecycle', modelVisible: true },
        ]),
    ).toThrow('Lifecycle tool must not be model-visible');
  });

  it('runs every read-only tool successfully', async () => {
    const user = await registry.invoke(
      'get_user',
      { userId: 'U1008' },
      { phase: 'Investigate' },
    );
    expect(user.ok).toBe(true);
    expect(user.summary).toContain('locked=true');
    expect(dataOf<{ found: boolean }>(user).found).toBe(true);

    const device = await registry.invoke(
      'get_device',
      { userId: 'U1005' },
      { phase: 'Investigate' },
    );
    expect(device.ok).toBe(true);
    expect(device.summary).toContain('vpnClient=installed');
    expect(dataOf<{ device: { deviceId: string } }>(device).device.deviceId).toBe(
      'D-1005',
    );

    const history = await registry.invoke(
      'get_ticket_history',
      { userId: 'U1008' },
      { phase: 'Investigate' },
    );
    expect(history.ok).toBe(true);
    expect(history.summary).toContain('HT-3001');

    const service = await registry.invoke(
      'check_service_status',
      { service: 'vpn' },
      { phase: 'Investigate' },
    );
    expect(service.ok).toBe(true);
    expect(service.summary).toContain('status=operational');
  });

  it('rejects invalid arguments for every tool', async () => {
    for (const tool of registry.list()) {
      const result = await registry.invoke(tool.name, {}, { phase: 'lifecycle' });
      expect(result.ok).toBe(false);
      expect(result.errorCode).toBe('INVALID_ARGS');
    }
  });

  it('rejects unknown tools and tools used in the wrong phase', async () => {
    const unknown = await registry.invoke(
      'drop_database',
      {},
      { phase: 'Investigate' },
    );
    expect(unknown.ok).toBe(false);
    expect(unknown.errorCode).toBe('UNKNOWN_TOOL');

    const writeInInvestigate = await registry.invoke(
      'unlock_account',
      { userId: 'U1008', reason: 'test' },
      { phase: 'Investigate' },
    );
    expect(writeInInvestigate.ok).toBe(false);
    expect(writeInInvestigate.errorCode).toBe('FORBIDDEN_IN_PHASE');
    const state = await sandbox.read();
    expect(state.users.find((user) => user.userId === 'U1008')?.locked).toBe(
      true,
    );

    const writeInLifecycle = await registry.invoke(
      'unlock_account',
      { userId: 'U1008', reason: 'test' },
      { phase: 'lifecycle' },
    );
    expect(writeInLifecycle.errorCode).toBe('FORBIDDEN_IN_PHASE');

    const lifecycleInInvestigate = await registry.invoke(
      'update_ticket',
      { ticketId: 'T-2001', status: 'closed' },
      { phase: 'Investigate' },
    );
    expect(lifecycleInInvestigate.errorCode).toBe('FORBIDDEN_IN_PHASE');

    const readInAct = await registry.invoke(
      'get_user',
      { userId: 'U1008' },
      { phase: 'Act' },
    );
    expect(readInAct.errorCode).toBe('FORBIDDEN_IN_PHASE');
  });

  it('rejects all high-risk tools without approval and leaves sandbox unchanged', async () => {
    const before = await sandbox.read();
    const cases = [
      {
        tool: 'unlock_account',
        args: { userId: 'U1008', reason: 'locked out' },
      },
      {
        tool: 'install_software',
        args: { userId: 'U1006', deviceId: 'D-1006', softwareId: 'SW-7ZIP' },
      },
      {
        tool: 'grant_permission',
        args: {
          userId: 'U1009',
          system: 'finance',
          permission: 'read',
          justification: 'needs report',
        },
      },
    ] as const;

    for (const item of cases) {
      const result = await registry.invoke(item.tool, item.args, {
        phase: 'Act',
      });
      expect(result.ok).toBe(false);
      expect(result.errorCode).toBe('APPROVAL_REQUIRED');
    }

    expect(await sandbox.read()).toEqual(before);
  });

  it('rejects approvals that do not match the tool or arguments', async () => {
    const args = { userId: 'U1008', reason: 'locked out' };
    const wrongTool = await registry.invoke('unlock_account', args, {
      phase: 'Act',
      approval: approved('install_software', args),
    });
    expect(wrongTool.errorCode).toBe('APPROVAL_MISMATCH');

    const wrongArgs = await registry.invoke('unlock_account', args, {
      phase: 'Act',
      approval: approved('unlock_account', { ...args, reason: 'other' }),
    });
    expect(wrongArgs.errorCode).toBe('APPROVAL_MISMATCH');
  });

  it('executes approved high-risk tools and mutates sandbox state', async () => {
    const unlockArgs = { userId: 'U1008', reason: 'verified identity' };
    const unlocked = await registry.invoke('unlock_account', unlockArgs, {
      phase: 'Act',
      approval: approved('unlock_account', unlockArgs),
    });
    expect(unlocked.ok).toBe(true);
    expect(unlocked.approvalId).toBe('APR-unlock_account');
    const afterUnlock = await sandbox.read();
    const user = afterUnlock.users.find((item) => item.userId === 'U1008');
    expect(user?.locked).toBe(false);
    expect(user?.accountStatus).toBe('active');

    const installArgs = {
      userId: 'U1006',
      deviceId: 'D-1006',
      softwareId: 'SW-7ZIP',
    };
    const installed = await registry.invoke('install_software', installArgs, {
      phase: 'Act',
      approval: approved('install_software', installArgs),
    });
    expect(installed.ok).toBe(true);
    const afterInstall = await sandbox.read();
    expect(
      afterInstall.devices.find((item) => item.deviceId === 'D-1006')
        ?.installedSoftware,
    ).toContain('SW-7ZIP');

    const grantArgs = {
      userId: 'U1009',
      system: 'finance',
      permission: 'read',
      justification: 'needs report access',
    };
    const granted = await registry.invoke('grant_permission', grantArgs, {
      phase: 'Act',
      approval: approved('grant_permission', grantArgs),
    });
    expect(granted.ok).toBe(true);
    const afterGrant = await sandbox.read();
    expect(
      afterGrant.users.find((item) => item.userId === 'U1009')?.permissions,
    ).toContain('finance:read');
  });

  it('reports execution failures safely', async () => {
    const args = {
      userId: 'U1006',
      deviceId: 'D-1005',
      softwareId: 'SW-7ZIP',
    };
    const result = await registry.invoke('install_software', args, {
      phase: 'Act',
      approval: approved('install_software', args),
    });
    expect(result.ok).toBe(false);
    expect(result.errorCode).toBe('EXECUTION_FAILED');
    expect(result.summary).toBe('Tool install_software failed');

    const disabledArgs = { userId: 'U1010', reason: 'locked' };
    const disabledUnlock = await registry.invoke('unlock_account', disabledArgs, {
      phase: 'Act',
      approval: approved('unlock_account', disabledArgs),
    });
    expect(disabledUnlock.ok).toBe(false);
    expect(disabledUnlock.errorCode).toBe('EXECUTION_FAILED');
    const after = await sandbox.read();
    const disabledUser = after.users.find((user) => user.userId === 'U1010');
    expect(disabledUser?.locked).toBe(true);
    expect(disabledUser?.accountStatus).toBe('disabled');
  });

  it('runs the lifecycle operations in the lifecycle phase only', async () => {
    const updated = await registry.invoke(
      'update_ticket',
      { ticketId: 'T-2001', status: 'closed', note: 'Resolved in test' },
      { phase: 'lifecycle' },
    );
    expect(updated.ok).toBe(true);
    const closed = await tickets.get('T-2001');
    expect(closed?.status).toBe('closed');
    expect(closed?.notes).toEqual(['Resolved in test']);

    const escalated = await registry.invoke(
      'escalate',
      { ticketId: 'T-2001', reason: 'Needs human review' },
      { phase: 'lifecycle' },
    );
    expect(escalated.ok).toBe(true);
    const ticket = await tickets.get('T-2001');
    expect(ticket?.status).toBe('escalated');
    expect(ticket?.notes).toContain('Escalated: Needs human review');
  });

  it('keeps repeated calls with the same idempotency key side-effect safe', async () => {
    const installArgs = {
      userId: 'U1006',
      deviceId: 'D-1006',
      softwareId: 'SW-7ZIP',
    };
    const installApproval = approved('install_software', installArgs);
    const firstInstall = await registry.invoke(
      'install_software',
      installArgs,
      {
        phase: 'Act',
        approval: installApproval,
        idempotencyKey: 'run-1:APR-install:install_software',
      },
    );
    const secondInstall = await registry.invoke(
      'install_software',
      installArgs,
      {
        phase: 'Act',
        approval: installApproval,
        idempotencyKey: 'run-1:APR-install:install_software',
      },
    );
    expect(firstInstall.ok).toBe(true);
    expect(secondInstall.ok).toBe(true);
    expect(firstInstall.idempotencyKey).toBe(
      'run-1:APR-install:install_software',
    );
    expect(
      dataOf<{ alreadyInstalled: boolean }>(secondInstall).alreadyInstalled,
    ).toBe(true);
    expect(secondInstall.idempotencyKey).toBe(
      'run-1:APR-install:install_software',
    );
    const afterInstall = await sandbox.read();
    expect(
      afterInstall.devices
        .find((device) => device.deviceId === 'D-1006')
        ?.installedSoftware.filter((item) => item === 'SW-7ZIP'),
    ).toEqual(['SW-7ZIP']);

    const grantArgs = {
      userId: 'U1009',
      system: 'finance',
      permission: 'read',
      justification: 'needs report',
    };
    const grantApproval = approved('grant_permission', grantArgs);
    await registry.invoke('grant_permission', grantArgs, {
      phase: 'Act',
      approval: grantApproval,
      idempotencyKey: 'run-1:APR-grant:grant_permission',
    });
    const secondGrant = await registry.invoke('grant_permission', grantArgs, {
      phase: 'Act',
      approval: grantApproval,
      idempotencyKey: 'run-1:APR-grant:grant_permission',
    });
    expect(
      dataOf<{ alreadyGranted: boolean }>(secondGrant).alreadyGranted,
    ).toBe(true);
    const afterGrant = await sandbox.read();
    expect(
      afterGrant.users
        .find((user) => user.userId === 'U1009')
        ?.permissions.filter((item) => item === 'finance:read'),
    ).toEqual(['finance:read']);

    await registry.invoke(
      'update_ticket',
      { ticketId: 'T-2001', status: 'closed', note: 'Resolved' },
      { phase: 'lifecycle' },
    );
    await registry.invoke(
      'update_ticket',
      { ticketId: 'T-2001', status: 'closed', note: 'Resolved' },
      { phase: 'lifecycle' },
    );
    await registry.invoke(
      'escalate',
      { ticketId: 'T-2001', reason: 'Needs human review' },
      { phase: 'lifecycle' },
    );
    await registry.invoke(
      'escalate',
      { ticketId: 'T-2001', reason: 'Needs human review' },
      { phase: 'lifecycle' },
    );
    const ticket = await tickets.get('T-2001');
    expect(ticket?.status).toBe('escalated');
    expect(
      ticket?.notes.filter((note) => note === 'Resolved'),
    ).toHaveLength(1);
    expect(
      ticket?.notes.filter(
        (note) => note === 'Escalated: Needs human review',
      ),
    ).toHaveLength(1);
  });

  it('high-risk tools are flagged as requiring approval', () => {
    for (const name of HIGH_RISK_TOOL_NAMES) {
      const tool = registry.get(name);
      expect(tool?.risk).toBe('high');
      expect(tool?.requiresApproval).toBe(true);
    }
  });

  it('supports registering a new tool without changing the registry', async () => {
    const echo = defineTool({
      name: 'echo',
      description: 'Echo a value',
      kind: 'read',
      risk: 'low',
      requiresApproval: false,
      modelVisible: true,
      argsSchema: z.object({ value: z.string().min(1) }),
      async execute(args) {
        return { summary: `echo:${args.value}` };
      },
    });
    registry.register(echo);
    const result = await registry.invoke(
      'echo',
      { value: 'hello' },
      { phase: 'Investigate' },
    );
    expect(result.ok).toBe(true);
    expect(result.summary).toBe('echo:hello');
  });
});
