import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  SCHEMA_VERSION,
  type ApprovalRequest,
  type PausedRunSnapshot,
  type RunTrace,
} from '../contracts';
import {
  JsonSandboxStore,
  RuntimeStoreConfigError,
  SqliteApprovalStore,
  SqlitePausedRunStore,
  SqliteRunStore,
  SqliteRuntimeError,
  SqliteSandboxStore,
  SqliteTicketStore,
  getDefaultSeedDir,
  resetRuntimeData,
  resolveRuntimeStoreKind,
  sqliteRuntimePath,
  withSqliteDatabase,
} from './index';

const NOW = '2026-12-17T02:00:00.000Z';
const LATER = '2026-12-17T03:00:00.000Z';

function makeTrace(runId: string, startedAt = NOW): RunTrace {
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
    startedAt,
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

function makeApproval(
  overrides: Partial<ApprovalRequest> = {},
): ApprovalRequest {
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

describe('SQLite runtime stores', () => {
  let tempRoot: string;
  let runtimeDir: string;
  let seedDir: string;

  beforeEach(async () => {
    tempRoot = await mkdtemp(join(tmpdir(), 'triageloop-sqlite-'));
    runtimeDir = join(tempRoot, 'runtime');
    seedDir = getDefaultSeedDir();
    await resetRuntimeData({ runtimeDir, seedDir });
  });

  afterEach(async () => {
    await rm(tempRoot, { recursive: true, force: true });
  });

  it('round-trips sandbox and tickets with reset and seed order', async () => {
    const sandbox = new SqliteSandboxStore({ runtimeDir, seedDir });
    const initial = await sandbox.read();
    expect(initial.users.find((user) => user.userId === 'U1008')?.locked).toBe(
      true,
    );
    initial.users = initial.users.map((user) =>
      user.userId === 'U1008'
        ? { ...user, locked: false, accountStatus: 'active' as const }
        : user,
    );
    await sandbox.write(initial);
    const reopenedSandbox = new SqliteSandboxStore({ runtimeDir, seedDir });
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

    const tickets = new SqliteTicketStore({ runtimeDir, seedDir });
    const listBefore = await tickets.list();
    expect(listBefore).toHaveLength(6);
    const ticket = await tickets.get('T-2001');
    expect(ticket?.status).toBe('new');
    if (!ticket) {
      return;
    }
    await tickets.save({
      ...ticket,
      status: 'escalated',
      notes: ['needs review'],
      updatedAt: NOW,
    });
    const reopenedTickets = new SqliteTicketStore({ runtimeDir, seedDir });
    expect((await reopenedTickets.get('T-2001'))?.status).toBe('escalated');
    expect((await reopenedTickets.list()).map((item) => item.id)).toEqual(
      listBefore.map((item) => item.id),
    );
    await reopenedTickets.reset();
    const resetTicket = await reopenedTickets.get('T-2001');
    expect(resetTicket?.status).toBe('new');
    expect(resetTicket?.notes).toEqual([]);
  });

  it('round-trips approvals, runs and paused snapshots across instances', async () => {
    const approvals = new SqliteApprovalStore({ runtimeDir });
    expect(await approvals.list()).toEqual([]);
    const pending = makeApproval();
    await approvals.save(pending);
    expect(await approvals.get('APR-1')).toEqual(pending);
    expect(await approvals.listByRun('run-1')).toEqual([pending]);
    const approved = makeApproval({
      status: 'approved',
      decidedBy: 'manager',
      decidedAt: NOW,
    });
    await approvals.save(approved);
    expect(
      (await new SqliteApprovalStore({ runtimeDir }).get('APR-1'))?.status,
    ).toBe('approved');
    await approvals.reset();
    expect(await approvals.list()).toEqual([]);

    const runs = new SqliteRunStore({ runtimeDir });
    expect(await runs.list()).toEqual([]);
    const traceLate = makeTrace('run-late', LATER);
    const traceEarly = makeTrace('run-early', NOW);
    await runs.save(traceLate);
    await runs.save(traceEarly);
    expect(await runs.get('run-late')).toEqual(traceLate);
    expect(
      (await new SqliteRunStore({ runtimeDir }).list()).map(
        (item) => item.runId,
      ),
    ).toEqual(['run-early', 'run-late']);
    await expect(runs.get('../escape')).rejects.toThrow(
      'Invalid runId for trace storage',
    );
    await runs.reset();
    expect(await runs.list()).toEqual([]);

    const paused = new SqlitePausedRunStore({ runtimeDir });
    expect(await paused.list()).toEqual([]);
    const snapshot = makePausedSnapshot('run-paused');
    await paused.save(snapshot);
    expect(await paused.get('run-paused')).toEqual(snapshot);
    expect(await paused.list()).toEqual([snapshot]);
    await paused.delete('run-paused');
    expect(await paused.get('run-paused')).toBeUndefined();
    await paused.save(snapshot);
    await paused.reset();
    expect(await paused.list()).toEqual([]);
  });

  it('resets JSON and SQLite together while preserving or clearing runs', async () => {
    const sandbox = new SqliteSandboxStore({ runtimeDir, seedDir });
    const tickets = new SqliteTicketStore({ runtimeDir, seedDir });
    const approvals = new SqliteApprovalStore({ runtimeDir });
    const runs = new SqliteRunStore({ runtimeDir });
    const paused = new SqlitePausedRunStore({ runtimeDir });

    const state = await sandbox.read();
    state.users = state.users.map((user) =>
      user.userId === 'U1008'
        ? { ...user, locked: false, accountStatus: 'active' as const }
        : user,
    );
    await sandbox.write(state);
    const ticket = await tickets.get('T-2001');
    if (ticket) {
      await tickets.save({ ...ticket, status: 'closed', updatedAt: NOW });
    }
    await approvals.save(makeApproval());
    await paused.save(makePausedSnapshot('run-reset'));
    await runs.save(makeTrace('run-reset'));
    // JSON data changed too, proving both stores are reset together.
    const jsonSandbox = new JsonSandboxStore({ runtimeDir, seedDir });
    const jsonSandboxState = await jsonSandbox.read();
    jsonSandboxState.users = jsonSandboxState.users.map((user) =>
      user.userId === 'U1008'
        ? { ...user, locked: false, accountStatus: 'active' as const }
        : user,
    );
    await jsonSandbox.write(jsonSandboxState);

    const result = await resetRuntimeData({ runtimeDir, seedDir });
    expect(result.resetFiles).toContain(sqliteRuntimePath(runtimeDir));
    expect(
      (await sandbox.read()).users.find((user) => user.userId === 'U1008')
        ?.locked,
    ).toBe(true);
    expect(
      (await jsonSandbox.read()).users.find(
        (user) => user.userId === 'U1008',
      )?.locked,
    ).toBe(true);
    expect((await tickets.get('T-2001'))?.status).toBe('new');
    expect(await approvals.list()).toEqual([]);
    expect(await paused.list()).toEqual([]);
    expect(await runs.get('run-reset')).toBeDefined();

    await resetRuntimeData({ runtimeDir, seedDir, all: true });
    expect(await runs.list()).toEqual([]);
  });

  it('rejects writes through read-only connections without changing data', async () => {
    const readOnly = new SqliteSandboxStore({
      runtimeDir,
      seedDir,
      readOnly: true,
    });
    expect(
      (await readOnly.read()).users.find((user) => user.userId === 'U1008')
        ?.locked,
    ).toBe(true);
    const state = await readOnly.read();
    await expect(readOnly.write(state)).rejects.toBeInstanceOf(
      SqliteRuntimeError,
    );
    const readOnlyTickets = new SqliteTicketStore({
      runtimeDir,
      seedDir,
      readOnly: true,
    });
    const ticket = await readOnlyTickets.get('T-2001');
    if (ticket) {
      await expect(
        readOnlyTickets.save({ ...ticket, status: 'closed' }),
      ).rejects.toBeInstanceOf(SqliteRuntimeError);
    }
    expect(
      (await new SqliteTicketStore({ runtimeDir, seedDir }).get('T-2001'))
        ?.status,
    ).toBe('new');
  });

  it('reports missing databases, corrupt rows and schema-invalid records', async () => {
    const missingDir = join(tempRoot, 'missing-runtime');
    const missingReadOnly = new SqliteSandboxStore({
      runtimeDir: missingDir,
      seedDir,
      readOnly: true,
    });
    await expect(missingReadOnly.read()).rejects.toThrow(
      'Run sandbox reset first',
    );
    const missingStore = new SqliteSandboxStore({
      runtimeDir: missingDir,
      seedDir,
    });
    const missingError = await missingStore
      .read()
      .catch((error: unknown) => error);
    expect(missingError).toBeInstanceOf(SqliteRuntimeError);
    expect((missingError as Error).message).toContain(
      'Run sandbox reset first',
    );

    withSqliteDatabase({ runtimeDir }, (db) => {
      db.prepare('UPDATE tickets SET data_json = ? WHERE id = ?').run(
        '{"broken":',
        'T-2001',
      );
      db.prepare('UPDATE tickets SET data_json = ? WHERE id = ?').run(
        '{"schemaVersion":1}',
        'T-2002',
      );
    });
    const tickets = new SqliteTicketStore({ runtimeDir, seedDir });
    await expect(tickets.get('T-2001')).rejects.toThrow(
      'Invalid JSON stored in SQLite',
    );
    await expect(tickets.get('T-2002')).rejects.toThrow(
      'schema validation failed',
    );
  });

  it('parses runtime store selection and rejects unsupported values', () => {
    expect(resolveRuntimeStoreKind({})).toBe('json');
    expect(resolveRuntimeStoreKind({ TRIAGELOOP_RUNTIME_STORE: '' })).toBe(
      'json',
    );
    expect(
      resolveRuntimeStoreKind({ TRIAGELOOP_RUNTIME_STORE: ' SQLite ' }),
    ).toBe('sqlite');
    expect(() =>
      resolveRuntimeStoreKind({ TRIAGELOOP_RUNTIME_STORE: 'postgres' }),
    ).toThrow(RuntimeStoreConfigError);
    expect(() =>
      resolveRuntimeStoreKind({ TRIAGELOOP_RUNTIME_STORE: 'postgres' }),
    ).toThrow('TRIAGELOOP_RUNTIME_STORE');
  });

  it('persists concurrent saves from multiple store instances', async () => {
    const writes = Array.from({ length: 12 }, (_, index) =>
      new SqliteApprovalStore({ runtimeDir }).save(
        makeApproval({
          id: `APR-concurrent-${index}`,
          runId: `run-${index % 3}`,
        }),
      ),
    );
    await Promise.all(writes);
    const approvals = new SqliteApprovalStore({ runtimeDir });
    expect(await approvals.list()).toHaveLength(12);
    expect(await approvals.listByRun('run-0')).toHaveLength(4);
  });
});
