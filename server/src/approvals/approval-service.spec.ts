import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { JsonApprovalStore } from '../infra';
import type { ApprovalRequest } from '../contracts';
import type { ApprovalStore } from './approval-store';
import {
  ApprovalService,
  ApprovalServiceError,
} from './approval-service';

class SlowGetApprovalStore implements ApprovalStore {
  constructor(private readonly inner: ApprovalStore) {}

  async get(approvalId: string): Promise<ApprovalRequest | undefined> {
    await new Promise((resolve) => {
      setTimeout(resolve, 10);
    });
    return this.inner.get(approvalId);
  }

  save(request: ApprovalRequest): Promise<void> {
    return this.inner.save(request);
  }

  list(): Promise<ApprovalRequest[]> {
    return this.inner.list();
  }

  listByRun(runId: string): Promise<ApprovalRequest[]> {
    return this.inner.listByRun(runId);
  }

  reset(): Promise<void> {
    return this.inner.reset();
  }
}

const NOW = '2026-12-17T02:00:00.000Z';

describe('ApprovalService', () => {
  let tempRoot: string;
  let runtimeDir: string;
  let store: JsonApprovalStore;
  let service: ApprovalService;

  beforeEach(async () => {
    tempRoot = await mkdtemp(join(tmpdir(), 'triageloop-approval-'));
    runtimeDir = join(tempRoot, 'runtime');
    store = new JsonApprovalStore({ runtimeDir });
    service = new ApprovalService({
      store,
      now: () => new Date(NOW),
      idFactory: () => 'APR-1',
    });
  });

  afterEach(async () => {
    await rm(tempRoot, { recursive: true, force: true });
  });

  async function createPending(): Promise<string> {
    const created = await service.createRequest({
      runId: 'run-1',
      ticketId: 'T-2001',
      tool: 'unlock_account',
      args: { userId: 'U1008', reason: 'locked out' },
      summary: 'Unlock U1008',
      risk: 'high',
    });
    return created.id;
  }

  it('creates a pending request and persists the approved decision', async () => {
    const approvalId = await createPending();
    const reopened = new JsonApprovalStore({ runtimeDir });
    expect((await reopened.get(approvalId))?.status).toBe('pending');

    const decided = await service.decide({
      approvalId,
      decision: 'approved',
      decidedBy: 'manager',
      reason: 'identity verified',
    });

    expect(decided).toMatchObject({
      schemaVersion: 1,
      id: 'APR-1',
      status: 'approved',
      decidedBy: 'manager',
      reason: 'identity verified',
      decidedAt: NOW,
    });
    const fromDisk = await new JsonApprovalStore({ runtimeDir }).get('APR-1');
    expect(fromDisk).toEqual(decided);
    expect(await service.listByRun('run-1')).toHaveLength(1);
  });

  it('persists rejected decisions and rejects duplicate decisions', async () => {
    const approvalId = await createPending();
    const rejected = await service.decide({
      approvalId,
      decision: 'rejected',
      decidedBy: 'manager',
      reason: 'identity not verified',
    });
    expect(rejected.status).toBe('rejected');
    expect(rejected.reason).toBe('identity not verified');

    await expect(
      service.decide({
        approvalId,
        decision: 'approved',
        decidedBy: 'other-manager',
      }),
    ).rejects.toMatchObject({
      name: 'ApprovalServiceError',
      code: 'ALREADY_DECIDED',
    });
    await expect(
      service.decide({
        approvalId,
        decision: 'rejected',
        decidedBy: 'other-manager',
      }),
    ).rejects.toBeInstanceOf(ApprovalServiceError);

    const persisted = await new JsonApprovalStore({ runtimeDir }).get(
      approvalId,
    );
    expect(persisted?.status).toBe('rejected');
    expect(persisted?.decidedBy).toBe('manager');
  });

  it('supports approving with modifiedArgs while preserving originalArgs', async () => {
    const approvalId = await createPending();
    const modifiedArgs = { userId: 'U1008', reason: 'modified reason' };
    const decided = await service.decide({
      approvalId,
      decision: 'approved',
      decidedBy: 'manager',
      modifiedArgs,
    });

    expect(decided.args).toEqual(modifiedArgs);
    expect(decided.originalArgs).toEqual({
      userId: 'U1008',
      reason: 'locked out',
    });
    expect(decided.modified).toBe(true);
    expect((await new JsonApprovalStore({ runtimeDir }).get(approvalId))?.args).toEqual(
      modifiedArgs,
    );
  });

  it('rejects modifiedArgs when the decision is rejected and keeps pending', async () => {
    const approvalId = await createPending();
    await expect(
      service.decide({
        approvalId,
        decision: 'rejected',
        decidedBy: 'manager',
        modifiedArgs: { userId: 'U1008', reason: 'changed' },
      }),
    ).rejects.toMatchObject({ code: 'INVALID_INPUT' });
    expect((await service.get(approvalId))?.status).toBe('pending');
    expect((await service.get(approvalId))?.modified).toBeUndefined();
  });

  it('allows only one winner when decisions race on the same approval', async () => {
    const approvalId = await createPending();
    const slowStore = new SlowGetApprovalStore(store);
    const concurrentService = new ApprovalService({
      store: slowStore,
      now: () => new Date(NOW),
      idFactory: () => 'APR-1',
    });

    const results = await Promise.allSettled([
      concurrentService.decide({
        approvalId,
        decision: 'approved',
        decidedBy: 'manager-a',
      }),
      concurrentService.decide({
        approvalId,
        decision: 'rejected',
        decidedBy: 'manager-b',
        reason: 'conflicting decision',
      }),
    ]);

    const fulfilled = results.filter(
      (result): result is PromiseFulfilledResult<ApprovalRequest> =>
        result.status === 'fulfilled',
    );
    const rejected = results.filter(
      (result): result is PromiseRejectedResult =>
        result.status === 'rejected',
    );
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(rejected[0]?.reason).toMatchObject({
      name: 'ApprovalServiceError',
      code: 'ALREADY_DECIDED',
    });
    const winner = fulfilled[0]?.value;
    expect(winner).toBeDefined();
    const persisted = await store.get(approvalId);
    expect(persisted).toEqual(winner);
    expect(persisted?.status).toBe(winner?.status);
  });

  it('reports not found and invalid input clearly', async () => {
    await expect(
      service.decide({
        approvalId: 'APR-missing',
        decision: 'approved',
        decidedBy: 'manager',
      }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });

    await expect(
      service.decide({
        approvalId: '',
        decision: 'approved',
        decidedBy: 'manager',
      }),
    ).rejects.toMatchObject({ code: 'INVALID_INPUT' });
  });
});
