import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  SCHEMA_VERSION,
  type PausedRunSnapshot,
  type RetrievedEvidence,
} from '../contracts';
import {
  ApprovalService,
} from '../approvals';
import {
  InMemoryPausedRunStore,
  JsonApprovalStore,
  JsonPausedRunStore,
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
import type { PausedRunStore } from '../runs';
import {
  createBuiltinTools,
  ToolRegistry,
} from '../tools';
import {
  AgentResumeError,
  TicketAgent,
  type AgentRunResult,
} from './index';
import { formatEvidenceRef } from './citation-validator';

const NOW = '2026-12-17T02:00:00.000Z';

function scriptFor(options: {
  category: 'account_lock' | 'software_access';
  userId: string;
  deviceId: string;
  message: string;
  summary: string;
  tool: 'unlock_account' | 'install_software';
  args: Record<string, unknown>;
}): FakeLlmScript {
  return {
    triage: [
      {
        schemaVersion: SCHEMA_VERSION,
        category: options.category,
        priority: options.category === 'account_lock' ? 'P2' : 'P3',
        userId: options.userId,
        deviceId: options.deviceId,
        missingInfo: [],
        summary: options.message,
      },
    ],
    investigate: [
      {
        schemaVersion: SCHEMA_VERSION,
        type: 'finish',
        reason: 'evidence sufficient',
      },
    ],
    diagnose: [
      (request) => {
        const context = request.context as {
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
          proposedAction: {
            tool: options.tool,
            args: options.args,
            rationale: 'test rationale',
            risk: 'high',
          },
          outcome: 'resolve',
        };
      },
    ],
  };
}

const UNLOCK_SCRIPT = scriptFor({
  category: 'account_lock',
  userId: 'U1008',
  deviceId: 'D-1008',
  message: '账号被锁了，工号 U1008',
  summary: '核验通过，建议解锁 U1008。',
  tool: 'unlock_account',
  args: { userId: 'U1008', reason: 'identity verified' },
});

const INSTALL_SCRIPT = scriptFor({
  category: 'software_access',
  userId: 'U1006',
  deviceId: 'D-1006',
  message: '申请为工号 U1006 的设备 D-1006 安装软件 SW-7ZIP',
  summary: '建议安装 SW-7ZIP。',
  tool: 'install_software',
  args: { userId: 'U1006', deviceId: 'D-1006', softwareId: 'SW-7ZIP' },
});

class SkipFirstDeletePausedRunStore implements PausedRunStore {
  private skipNextDelete = true;

  constructor(private readonly inner: PausedRunStore) {}

  save(snapshot: PausedRunSnapshot): Promise<void> {
    return this.inner.save(snapshot);
  }

  get(runId: string): Promise<PausedRunSnapshot | undefined> {
    return this.inner.get(runId);
  }

  async delete(runId: string): Promise<void> {
    if (this.skipNextDelete) {
      this.skipNextDelete = false;
      return;
    }
    await this.inner.delete(runId);
  }

  list(): Promise<PausedRunSnapshot[]> {
    return this.inner.list();
  }

  reset(): Promise<void> {
    return this.inner.reset();
  }
}

interface AgentBundle {
  agent: TicketAgent;
  sandbox: JsonSandboxStore;
  tickets: JsonTicketStore;
  approvals: JsonApprovalStore;
  runs: JsonRunStore;
  pausedRuns: PausedRunStore;
  approvalService: ApprovalService;
}

describe('TicketAgent durable approvals and restart recovery', () => {
  let tempRoot: string;
  let runtimeDir: string;
  let seedDir: string;
  let docChunks: KnowledgeChunk[];
  let runCounter = 0;

  beforeAll(async () => {
    docChunks = await loadSandboxDocs(getDefaultDocsDir());
  });

  beforeEach(async () => {
    tempRoot = await mkdtemp(join(tmpdir(), 'triageloop-durable-'));
    runtimeDir = join(tempRoot, 'runtime');
    seedDir = getDefaultSeedDir();
    await resetRuntimeData({ runtimeDir, seedDir });
    runCounter = 0;
  });

  afterEach(async () => {
    await rm(tempRoot, { recursive: true, force: true });
  });

  function buildAgent(
    script: FakeLlmScript,
    options: { pausedRuns?: PausedRunStore } = {},
  ): AgentBundle {
    const sandbox = new JsonSandboxStore({ runtimeDir, seedDir });
    const tickets = new JsonTicketStore({ runtimeDir, seedDir });
    const approvals = new JsonApprovalStore({ runtimeDir });
    const runs = new JsonRunStore({ runtimeDir });
    const pausedRuns =
      options.pausedRuns ?? new JsonPausedRunStore({ runtimeDir });
    const tools = new ToolRegistry(
      createBuiltinTools({ sandbox, tickets }),
    );
    const now = () => new Date(NOW);
    const agent = new TicketAgent({
      llm: new FakeLlm(script),
      tools,
      tickets,
      approvals,
      runs,
      pausedRuns,
      retriever: new LexicalRetriever(docChunks),
      runIdFactory: () => `run-durable-${(runCounter += 1)}`,
      approvalIdFactory: () => 'APR-durable-1',
      now,
    });
    const approvalService = new ApprovalService({
      store: approvals,
      now,
      idFactory: () => 'APR-durable-created',
    });
    return {
      agent,
      sandbox,
      tickets,
      approvals,
      runs,
      pausedRuns,
      approvalService,
    };
  }

  it('recovers an approved run from disk with a new TicketAgent instance', async () => {
    const instanceA = buildAgent(UNLOCK_SCRIPT);
    const paused = await instanceA.agent.runTicket('T-2001');
    expect(paused.outcome).toBe('awaiting_approval');
    expect(paused.pendingApprovalId).toBe('APR-durable-1');

    const persistedSnapshot = await instanceA.pausedRuns.get(
      paused.runId,
    );
    expect(persistedSnapshot).toMatchObject({
      runId: paused.runId,
      ticketId: 'T-2001',
      approvalId: 'APR-durable-1',
      tool: 'unlock_account',
      args: { userId: 'U1008', reason: 'identity verified' },
    });

    await instanceA.approvalService.decide({
      approvalId: 'APR-durable-1',
      decision: 'approved',
      decidedBy: 'manager',
    });

    // New stores + new agent simulate a process restart.
    const instanceB = buildAgent({});
    const resumed = await instanceB.agent.resume(paused.runId);

    expect(resumed.outcome).toBe('resolved');
    expect(resumed.state).toBe('Closed');
    expect(
      (await instanceB.sandbox.read()).users.find(
        (user) => user.userId === 'U1008',
      )?.locked,
    ).toBe(false);
    expect((await instanceB.tickets.get('T-2001'))?.status).toBe('closed');
    expect(await instanceB.pausedRuns.get(paused.runId)).toBeUndefined();
    expect(await instanceB.pausedRuns.list()).toEqual([]);

    const actionEvents = resumed.trace.events.filter(
      (event) => event.type === 'action_executed',
    );
    expect(actionEvents).toHaveLength(1);
    expect(actionEvents[0].payload).toMatchObject({
      tool: 'unlock_account',
      approvalId: 'APR-durable-1',
      idempotencyKey: `${paused.runId}:APR-durable-1:unlock_account`,
    });
    expect(
      resumed.trace.events.filter(
        (event) => event.type === 'approval_decision',
      ),
    ).toHaveLength(1);
    expect(resumed.trace.events.map((event) => event.seq)).toEqual(
      resumed.trace.events.map((_, index) => index + 1),
    );
    expect(await instanceB.runs.get(paused.runId)).toEqual(resumed.trace);

    await expect(
      instanceB.agent.resume(paused.runId),
    ).rejects.toMatchObject({
      name: 'AgentResumeError',
      code: 'RUN_NOT_PAUSED',
    });
  });

  it('recovers a rejected run from disk and escalates without side effects', async () => {
    const instanceA = buildAgent(INSTALL_SCRIPT);
    const before = await instanceA.sandbox.read();
    const paused = await instanceA.agent.runTicket('T-2003');

    await instanceA.approvalService.decide({
      approvalId: 'APR-durable-1',
      decision: 'rejected',
      decidedBy: 'manager',
      reason: 'not allowed',
    });

    const instanceB = buildAgent({});
    const resumed = await instanceB.agent.resume(paused.runId);

    expect(resumed.outcome).toBe('escalate');
    expect(resumed.state).toBe('Escalated');
    expect(await instanceB.sandbox.read()).toEqual(before);
    expect((await instanceB.tickets.get('T-2003'))?.status).toBe(
      'escalated',
    );
    expect(await instanceB.pausedRuns.get(paused.runId)).toBeUndefined();
    const ticket = await instanceB.tickets.get('T-2003');
    expect(
      ticket?.notes.filter((note) => note.startsWith('Escalated:')),
    ).toHaveLength(1);
  });

  it('uses modified approval args after restart and verifies the modified action', async () => {
    const instanceA = buildAgent(INSTALL_SCRIPT);
    const paused = await instanceA.agent.runTicket('T-2003');
    const modifiedArgs = {
      userId: 'U1006',
      deviceId: 'D-1006',
      softwareId: 'SW-OTHER',
    };
    const decided = await instanceA.approvalService.decide({
      approvalId: 'APR-durable-1',
      decision: 'approved',
      decidedBy: 'manager',
      modifiedArgs,
    });
    expect(decided).toMatchObject({
      status: 'approved',
      args: modifiedArgs,
      modified: true,
    });

    const instanceB = buildAgent({});
    const resumed = await instanceB.agent.resume(paused.runId);

    expect(resumed.outcome).toBe('resolved');
    expect(resumed.state).toBe('Closed');
    const device = (await instanceB.sandbox.read()).devices.find(
      (item) => item.deviceId === 'D-1006',
    );
    expect(device?.installedSoftware).toContain('SW-OTHER');
    expect(device?.installedSoftware).not.toContain('SW-7ZIP');
    const action = resumed.trace.events.find(
      (event) => event.type === 'action_executed',
    );
    expect(action?.payload.args).toEqual(modifiedArgs);
    expect(action?.payload.idempotencyKey).toBe(
      `${paused.runId}:APR-durable-1:install_software`,
    );
    expect(await instanceB.pausedRuns.get(paused.runId)).toBeUndefined();
  });

  it('does not execute the action again when a terminal snapshot delete was skipped', async () => {
    const pausedStore = new SkipFirstDeletePausedRunStore(
      new InMemoryPausedRunStore(),
    );
    const instance = buildAgent(UNLOCK_SCRIPT, {
      pausedRuns: pausedStore,
    });
    const paused = await instance.agent.runTicket('T-2001');
    await instance.approvalService.decide({
      approvalId: 'APR-durable-1',
      decision: 'approved',
      decidedBy: 'manager',
    });

    const firstResume = await instance.agent.resume(paused.runId);
    expect(firstResume.outcome).toBe('resolved');
    // The first delete was intentionally skipped to simulate a crash right
    // after the terminal trace was persisted.
    expect(await pausedStore.get(paused.runId)).toBeDefined();

    const secondResume = await instance.agent.resume(paused.runId);
    expect(secondResume.outcome).toBe('resolved');
    expect(secondResume.state).toBe('Closed');
    expect(await pausedStore.get(paused.runId)).toBeUndefined();

    const actionEvents = secondResume.trace.events.filter(
      (event) => event.type === 'action_executed',
    );
    expect(actionEvents).toHaveLength(1);
    const closeCalls = secondResume.trace.events.filter(
      (event) =>
        event.type === 'tool_call' && event.payload.tool === 'update_ticket',
    );
    expect(closeCalls).toHaveLength(1);
    const ticket = await instance.tickets.get('T-2001');
    expect(ticket?.status).toBe('closed');
    expect(ticket?.notes).toHaveLength(1);
    expect(
      (await instance.sandbox.read()).users.find(
        (user) => user.userId === 'U1008',
      )?.locked,
    ).toBe(false);
    expect(secondResume.trace.events.map((event) => event.seq)).toEqual(
      secondResume.trace.events.map((_, index) => index + 1),
    );
  });

  it('allows only one concurrent resume to execute', async () => {
    const instance = buildAgent(UNLOCK_SCRIPT);
    const paused = await instance.agent.runTicket('T-2001');
    expect(paused.outcome).toBe('awaiting_approval');
    await instance.approvalService.decide({
      approvalId: 'APR-durable-1',
      decision: 'approved',
      decidedBy: 'manager',
    });

    const results = await Promise.allSettled([
      instance.agent.resume(paused.runId),
      instance.agent.resume(paused.runId),
    ]);
    const fulfilled = results.filter(
      (result): result is PromiseFulfilledResult<AgentRunResult> =>
        result.status === 'fulfilled',
    );
    const rejected = results.filter(
      (result): result is PromiseRejectedResult =>
        result.status === 'rejected',
    );
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(rejected[0]?.reason).toMatchObject({
      name: 'AgentResumeError',
      code: 'RUN_NOT_PAUSED',
    });
    const resumed = fulfilled[0]?.value;
    expect(resumed?.outcome).toBe('resolved');
    expect(resumed?.state).toBe('Closed');
    expect(await instance.pausedRuns.get(paused.runId)).toBeUndefined();
    expect(
      (await instance.sandbox.read()).users.find(
        (user) => user.userId === 'U1008',
      )?.locked,
    ).toBe(false);
    expect(
      resumed?.trace.events.filter(
        (event) => event.type === 'action_executed',
      ),
    ).toHaveLength(1);
  });

  it('persists snapshots to paused-runs.json and reports missing snapshots as RUN_NOT_PAUSED', async () => {
    const instance = buildAgent(UNLOCK_SCRIPT);
    const paused = await instance.agent.runTicket('T-2001');
    const fileStore = new JsonPausedRunStore({ runtimeDir });
    expect((await fileStore.list()).map((item) => item.runId)).toEqual([
      paused.runId,
    ]);

    const another = buildAgent({});
    await expect(another.agent.resume('run-missing')).rejects.toBeInstanceOf(
      AgentResumeError,
    );
  });
});
