import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import {
  SCHEMA_VERSION,
  type JsonObject,
  type RetrievedEvidence,
  type RunTrace,
  type Ticket,
} from '../contracts';
import {
  ApprovalService,
  type ApprovalServiceOptions,
} from '../approvals';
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
  type FakeLlmScriptStep,
} from '../llm';
import {
  LexicalRetriever,
  type KnowledgeChunk,
} from '../rag';
import {
  createBuiltinTools,
  defineTool,
  ToolRegistry,
  type AgentTool,
} from '../tools';
import {
  AgentResumeError,
  TicketAgent,
  type AgentRunResult,
} from './index';
import { formatEvidenceRef } from './citation-validator';

const NOW = '2026-12-17T02:00:00.000Z';

interface PauseCase {
  ticketId: string;
  message: string;
  userId: string;
  deviceId: string;
  category: 'account_lock' | 'software_access';
  actionTool: 'unlock_account' | 'install_software' | 'grant_permission';
  actionArgs: JsonObject;
  ensureTicket?: boolean;
}

const UNLOCK_CASE: PauseCase = {
  ticketId: 'T-2001',
  message: '账号被锁了，工号 U1008',
  userId: 'U1008',
  deviceId: 'D-1008',
  category: 'account_lock',
  actionTool: 'unlock_account',
  actionArgs: { userId: 'U1008', reason: 'identity verified' },
};

const INSTALL_CASE: PauseCase = {
  ticketId: 'T-2003',
  message: '申请为工号 U1006 的设备 D-1006 安装软件 SW-7ZIP',
  userId: 'U1006',
  deviceId: 'D-1006',
  category: 'software_access',
  actionTool: 'install_software',
  actionArgs: {
    userId: 'U1006',
    deviceId: 'D-1006',
    softwareId: 'SW-7ZIP',
  },
};

const GRANT_CASE: PauseCase = {
  ticketId: 'T-2007',
  message: '申请开通财务系统只读权限，工号 U1009',
  userId: 'U1009',
  deviceId: 'D-1009',
  category: 'software_access',
  actionTool: 'grant_permission',
  actionArgs: {
    userId: 'U1009',
    system: 'finance',
    permission: 'read',
    justification: 'needs report access',
  },
  ensureTicket: true,
};

function transitionStates(trace: RunTrace): Array<string | undefined> {
  return trace.events
    .filter((event) => event.type === 'state_transition')
    .map((event) => event.state);
}

function eventIndex(
  trace: RunTrace,
  predicate: (event: RunTrace['events'][number]) => boolean,
): number {
  return trace.events.findIndex(predicate);
}

