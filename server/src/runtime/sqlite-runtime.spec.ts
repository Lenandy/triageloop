import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SCHEMA_VERSION, type RetrievedEvidence } from '../contracts';
import {
  createDefaultTicketRuntimeService,
  createTenantAwareTicketRuntimeService,
} from '../composition/app-runtime';
import { FakeLlm, type FakeLlmScript } from '../llm';
import {
  RuntimeStoreConfigError,
  SqlitePausedRunStore,
  SqliteRunStore,
  SqliteSandboxStore,
  SqliteTicketStore,
  getDefaultDocsDir,
  getDefaultSeedDir,
  loadSandboxDocs,
  resetRuntimeData,
} from '../infra';
import { LexicalRetriever, type KnowledgeChunk } from '../rag';
import { formatEvidenceRef } from '../agent/citation-validator';

const NOW = '2026-12-17T02:00:00.000Z';

const UNLOCK_SCRIPT: FakeLlmScript = {
  triage: [
    {
      schemaVersion: SCHEMA_VERSION,
      category: 'account_lock',
      priority: 'P2',
      userId: 'U1008',
      deviceId: 'D-1008',
      missingInfo: [],
      summary: '账号被锁了，工号 U1008',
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
        summary: '核验通过，建议解锁 U1008。',
        rootCause: 'test root cause',
        evidenceRefs: [formatEvidenceRef(cited)],
        proposedAction: {
          tool: 'unlock_account',
          args: { userId: 'U1008', reason: 'identity verified' },
          rationale: 'test rationale',
          risk: 'high',
        },
        outcome: 'resolve',
      };
    },
  ],
};

