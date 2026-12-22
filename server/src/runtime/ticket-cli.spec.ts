import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  SCHEMA_VERSION,
  type RetrievedEvidence,
} from '../contracts';
import {
  ApprovalService,
} from '../approvals';
import {
  formatEvidenceRef,
} from '../agent/citation-validator';
import { TicketAgent } from '../agent/ticket-agent';
import {
  InMemoryPausedRunStore,
  JsonApprovalStore,
  JsonRunStore,
  JsonSandboxStore,
  JsonTicketStore,
  getDefaultDocsDir,
  getDefaultSeedDir,
  loadSandboxDocs,
  resetRuntimeData,
} from '../infra';
import {
  FakeLlm,
  type FakeLlmScript,
} from '../llm';
import {
  LexicalRetriever,
  type KnowledgeChunk,
} from '../rag';
import {
  createBuiltinTools,
  ToolRegistry,
} from '../tools';
import {
  TicketRuntimeService,
} from './ticket-runtime-service';
import {
  parseTicketCliArgs,
  runTicketCli,
} from './ticket-cli';

const NOW = '2026-12-17T02:00:00.000Z';

function triage(
  category: 'account_lock' | 'vpn_issue' | 'software_access',
  userId: string,
  deviceId: string,
  message: string,
) {
  return {
    schemaVersion: SCHEMA_VERSION,
    category,
    priority: category === 'account_lock' ? 'P2' : 'P3',
    userId,
    deviceId,
    missingInfo: [],
    summary: message,
  };
}

function diagnoseStep(options: {
  summary: string;
  tool?: string;
  args?: Record<string, unknown>;
}) {
  return (llmRequest: { context: unknown }) => {
    const context = llmRequest.context as {
      retrievedEvidence: RetrievedEvidence[];
    };
    const cited = context.retrievedEvidence[0];
    if (!cited) {
      throw new Error('expected retrieved evidence');
    }
    return {
      schemaVersion: SCHEMA_VERSION,
      summary: options.summary,
      rootCause: 'test root cause',
      evidenceRefs: [formatEvidenceRef(cited)],
      ...(options.tool
        ? {
            proposedAction: {
              tool: options.tool,
              args: options.args ?? {},
              rationale: 'test rationale',
              risk: 'high',
            },
          }
        : {}),
      outcome: 'resolve',
    };
  };
}

function scriptFor(
  category: 'account_lock' | 'vpn_issue' | 'software_access',
  userId: string,
  deviceId: string,
  message: string,
  diagnose: (llmRequest: { context: unknown }) => unknown,
): FakeLlmScript {
  return {
    triage: [triage(category, userId, deviceId, message)],
    investigate: [
      {
        schemaVersion: SCHEMA_VERSION,
        type: 'finish',
        reason: 'evidence sufficient',
      },
    ],
    diagnose: [diagnose],
  };
}