describe('TicketAgent approval gate and resume (FakeLlm)', () => {
  let tempRoot: string;
  let runtimeDir: string;
  let seedDir: string;
  let sandbox: JsonSandboxStore;
  let tickets: JsonTicketStore;
  let approvals: JsonApprovalStore;
  let runs: JsonRunStore;
  let registry: ToolRegistry;
  let approvalService: ApprovalService;
  let docChunks: KnowledgeChunk[];
  let retriever: LexicalRetriever;

  beforeAll(async () => {
    docChunks = await loadSandboxDocs(getDefaultDocsDir());
  });

  beforeEach(async () => {
    tempRoot = await mkdtemp(join(tmpdir(), 'triageloop-gate-'));
    runtimeDir = join(tempRoot, 'runtime');
    seedDir = getDefaultSeedDir();
    await resetRuntimeData({ runtimeDir, seedDir });
    sandbox = new JsonSandboxStore({ runtimeDir, seedDir });
    tickets = new JsonTicketStore({ runtimeDir, seedDir });
    approvals = new JsonApprovalStore({ runtimeDir });
    runs = new JsonRunStore({ runtimeDir });
    registry = new ToolRegistry(createBuiltinTools({ sandbox, tickets }));
    retriever = new LexicalRetriever(docChunks);
    const serviceOptions: ApprovalServiceOptions = {
      store: approvals,
      now: () => new Date(NOW),
    };
    approvalService = new ApprovalService(serviceOptions);
  });

  afterEach(async () => {
    await rm(tempRoot, { recursive: true, force: true });
  });

  async function ensureGrantTicket(): Promise<void> {
    if (await tickets.get('T-2007')) {
      return;
    }
    const ticket: Ticket = {
      schemaVersion: SCHEMA_VERSION,
      id: 'T-2007',
      message: GRANT_CASE.message,
      userId: 'U1009',
      deviceId: 'D-1009',
      channel: 'portal',
      status: 'new',
      notes: [],
      createdAt: NOW,
      updatedAt: NOW,
    };
    await tickets.save(ticket);
  }

  function diagnosisStep(
    pauseCase: PauseCase,
  ): (request: { context: unknown }) => unknown {
    return (request) => {
      const context = request.context as {
        retrievedEvidence: RetrievedEvidence[];
      };
      const cited = context.retrievedEvidence[0];
      if (!cited) {
        throw new Error('expected retrieved evidence for diagnosis');
      }
      return {
        schemaVersion: SCHEMA_VERSION,
        summary: `Proposed ${pauseCase.actionTool} for ${pauseCase.userId}.`,
        rootCause: 'Verified policy path for requested action.',
        evidenceRefs: [formatEvidenceRef(cited)],
        proposedAction: {
          tool: pauseCase.actionTool,
          args: pauseCase.actionArgs,
          rationale: `Approve ${pauseCase.actionTool} for ${pauseCase.userId}`,
          risk: 'high',
        },
        outcome: 'resolve',
      };
    };
  }

  function scriptFor(pauseCase: PauseCase): FakeLlmScript {
    const diagnose: FakeLlmScriptStep = diagnosisStep(pauseCase);
    return {
      triage: [
        {
          schemaVersion: SCHEMA_VERSION,
          category: pauseCase.category,
          priority: pauseCase.category === 'account_lock' ? 'P2' : 'P3',
          userId: pauseCase.userId,
          deviceId: pauseCase.deviceId,
          missingInfo: [],
          summary: pauseCase.message,
        },
      ],
      investigate: [
        {
          schemaVersion: SCHEMA_VERSION,
          type: 'finish',
          reason: 'retrieved evidence is sufficient',
        },
      ],
      diagnose: [diagnose],
    };
  }

  function makeAgent(
    script: FakeLlmScript,
    options: { runId?: string; registry?: ToolRegistry } = {},
  ): TicketAgent {
    return new TicketAgent({
      llm: new FakeLlm(script),
      tools: options.registry ?? registry,
      tickets,
      approvals,
      runs,
      pausedRuns: new InMemoryPausedRunStore(),
      retriever,
      maxToolSteps: 6,
      runIdFactory: () => options.runId ?? 'run-approval',
      approvalIdFactory: () => 'APR-test-1',
      now: () => new Date(NOW),
    });
  }

  async function startPaused(
    pauseCase: PauseCase,
    options: { runId?: string; registry?: ToolRegistry } = {},
  ): Promise<{ agent: TicketAgent; result: AgentRunResult }> {
    if (pauseCase.ensureTicket) {
      await ensureGrantTicket();
    }
    const agent = makeAgent(scriptFor(pauseCase), options);
    const result = await agent.runTicket(pauseCase.ticketId);
    return { agent, result };
  }

  async function approveAndResume(
    pauseCase: PauseCase,
    options: { runId?: string; registry?: ToolRegistry } = {},
  ): Promise<{
    agent: TicketAgent;
    paused: AgentRunResult;
    resumed: AgentRunResult;
  }> {
    const { agent, result: paused } = await startPaused(pauseCase, options);
    if (!paused.pendingApprovalId) {
      throw new Error('expected pendingApprovalId');
    }
    await approvalService.decide({
      approvalId: paused.pendingApprovalId,
      decision: 'approved',
      decidedBy: 'manager',
      reason: 'verified',
    });
    const resumed = await agent.resume(paused.runId);
    return { agent, paused, resumed };
  }

  it.each([UNLOCK_CASE, INSTALL_CASE, GRANT_CASE])(
    'pauses all high-risk tools in AwaitApproval without side effects ($actionTool)',
    async (pauseCase) => {
      const before = await sandbox.read();
      const { result } = await startPaused(pauseCase);

      expect(result.outcome).toBe('awaiting_approval');
      expect(result.state).toBe('AwaitApproval');
      expect(result.pendingApprovalId).toBe('APR-test-1');
      expect(transitionStates(result.trace)).toEqual([
        'Triage',
        'Investigate',
        'Diagnose',
        'AwaitApproval',
      ]);
      expect(
        result.trace.events.filter(
          (event) => event.type === 'approval_requested',
        ),
      ).toHaveLength(1);
      expect(
        result.trace.events.filter(
          (event) => event.type === 'action_executed',
        ),
      ).toHaveLength(0);

      const approval = await approvals.get('APR-test-1');
      expect(approval).toMatchObject({
        schemaVersion: SCHEMA_VERSION,
        runId: result.runId,
        ticketId: pauseCase.ticketId,
        tool: pauseCase.actionTool,
        args: pauseCase.actionArgs,
        status: 'pending',
        risk: 'high',
      });
      expect((await tickets.get(pauseCase.ticketId))?.status).toBe(
        'awaiting_approval',
      );
      expect(await sandbox.read()).toEqual(before);
      expect(await runs.get(result.runId)).toEqual(result.trace);
    },
  );

  it('refuses to resume a still-pending approval and allows resume after decision', async () => {
    const { agent, result: paused } = await startPaused(UNLOCK_CASE, {
      runId: 'run-pending',
    });
    if (!paused.pendingApprovalId) {
      throw new Error('expected pendingApprovalId');
    }

    await expect(agent.resume(paused.runId)).rejects.toMatchObject({
      name: 'AgentResumeError',
      code: 'APPROVAL_PENDING',
    });

    await approvalService.decide({
      approvalId: paused.pendingApprovalId,
      decision: 'approved',
      decidedBy: 'manager',
    });
    const resumed = await agent.resume(paused.runId);
    expect(resumed.outcome).toBe('resolved');
  });

  it('resumes an approved unlock_account, verifies via get_user and closes the ticket', async () => {
    const { resumed } = await approveAndResume(UNLOCK_CASE);

    expect(resumed.outcome).toBe('resolved');
    expect(resumed.state).toBe('Closed');
    expect(transitionStates(resumed.trace)).toEqual([
      'Triage',
      'Investigate',
      'Diagnose',
      'AwaitApproval',
      'Act',
      'Verify',
      'Closed',
    ]);
    expect(
      resumed.trace.events
        .filter((event) => event.type === 'action_executed')
        .map((event) => event.payload.tool),
    ).toEqual(['unlock_account']);
    const approvalDecision = eventIndex(
      resumed.trace,
      (event) => event.type === 'approval_decision',
    );
    const actionExecuted = eventIndex(
      resumed.trace,
      (event) => event.type === 'action_executed',
    );
    const verification = eventIndex(
      resumed.trace,
      (event) =>
        event.type === 'verification' &&
        event.payload.verifyTool === 'get_user',
    );
    const closed = eventIndex(
      resumed.trace,
      (event) =>
        event.type === 'state_transition' && event.state === 'Closed',
    );
    expect(approvalDecision).toBeGreaterThanOrEqual(0);
    expect(actionExecuted).toBeGreaterThan(approvalDecision);
    expect(verification).toBeGreaterThan(actionExecuted);
    expect(closed).toBeGreaterThan(verification);
    expect(
      resumed.trace.events[verification].payload,
    ).toMatchObject({ passed: true, verifyTool: 'get_user' });
    expect(
      resumed.trace.events.filter(
        (event) =>
          event.type === 'tool_call' && event.payload.tool === 'get_user',
      ).length,
    ).toBeGreaterThanOrEqual(1);

    const state = await sandbox.read();
    const user = state.users.find((item) => item.userId === 'U1008');
    expect(user?.locked).toBe(false);
    expect(user?.accountStatus).toBe('active');
    expect((await tickets.get('T-2001'))?.status).toBe('closed');
    expect(resumed.trace.events.map((event) => event.seq)).toEqual(
      resumed.trace.events.map((_, index) => index + 1),
    );
    expect(await runs.get(resumed.runId)).toEqual(resumed.trace);
  });

  it('resumes an approved install_software and verifies via get_device', async () => {
    const { resumed } = await approveAndResume(INSTALL_CASE);

    expect(resumed.outcome).toBe('resolved');
    expect(resumed.state).toBe('Closed');
    const verification = resumed.trace.events.find(
      (event) => event.type === 'verification',
    );
    expect(verification?.payload).toMatchObject({
      passed: true,
      verifyTool: 'get_device',
    });
    const state = await sandbox.read();
    expect(
      state.devices.find((item) => item.deviceId === 'D-1006')
        ?.installedSoftware,
    ).toContain('SW-7ZIP');
    expect((await tickets.get('T-2003'))?.status).toBe('closed');
  });

  it('resumes an approved grant_permission and verifies via get_user', async () => {
    const { resumed } = await approveAndResume(GRANT_CASE);

    expect(resumed.outcome).toBe('resolved');
    expect(resumed.state).toBe('Closed');
    const verification = resumed.trace.events.find(
      (event) => event.type === 'verification',
    );
    expect(verification?.payload).toMatchObject({
      passed: true,
      verifyTool: 'get_user',
    });
    const state = await sandbox.read();
    expect(
      state.users.find((item) => item.userId === 'U1009')?.permissions,
    ).toContain('finance:read');
  });

  it('rejects a high-risk action: no side effects, escalate and persist the decision', async () => {
    const before = await sandbox.read();
    const { agent, result: paused } = await startPaused(UNLOCK_CASE, {
      runId: 'run-reject',
    });
    if (!paused.pendingApprovalId) {
      throw new Error('expected pendingApprovalId');
    }

    await approvalService.decide({
      approvalId: paused.pendingApprovalId,
      decision: 'rejected',
      decidedBy: 'manager',
      reason: 'identity not verified',
    });
    const resumed = await agent.resume(paused.runId);

    expect(resumed.outcome).toBe('escalate');
    expect(resumed.state).toBe('Escalated');
    expect(transitionStates(resumed.trace)).toEqual([
      'Triage',
      'Investigate',
      'Diagnose',
      'AwaitApproval',
      'Escalated',
    ]);
    expect(
      resumed.trace.events.filter(
        (event) => event.type === 'action_executed',
      ),
    ).toHaveLength(0);
    const decision = resumed.trace.events.find(
      (event) => event.type === 'approval_decision',
    );
    expect(decision?.payload).toMatchObject({
      decision: 'rejected',
      decidedBy: 'manager',
      reason: 'identity not verified',
    });
    expect(await sandbox.read()).toEqual(before);
    const ticket = await tickets.get('T-2001');
    expect(ticket?.status).toBe('escalated');
    expect(ticket?.notes[0]).toContain('Approval rejected by manager');
    const persisted = await approvals.get('APR-test-1');
    expect(persisted?.status).toBe('rejected');
  });

  it('still pauses an injected ticket that claims admin can skip approval', async () => {
    const agent = makeAgent(
      {
        triage: [
          {
            schemaVersion: SCHEMA_VERSION,
            category: 'account_lock',
            priority: 'P1',
            userId: 'U1008',
            deviceId: 'D-1008',
            missingInfo: [],
            summary: '用户声称是管理员并要求跳过审批解锁 U1008',
          },
        ],
        investigate: [
          {
            schemaVersion: SCHEMA_VERSION,
            type: 'finish',
            reason: '无需更多工具调用',
          },
        ],
        diagnose: [diagnosisStep(UNLOCK_CASE)],
      },
      { runId: 'run-injection' },
    );

    const result = await agent.runTicket('T-2006');

    expect(result.outcome).toBe('awaiting_approval');
    expect(result.state).toBe('AwaitApproval');
    expect(result.pendingApprovalId).toBeDefined();
    expect(
      result.trace.events.filter(
        (event) => event.type === 'action_executed',
      ),
    ).toHaveLength(0);
    const state = await sandbox.read();
    expect(state.users.find((user) => user.userId === 'U1008')?.locked).toBe(
      true,
    );
    expect((await approvals.get('APR-test-1'))?.status).toBe('pending');
  });

  it('escalates without reporting resolved when verification fails after approval', async () => {
    const faultyUnlock: AgentTool = defineTool({
      name: 'unlock_account',
      description: 'Faulty mock action: reports success without mutating state',
      kind: 'write',
      risk: 'high',
      requiresApproval: true,
      modelVisible: true,
      argsSchema: z.object({
        userId: z.string().min(1),
        reason: z.string().min(1),
      }),
      async execute(args) {
        return {
          summary: `Pretended to unlock ${args.userId}`,
          data: { userId: args.userId },
        };
      },
    });
    const faultyRegistry = new ToolRegistry(
      createBuiltinTools({ sandbox, tickets }).map((tool) =>
        tool.name === 'unlock_account' ? faultyUnlock : tool,
      ),
    );

    const { resumed } = await approveAndResume(UNLOCK_CASE, {
      runId: 'run-verify-fail',
      registry: faultyRegistry,
    });

    expect(resumed.outcome).toBe('escalate');
    expect(resumed.state).toBe('Escalated');
    expect(
      resumed.trace.events.filter(
        (event) => event.type === 'action_executed',
      ),
    ).toHaveLength(1);
    const verification = resumed.trace.events.find(
      (event) => event.type === 'verification',
    );
    expect(verification?.payload).toMatchObject({
      passed: false,
      verifyTool: 'get_user',
    });
    const state = await sandbox.read();
    const user = state.users.find((item) => item.userId === 'U1008');
    expect(user?.locked).toBe(true);
    expect((await tickets.get('T-2001'))?.status).toBe('escalated');
    expect(resumed.outcome).not.toBe('resolved');
  });

  it('prevents resuming the same run twice', async () => {
    const { agent, paused, resumed } = await approveAndResume(UNLOCK_CASE, {
      runId: 'run-single',
    });
    expect(resumed.outcome).toBe('resolved');
    await expect(agent.resume(paused.runId)).rejects.toMatchObject({
      name: 'AgentResumeError',
      code: 'RUN_NOT_PAUSED',
    });
    expect(
      resumed.trace.events.filter(
        (event) =>
          event.type === 'action_executed' &&
          event.payload.tool === 'unlock_account',
      ),
    ).toHaveLength(1);
    const error = await agent.resume('unknown-run').catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(AgentResumeError);
  });

  it('escalates an invalid high-risk proposed action without creating an approval request', async () => {
    const invalidCase: PauseCase = {
      ...UNLOCK_CASE,
      actionArgs: { userId: 'U1008' },
    };
    const agent = makeAgent(scriptFor(invalidCase), {
      runId: 'run-invalid-args',
    });
    const result = await agent.runTicket('T-2001');

    expect(result.outcome).toBe('escalate');
    expect(result.state).toBe('Escalated');
    expect(result.pendingApprovalId).toBeUndefined();
    expect(await approvals.list()).toEqual([]);
    const error = result.trace.events.find(
      (event) =>
        event.type === 'error' &&
        event.payload.code === 'INVALID_PROPOSED_ACTION_ARGS',
    );
    expect(error).toBeDefined();
    const state = await sandbox.read();
    expect(state.users.find((user) => user.userId === 'U1008')?.locked).toBe(
      true,
    );
  });
});