describe('SQLite runtime service and concurrency locks', () => {
  let tempRoot: string;
  let runtimeDir: string;
  let seedDir: string;
  let docsDir: string;
  let docChunks: KnowledgeChunk[];

  beforeAll(async () => {
    docsDir = getDefaultDocsDir();
    docChunks = await loadSandboxDocs(docsDir);
  });

  beforeEach(async () => {
    tempRoot = await mkdtemp(join(tmpdir(), 'triageloop-sqlite-runtime-'));
    runtimeDir = join(tempRoot, 'runtime');
    seedDir = getDefaultSeedDir();
    await resetRuntimeData({ runtimeDir, seedDir });
  });

  afterEach(async () => {
    await rm(tempRoot, { recursive: true, force: true });
  });

  it('runs pause -> concurrent approve -> concurrent resume on SQLite and survives restart', async () => {
    const service = await createDefaultTicketRuntimeService({
      runtimeDir,
      seedDir,
      docsDir,
      runtimeStore: 'sqlite',
      llm: new FakeLlm(UNLOCK_SCRIPT),
      retriever: new LexicalRetriever(docChunks),
      now: () => new Date(NOW),
      runIdFactory: () => 'run-sqlite',
      approvalIdFactory: () => 'APR-sqlite',
      idFactory: () => 'ticket-sqlite',
    });

    const paused = await service.runTicket('T-2001');
    expect(paused).toMatchObject({
      runId: 'run-sqlite',
      outcome: 'awaiting_approval',
      pendingApprovalId: 'APR-sqlite',
    });

    const decisions = await Promise.allSettled([
      service.decideApproval('APR-sqlite', {
        decision: 'approved',
        decidedBy: 'manager-a',
      }),
      service.decideApproval('APR-sqlite', {
        decision: 'approved',
        decidedBy: 'manager-b',
      }),
    ]);
    const decided = decisions.filter(
      (result): result is PromiseFulfilledResult<Awaited<ReturnType<typeof service.decideApproval>>> =>
        result.status === 'fulfilled',
    );
    const decisionFailures = decisions.filter(
      (result): result is PromiseRejectedResult => result.status === 'rejected',
    );
    expect(decided).toHaveLength(1);
    expect(decisionFailures).toHaveLength(1);
    expect(decisionFailures[0]?.reason).toMatchObject({
      code: 'ALREADY_DECIDED',
    });
    const persistedApproval = await service.getApproval('APR-sqlite');
    expect(persistedApproval.decidedBy).toBe(decided[0]?.value.decidedBy);

    const resumed = await Promise.allSettled([
      service.resumeRun('run-sqlite'),
      service.resumeRun('run-sqlite'),
    ]);
    const fulfilled = resumed.filter(
      (result): result is PromiseFulfilledResult<Awaited<ReturnType<typeof service.resumeRun>>> =>
        result.status === 'fulfilled',
    );
    const failed = resumed.filter(
      (result): result is PromiseRejectedResult => result.status === 'rejected',
    );
    expect(fulfilled).toHaveLength(1);
    expect(failed).toHaveLength(1);
    expect(failed[0]?.reason).toMatchObject({
      code: 'RUN_NOT_PAUSED',
    });
    expect(fulfilled[0]?.value).toMatchObject({
      state: 'Closed',
      outcome: 'resolved',
    });

    const sandbox = new SqliteSandboxStore({ runtimeDir, seedDir });
    const tickets = new SqliteTicketStore({ runtimeDir, seedDir });
    const runs = new SqliteRunStore({ runtimeDir });
    const pausedRuns = new SqlitePausedRunStore({ runtimeDir });
    expect(
      (await sandbox.read()).users.find((user) => user.userId === 'U1008')
        ?.locked,
    ).toBe(false);
    expect((await tickets.get('T-2001'))?.status).toBe('closed');
    expect(await pausedRuns.list()).toEqual([]);
    const storedTrace = await runs.get('run-sqlite');
    expect(storedTrace?.runId).toBe('run-sqlite');
    expect(
      storedTrace?.events.filter(
        (event) => event.type === 'action_executed',
      ),
    ).toHaveLength(1);

    const restarted = await createDefaultTicketRuntimeService({
      runtimeDir,
      seedDir,
      docsDir,
      runtimeStore: 'sqlite',
      llm: new FakeLlm({}),
      retriever: new LexicalRetriever(docChunks),
    });
    await expect(restarted.getTicket('T-2001')).resolves.toMatchObject({
      status: 'closed',
    });
    await expect(restarted.getApproval('APR-sqlite')).resolves.toMatchObject({
      status: 'approved',
    });
    await expect(restarted.getRun('run-sqlite')).resolves.toMatchObject({
      runId: 'run-sqlite',
    });

    await resetRuntimeData({ runtimeDir, seedDir });
    expect((await tickets.get('T-2001'))?.status).toBe('new');
    expect(
      (await sandbox.read()).users.find((user) => user.userId === 'U1008')
        ?.locked,
    ).toBe(true);
    expect(await runs.get('run-sqlite')).toBeDefined();
  });

  it('initializes and isolates SQLite tenant runtime directories', async () => {
    const registry = await createTenantAwareTicketRuntimeService({
      runtimeDir,
      seedDir,
      docsDir,
      runtimeStore: 'sqlite',
      llm: new FakeLlm({}),
      retriever: new LexicalRetriever(docChunks),
    });
    const acme = await registry.forTenant('acme');
    const created = await acme.createTicket({
      message: 'acme sqlite ticket',
      userId: 'U1008',
    });
    expect(
      existsSync(join(runtimeDir, 'tenants', 'acme', 'triageloop.sqlite')),
    ).toBe(true);
    const beta = await registry.forTenant('beta');
    expect(await acme.listTickets()).toHaveLength(7);
    expect(await beta.listTickets()).toHaveLength(6);
    await expect(beta.getTicket(created.id)).rejects.toMatchObject({
      name: 'RuntimeNotFoundError',
    });
  });

  it('selects SQLite from TRIAGELOOP_RUNTIME_STORE and rejects invalid values', async () => {
    const service = await createDefaultTicketRuntimeService({
      runtimeDir,
      seedDir,
      docsDir,
      env: { TRIAGELOOP_RUNTIME_STORE: 'sqlite' },
      llm: new FakeLlm({}),
      retriever: new LexicalRetriever(docChunks),
    });
    expect(await service.listTickets()).toHaveLength(6);
    expect(
      await new SqliteTicketStore({ runtimeDir, seedDir }).get('T-2001'),
    ).toBeDefined();

    await expect(
      createDefaultTicketRuntimeService({
        runtimeDir,
        seedDir,
        docsDir,
        env: { TRIAGELOOP_RUNTIME_STORE: 'oracle' },
        llm: new FakeLlm({}),
        retriever: new LexicalRetriever(docChunks),
      }),
    ).rejects.toBeInstanceOf(RuntimeStoreConfigError);
  });
});