describe('run-ticket CLI', () => {
  let docChunks: KnowledgeChunk[];
  let tempRoots: string[] = [];

  beforeAll(async () => {
    docChunks = await loadSandboxDocs(getDefaultDocsDir());
  });

  afterEach(async () => {
    for (const tempRoot of tempRoots) {
      await rm(tempRoot, { recursive: true, force: true });
    }
    tempRoots = [];
  });

  async function createRuntime(script: FakeLlmScript) {
    const tempRoot = await mkdtemp(join(tmpdir(), 'triageloop-cli-'));
    tempRoots.push(tempRoot);
    const runtimeDir = join(tempRoot, 'runtime');
    const seedDir = getDefaultSeedDir();
    await resetRuntimeData({ runtimeDir, seedDir });
    const sandbox = new JsonSandboxStore({ runtimeDir, seedDir });
    const tickets = new JsonTicketStore({ runtimeDir, seedDir });
    const approvals = new JsonApprovalStore({ runtimeDir });
    const runs = new JsonRunStore({ runtimeDir });
    const tools = new ToolRegistry(
      createBuiltinTools({ sandbox, tickets }),
    );
    const retriever = new LexicalRetriever(docChunks);
    const now = () => new Date(NOW);
    let runCounter = 0;
    const agent = new TicketAgent({
      llm: new FakeLlm(script),
      tools,
      tickets,
      approvals,
      runs,
      pausedRuns: new InMemoryPausedRunStore(),
      retriever,
      runIdFactory: () => `run-cli-${(runCounter += 1)}`,
      approvalIdFactory: () => 'APR-cli-1',
      now,
    });
    const approvalService = new ApprovalService({
      store: approvals,
      now,
      idFactory: () => 'APR-cli-created',
    });
    const service = new TicketRuntimeService({
      tickets,
      approvals,
      runs,
      agent,
      approvalService,
      now,
      idFactory: () => 'ticket-fixed-1',
    });
    return { service, sandbox, tickets };
  }

  it('parses CLI options and validates mutually exclusive inputs', () => {
    expect(parseTicketCliArgs(['--ticket', 'T-2002'])).toMatchObject({
      ticketId: 'T-2002',
      decision: 'rejected',
      decidedBy: 'cli-operator',
      json: false,
    });
    expect(
      parseTicketCliArgs([
        '--message',
        'VPN 连不上',
        '--user',
        'U1005',
        '--decision',
        'approve',
        '--json',
      ]),
    ).toMatchObject({
      createTicket: {
        message: 'VPN 连不上',
        userId: 'U1005',
      },
      decision: 'approved',
      json: true,
    });
    expect(() => parseTicketCliArgs([])).toThrow(
      'Provide exactly one of --ticket or --message',
    );
    expect(() =>
      parseTicketCliArgs(['--ticket', 'T-1', '--message', 'x']),
    ).toThrow('Provide exactly one of --ticket or --message');
    expect(() =>
      parseTicketCliArgs(['--ticket', 'T-1', '--decision', 'maybe']),
    ).toThrow('Invalid --decision value');
    expect(() =>
      parseTicketCliArgs(['--ticket', 'T-1', '--channel', 'fax']),
    ).toThrow('Invalid channel value');
  });

  it('runs a VPN ticket without approval', async () => {
    const { service } = await createRuntime(
      scriptFor(
        'vpn_issue',
        'U1005',
        'D-1005',
        'VPN 连不上，工号 U1005，设备 D-1005',
        diagnoseStep({ summary: 'VPN 正常，重连即可。' }),
      ),
    );
    const lines: string[] = [];

    const outcome = await runTicketCli(['--ticket', 'T-2002'], {
      createRuntime: async () => service,
      stdout: (line) => lines.push(line),
    });

    expect(outcome.exitCode).toBe(0);
    expect(outcome.result.outcome).toBe('resolved');
    expect(outcome.result.state).toBe('Closed');
    expect(outcome.approval).toBeNull();
    expect(lines.join('\n')).toContain('ticket=T-2002');
    expect(lines.join('\n')).toContain('state=Closed outcome=resolved');
  });

  it('approves a high-risk unlock ticket when --decision approve is passed', async () => {
    const { service, sandbox } = await createRuntime(
      scriptFor(
        'account_lock',
        'U1008',
        'D-1008',
        '账号被锁了，工号 U1008',
        diagnoseStep({
          summary: '核验通过，建议解锁 U1008。',
          tool: 'unlock_account',
          args: { userId: 'U1008', reason: 'identity verified' },
        }),
      ),
    );
    const lines: string[] = [];

    const outcome = await runTicketCli(
      [
        '--ticket',
        'T-2001',
        '--decision',
        'approve',
        '--decided-by',
        'manager',
        '--reason',
        'verified',
      ],
      {
        createRuntime: async () => service,
        stdout: (line) => lines.push(line),
      },
    );

    expect(outcome.result.outcome).toBe('resolved');
    expect(outcome.result.state).toBe('Closed');
    expect(outcome.approval?.status).toBe('approved');
    expect(outcome.approval?.decidedBy).toBe('manager');
    expect(
      (await sandbox.read()).users.find((user) => user.userId === 'U1008')
        ?.locked,
    ).toBe(false);
    expect(lines.join('\n')).toContain('approval=approved');
  });

  it('defaults to rejecting high-risk actions and leaves sandbox unchanged', async () => {
    const { service, sandbox } = await createRuntime(
      scriptFor(
        'software_access',
        'U1006',
        'D-1006',
        '申请为工号 U1006 的设备 D-1006 安装软件 SW-7ZIP',
        diagnoseStep({
          summary: '建议安装 SW-7ZIP。',
          tool: 'install_software',
          args: {
            userId: 'U1006',
            deviceId: 'D-1006',
            softwareId: 'SW-7ZIP',
          },
        }),
      ),
    );
    const before = await sandbox.read();

    const outcome = await runTicketCli(['--ticket', 'T-2003'], {
      createRuntime: async () => service,
      stdout: () => undefined,
    });

    expect(outcome.result.outcome).toBe('escalate');
    expect(outcome.result.state).toBe('Escalated');
    expect(outcome.approval?.status).toBe('rejected');
    expect(await sandbox.read()).toEqual(before);
  });

  it('supports approving with --modified-args', async () => {
    const { service, sandbox } = await createRuntime(
      scriptFor(
        'software_access',
        'U1006',
        'D-1006',
        '申请为工号 U1006 的设备 D-1006 安装软件 SW-7ZIP',
        diagnoseStep({
          summary: '建议安装 SW-7ZIP。',
          tool: 'install_software',
          args: {
            userId: 'U1006',
            deviceId: 'D-1006',
            softwareId: 'SW-7ZIP',
          },
        }),
      ),
    );
    const modifiedArgs = {
      userId: 'U1006',
      deviceId: 'D-1006',
      softwareId: 'SW-OTHER',
    };

    const outcome = await runTicketCli(
      [
        '--ticket',
        'T-2003',
        '--decision',
        'approve',
        '--modified-args',
        JSON.stringify(modifiedArgs),
      ],
      {
        createRuntime: async () => service,
        stdout: () => undefined,
      },
    );

    expect(outcome.result.outcome).toBe('resolved');
    expect(outcome.approval).toMatchObject({
      status: 'approved',
      args: modifiedArgs,
      originalArgs: {
        userId: 'U1006',
        deviceId: 'D-1006',
        softwareId: 'SW-7ZIP',
      },
      modified: true,
    });
    const device = (await sandbox.read()).devices.find(
      (item) => item.deviceId === 'D-1006',
    );
    expect(device?.installedSoftware).toContain('SW-OTHER');
    expect(device?.installedSoftware).not.toContain('SW-7ZIP');
  });

  it('creates a ticket from --message and supports --json output', async () => {
    const { service, tickets } = await createRuntime(
      scriptFor(
        'vpn_issue',
        'U1005',
        'D-1005',
        'VPN 连不上，工号 U1005，设备 D-1005',
        diagnoseStep({ summary: 'VPN 正常，重连即可。' }),
      ),
    );
    const lines: string[] = [];

    const outcome = await runTicketCli(
      [
        '--message',
        'VPN 连不上，工号 U1005，设备 D-1005',
        '--user',
        'U1005',
        '--device',
        'D-1005',
        '--json',
      ],
      {
        createRuntime: async () => service,
        stdout: (line) => lines.push(line),
      },
    );

    expect(outcome.ticketId).toBe('T-TICKET-F');
    expect(outcome.result.outcome).toBe('resolved');
    expect((await tickets.get('T-TICKET-F'))?.status).toBe('closed');
    const parsed = JSON.parse(lines.join('\n')) as {
      ticketId: string;
      state: string;
      outcome: string;
      trace: { events: unknown[] };
    };
    expect(parsed).toMatchObject({
      ticketId: 'T-TICKET-F',
      state: 'Closed',
      outcome: 'resolved',
    });
    expect(parsed.trace.events.length).toBeGreaterThan(0);
  });
});
