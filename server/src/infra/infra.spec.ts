import {
  access,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  SCHEMA_VERSION,
  type ApprovalRequest,
  type PausedRunSnapshot,
  type RunTrace,
  type Ticket,
} from '../contracts';
import {
  InMemoryApprovalStore,
  InMemoryPausedRunStore,
  InMemoryRunStore,
  InMemorySandboxStore,
  InMemoryTicketStore,
  JsonApprovalStore,
  JsonPausedRunStore,
  JsonRunStore,
  JsonSandboxStore,
  JsonTicketStore,
  JsonFileError,
  getDefaultSeedDir,
  loadSandboxSeed,
  readJsonFile,
  readOptionalJsonFile,
  resetRuntimeData,
  writeJsonFileAtomic,
  type LoadedSandboxSeed,
} from './index';

const NOW = '2026-12-17T02:00:00.000Z';

function makeTrace(runId: string): RunTrace {
  return {
    schemaVersion: SCHEMA_VERSION,
    runId,
    ticketId: 'T-2001',
    promptVersion: 'bootstrap-v1',
    model: 'fake-llm-v1',
    usage: {
      source: 'fake',
      inputTokens: null,
      outputTokens: null,
      costUsd: null,
    },
    latencyMs: 3,
    startedAt: NOW,
    events: [
      {
        schemaVersion: SCHEMA_VERSION,
        seq: 1,
        at: NOW,
        type: 'state_transition',
        state: 'Triage',
        payload: { from: null, to: 'Triage' },
      },
    ],
  };
}

function makeApproval(overrides: Partial<ApprovalRequest> = {}): ApprovalRequest {
  return {
    schemaVersion: SCHEMA_VERSION,
    id: 'APR-1',
    runId: 'run-1',
    ticketId: 'T-2001',
    tool: 'unlock_account',
    args: { userId: 'U1008', reason: 'locked out' },
    summary: 'Unlock U1008',
    risk: 'high',
    status: 'pending',
    requestedAt: NOW,
    ...overrides,
  };
}

function makePausedSnapshot(runId: string): PausedRunSnapshot {
  return {
    schemaVersion: SCHEMA_VERSION,
    runId,
    ticketId: 'T-2001',
    approvalId: 'APR-1',
    tool: 'unlock_account',
    args: { userId: 'U1008', reason: 'locked out' },
    diagnosis: {
      schemaVersion: SCHEMA_VERSION,
      summary: 'Unlock verified user',
      rootCause: 'Locked account',
      evidenceRefs: ['RB-ACC-001#c1'],
      outcome: 'resolve',
    },
    trace: makeTrace(runId),
    pausedAt: NOW,
  };
}

describe('infra adapters and reset semantics', () => {
  let seed: LoadedSandboxSeed;
  let tempRoot: string;
  let runtimeDir: string;
  let seedDir: string;

  beforeAll(async () => {
    seed = await loadSandboxSeed(getDefaultSeedDir());
  });

  beforeEach(async () => {
    tempRoot = await mkdtemp(join(tmpdir(), 'triageloop-infra-'));
    runtimeDir = join(tempRoot, 'runtime');
    seedDir = getDefaultSeedDir();
    await resetRuntimeData({ runtimeDir, seedDir });
  });

  afterEach(async () => {
    await rm(tempRoot, { recursive: true, force: true });
  });

  it('loads all sandbox seed entities', () => {
    expect(seed.sandbox.users).toHaveLength(10);
    expect(seed.sandbox.devices).toHaveLength(10);
    expect(seed.sandbox.services).toHaveLength(3);
    expect(seed.sandbox.history).toHaveLength(6);
    expect(seed.tickets).toHaveLength(6);
  });

  it('make reset idempotent and preserve or clear traces as specified', async () => {
    const runtimeFiles = [
      'sandbox.json',
      'tickets.json',
      'approvals.json',
      'paused-runs.json',
    ].map((name) => join(runtimeDir, name));
    const first = await Promise.all(
      runtimeFiles.map((file) => readFile(file, 'utf8')),
    );

    const runStore = new JsonRunStore({ runtimeDir });
    await runStore.save(makeTrace('run-keep'));

    const ticketStore = new JsonTicketStore({ runtimeDir, seedDir });
    const seedTicket = await ticketStore.get('T-2001');
    expect(seedTicket?.status).toBe('new');
    if (seedTicket) {
      const modified: Ticket = {
        ...seedTicket,
        status: 'closed',
        notes: ['changed'],
        updatedAt: NOW,
      };
      await ticketStore.save(modified);
    }

    await resetRuntimeData({ runtimeDir, seedDir });
    const second = await Promise.all(
      runtimeFiles.map((file) => readFile(file, 'utf8')),
    );
    expect(second).toEqual(first);
    expect(await runStore.get('run-keep')).toBeDefined();
    expect((await ticketStore.get('T-2001'))?.status).toBe('new');

    await resetRuntimeData({ runtimeDir, seedDir, all: true });
    expect(await runStore.get('run-keep')).toBeUndefined();
    expect((await ticketStore.get('T-2001'))?.status).toBe('new');
  });

  it('round-trips sandbox and ticket JSON stores with reset', async () => {
    const sandboxStore = new JsonSandboxStore({ runtimeDir, seedDir });
    const initial = await sandboxStore.read();
    expect(initial.schemaVersion).toBe(1);
    expect(initial.users.find((user) => user.userId === 'U1008')?.locked).toBe(
      true,
    );

    initial.users = initial.users.map((user) =>
      user.userId === 'U1008'
        ? { ...user, locked: false, accountStatus: 'active' as const }
        : user,
    );
    await sandboxStore.write(initial);

    const reopenedSandbox = new JsonSandboxStore({ runtimeDir, seedDir });
    expect(
      (await reopenedSandbox.read()).users.find(
        (user) => user.userId === 'U1008',
      )?.locked,
    ).toBe(false);
    await reopenedSandbox.reset();
    expect(
      (await reopenedSandbox.read()).users.find(
        (user) => user.userId === 'U1008',
      )?.locked,
    ).toBe(true);

    const tickets = new JsonTicketStore({ runtimeDir, seedDir });
    const ticket = await tickets.get('T-2001');
    expect(ticket).toBeDefined();
    if (!ticket) {
      return;
    }
    await tickets.save({
      ...ticket,
      status: 'escalated',
      notes: ['needs review'],
      updatedAt: NOW,
    });
    expect((await tickets.get('T-2001'))?.status).toBe('escalated');
    expect(await tickets.list()).toHaveLength(6);
    await tickets.reset();
    const resetTicket = await tickets.get('T-2001');
    expect(resetTicket?.status).toBe('new');
    expect(resetTicket?.notes).toEqual([]);
  });

  it('round-trips approvals through JSON and InMemory stores', async () => {
    const store = new JsonApprovalStore({ runtimeDir });
    expect(await store.list()).toEqual([]);
    const pending = makeApproval();
    await store.save(pending);
    expect(await store.get('APR-1')).toEqual(pending);
    expect(await store.listByRun('run-1')).toHaveLength(1);

    const approved = makeApproval({
      status: 'approved',
      decidedBy: 'manager',
      decidedAt: NOW,
    });
    await store.save(approved);
    expect((await store.get('APR-1'))?.status).toBe('approved');
    await store.reset();
    expect(await store.list()).toEqual([]);

    const memory = new InMemoryApprovalStore([pending]);
    const copy = await memory.get('APR-1');
    if (copy) {
      copy.status = 'approved';
    }
    expect((await memory.get('APR-1'))?.status).toBe('pending');
    await memory.save(approved);
    expect((await memory.get('APR-1'))?.status).toBe('approved');
    expect(await memory.listByRun('run-1')).toHaveLength(1);
    await memory.reset();
    expect(await memory.list()).toEqual([]);
  });

  it('round-trips traces through JSON and InMemory stores', async () => {
    const store = new JsonRunStore({ runtimeDir });
    expect(await store.list()).toEqual([]);
    const trace = makeTrace('run-json');
    await store.save(trace);
    expect(await store.get('run-json')).toEqual(trace);
    expect(await store.list()).toHaveLength(1);
    await access(join(runtimeDir, 'traces', 'run-json.json'));
    await store.reset();
    expect(await store.get('run-json')).toBeUndefined();

    const memory = new InMemoryRunStore();
    await memory.save(trace);
    const copy = await memory.get('run-json');
    if (copy) {
      copy.latencyMs = 999;
    }
    expect((await memory.get('run-json'))?.latencyMs).toBe(3);
    expect(await memory.list()).toHaveLength(1);
    await memory.reset();
    expect(await memory.list()).toEqual([]);
  });

  it('round-trips paused run snapshots through JSON and InMemory stores', async () => {
    const store = new JsonPausedRunStore({ runtimeDir });
    expect(await store.list()).toEqual([]);
    const snapshot = makePausedSnapshot('run-paused');
    await store.save(snapshot);
    expect(await store.get('run-paused')).toEqual(snapshot);
    expect(await store.list()).toHaveLength(1);
    expect(
      await new JsonPausedRunStore({ runtimeDir }).get('run-paused'),
    ).toEqual(snapshot);

    await store.delete('run-paused');
    expect(await store.get('run-paused')).toBeUndefined();

    await store.save(snapshot);
    await resetRuntimeData({ runtimeDir, seedDir });
    expect(await store.get('run-paused')).toBeUndefined();
    expect(
      JSON.parse(await readFile(join(runtimeDir, 'paused-runs.json'), 'utf8')),
    ).toEqual({ schemaVersion: 1, runs: [] });

    const memory = new InMemoryPausedRunStore();
    await memory.save(snapshot);
    const copy = await memory.get('run-paused');
    if (copy) {
      copy.tool = 'changed';
    }
    expect((await memory.get('run-paused'))?.tool).toBe('unlock_account');
    await memory.delete('run-paused');
    expect(await memory.list()).toEqual([]);

    await writeFile(join(runtimeDir, 'paused-runs.json'), '{"runs":', 'utf8');
    await expect(store.get('run-paused')).rejects.toBeInstanceOf(
      JsonFileError,
    );
  });

  it('keeps InMemory sandbox and ticket stores isolated and resettable', async () => {
    const sandbox = new InMemorySandboxStore(seed.sandbox);
    const firstRead = await sandbox.read();
    firstRead.users[0].locked = true;
    expect((await sandbox.read()).users[0].locked).toBe(false);

    const modified = await sandbox.read();
    modified.users = modified.users.map((user) =>
      user.userId === 'U1008'
        ? { ...user, locked: false, accountStatus: 'active' as const }
        : user,
    );
    await sandbox.write(modified);
    expect(
      (await sandbox.read()).users.find((user) => user.userId === 'U1008')
        ?.locked,
    ).toBe(false);
    await sandbox.reset();
    expect(
      (await sandbox.read()).users.find((user) => user.userId === 'U1008')
        ?.locked,
    ).toBe(true);

    const tickets = new InMemoryTicketStore(seed.tickets);
    const original = await tickets.get('T-2001');
    expect(original).toBeDefined();
    if (original) {
      await tickets.save({ ...original, status: 'closed', notes: ['done'] });
      expect((await tickets.get('T-2001'))?.status).toBe('closed');
    }
    await tickets.reset();
    expect((await tickets.get('T-2001'))?.status).toBe('new');
    expect((await tickets.get('T-2001'))?.notes).toEqual([]);
  });

  it('writes JSON atomically and reports empty, invalid and missing files clearly', async () => {
    const dir = join(tempRoot, 'json-helpers');
    const filePath = join(dir, 'value.json');
    await writeJsonFileAtomic(filePath, { ok: true });
    expect(await readOptionalJsonFile(filePath)).toEqual({ ok: true });
    expect(await readJsonFile(filePath)).toEqual({ ok: true });
    expect(await readdir(dir)).toEqual(['value.json']);

    expect(await readOptionalJsonFile(join(dir, 'missing.json'))).toBeUndefined();
    await expect(readJsonFile(join(dir, 'missing.json'))).rejects.toBeInstanceOf(
      JsonFileError,
    );

    const emptyPath = join(dir, 'empty.json');
    await writeFile(emptyPath, '   \n', 'utf8');
    await expect(readOptionalJsonFile(emptyPath)).rejects.toBeInstanceOf(
      JsonFileError,
    );

    const invalidPath = join(dir, 'invalid.json');
    await writeFile(invalidPath, '{"broken":', 'utf8');
    await expect(readOptionalJsonFile(invalidPath)).rejects.toBeInstanceOf(
      JsonFileError,
    );
  });

  it('keeps runtime data when reset --all fails to load the seed', async () => {
    const runStore = new JsonRunStore({ runtimeDir });
    await runStore.save(makeTrace('run-survive'));
    await expect(
      resetRuntimeData({
        runtimeDir,
        seedDir: join(tempRoot, 'missing-seed'),
        all: true,
      }),
    ).rejects.toBeInstanceOf(JsonFileError);
    expect(await runStore.get('run-survive')).toBeDefined();
  });

  it('reports empty, corrupt and schema-invalid trace files clearly', async () => {
    const store = new JsonRunStore({ runtimeDir });
    const tracesDir = join(runtimeDir, 'traces');
    await mkdir(tracesDir, { recursive: true });

    const cases: Array<{
      runId: string;
      content: string;
      expectedMessage: string;
    }> = [
      {
        runId: 'empty-trace',
        content: '   \n',
        expectedMessage: 'JSON file is empty',
      },
      {
        runId: 'corrupt-trace',
        content: '{"runId":',
        expectedMessage: 'Invalid JSON in file',
      },
      {
        runId: 'invalid-shape',
        content: '{"schemaVersion":1}',
        expectedMessage: 'Invalid trace in file',
      },
    ];

    for (const item of cases) {
      await writeFile(
        join(tracesDir, `${item.runId}.json`),
        item.content,
        'utf8',
      );
      await expect(store.get(item.runId)).rejects.toThrow(
        item.expectedMessage,
      );
      await expect(store.get(item.runId)).rejects.toBeInstanceOf(
        JsonFileError,
      );
    }
    await rm(join(tracesDir, 'empty-trace.json'));
    await rm(join(tracesDir, 'corrupt-trace.json'));
    await expect(store.list()).rejects.toThrow('Invalid trace in file');
  });

  it('rejects unsafe run ids and missing runtime files with clear errors', async () => {
    const store = new JsonRunStore({ runtimeDir });
    await expect(store.get('../escape')).rejects.toThrow(
      'Invalid runId for trace storage',
    );

    const sandboxStore = new JsonSandboxStore({
      runtimeDir: join(tempRoot, 'empty-runtime'),
      seedDir,
    });
    await expect(sandboxStore.read()).rejects.toThrow(
      'Run sandbox reset first',
    );
  });
});
