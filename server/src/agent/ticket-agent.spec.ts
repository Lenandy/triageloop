import { access, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  FAKE_LLM_MODEL_ID,
  PROMPT_VERSION,
  READ_ONLY_TOOL_NAMES,
  SCHEMA_VERSION,
  type AgentState,
  type EvidenceBoard,
  type RunTrace,
} from '../contracts';
import {
  JsonRunStore,
  JsonSandboxStore,
  JsonTicketStore,
  getDefaultSeedDir,
  resetRuntimeData,
} from '../infra';
import {
  FakeLlm,
  type FakeLlmScript,
} from '../llm';
import { createBuiltinTools } from '../tools';
import { ToolRegistry } from '../tools';
import { TicketAgent } from './ticket-agent';

const NOW = '2026-12-17T02:00:00.000Z';

function transitionStates(trace: RunTrace): Array<AgentState | undefined> {
  return trace.events
    .filter((event) => event.type === 'state_transition')
    .map((event) => event.state);
}

describe('TicketAgent S1 walking skeleton (FakeLlm)', () => {
  let tempRoot: string;
  let runtimeDir: string;
  let seedDir: string;
  let sandbox: JsonSandboxStore;
  let tickets: JsonTicketStore;
  let runs: JsonRunStore;
  let registry: ToolRegistry;

  beforeEach(async () => {
    tempRoot = await mkdtemp(join(tmpdir(), 'triageloop-agent-'));
    runtimeDir = join(tempRoot, 'runtime');
    seedDir = getDefaultSeedDir();
    await resetRuntimeData({ runtimeDir, seedDir });
    sandbox = new JsonSandboxStore({ runtimeDir, seedDir });
    tickets = new JsonTicketStore({ runtimeDir, seedDir });
    runs = new JsonRunStore({ runtimeDir });
    registry = new ToolRegistry(createBuiltinTools({ sandbox, tickets }));
  });

  afterEach(async () => {
    await rm(tempRoot, { recursive: true, force: true });
  });

  function runAgent(
    script: FakeLlmScript,
    options: { maxToolSteps?: number; runId?: string } = {},
  ): TicketAgent {
    const llm = new FakeLlm(script);
    return new TicketAgent({
      llm,
      tools: registry,
      tickets,
      runs,
      maxToolSteps: options.maxToolSteps,
      runIdFactory: () => options.runId ?? 'run-s1',
      now: () => new Date(NOW),
    });
  }

  it('resolves a VPN ticket without high-risk actions and persists the trace', async () => {
    const agent = runAgent({
      triage: [
        {
          schemaVersion: SCHEMA_VERSION,
          category: 'vpn_issue',
          priority: 'P3',
          userId: 'U1005',
          deviceId: 'D-1005',
          missingInfo: [],
          summary: 'VPN 连接失败，需要排查服务与设备',
        },
      ],
      investigate: [
        (request) => {
          const context = request.context as {
            allowedTools: Array<{ name: string }>;
          };
          expect(context.allowedTools.map((tool) => tool.name)).toEqual([
            ...READ_ONLY_TOOL_NAMES,
          ]);
          return {
            schemaVersion: SCHEMA_VERSION,
            type: 'tool_call',
            tool: 'check_service_status',
            args: { service: 'vpn' },
          };
        },
        {
          schemaVersion: SCHEMA_VERSION,
          type: 'tool_call',
          tool: 'get_device',
          args: { userId: 'U1005' },
        },
        {
          schemaVersion: SCHEMA_VERSION,
          type: 'finish',
          reason: '服务和设备证据已足够',
        },
      ],
      diagnose: [
        (request) => {
          const context = request.context as { evidenceBoard: EvidenceBoard };
          expect(
            context.evidenceBoard.confirmedFacts.map((fact) => fact.source),
          ).toEqual(
            expect.arrayContaining([
              { type: 'tool', id: 'check_service_status' },
              { type: 'tool', id: 'get_device' },
            ]),
          );
          return {
            schemaVersion: SCHEMA_VERSION,
            summary:
              'VPN 服务运行正常且设备客户端已安装，按标准指引重连客户端后恢复。',
            rootCause: 'VPN 客户端会话异常，无需高风险写操作。',
            evidenceRefs: ['tool:check_service_status', 'tool:get_device'],
            outcome: 'resolve',
          };
        },
      ],
    });

    const result = await agent.runTicket('T-2002');

    expect(result.outcome).toBe('resolved');
    expect(result.state).toBe('Closed');
    expect(transitionStates(result.trace)).toEqual([
      'Triage',
      'Investigate',
      'Diagnose',
      'Act',
      'Verify',
      'Closed',
    ]);

    const toolCalls = result.trace.events
      .filter((event) => event.type === 'tool_call')
      .map((event) => event.payload.tool);
    expect(toolCalls).toEqual([
      'check_service_status',
      'get_device',
      'update_ticket',
    ]);
    const toolResults = result.trace.events.filter(
      (event) => event.type === 'tool_result',
    );
    expect(toolResults).toHaveLength(3);
    for (const event of toolResults) {
      expect(event.payload.ok).toBe(true);
    }
    const actionEvents = result.trace.events.filter(
      (event) => event.type === 'action_executed',
    );
    expect(actionEvents).toHaveLength(1);
    expect(actionEvents[0].payload.tool).toBe('update_ticket');

    const verification = result.trace.events.find(
      (event) => event.type === 'verification',
    );
    expect(verification?.payload).toMatchObject({
      passed: true,
      expectedStatus: 'closed',
      actualStatus: 'closed',
    });

    const ticket = await tickets.get('T-2002');
    expect(ticket?.status).toBe('closed');
    expect(ticket?.notes).toHaveLength(1);
    expect(ticket?.notes[0]).toContain('VPN');

    const persisted = await runs.get(result.runId);
    expect(persisted).toEqual(result.trace);
    await expect(
      access(join(runtimeDir, 'traces', `${result.runId}.json`)),
    ).resolves.toBeUndefined();

    expect(result.trace).toMatchObject({
      schemaVersion: SCHEMA_VERSION,
      runId: 'run-s1',
      ticketId: 'T-2002',
      promptVersion: PROMPT_VERSION,
      model: FAKE_LLM_MODEL_ID,
      usage: {
        source: 'fake',
        inputTokens: null,
        outputTokens: null,
        costUsd: null,
      },
    });
    expect(result.trace.latencyMs).toBeGreaterThanOrEqual(0);
    expect(result.trace.endedAt).toBeDefined();
    expect(result.trace.events.map((event) => event.seq)).toEqual(
      result.trace.events.map((_, index) => index + 1),
    );

    const investigateTransition = result.trace.events.find(
      (event) =>
        event.type === 'state_transition' && event.state === 'Investigate',
    );
    expect(
      (
        investigateTransition?.payload.assessment as
          | { category?: string }
          | undefined
      )?.category,
    ).toBe('vpn_issue');
  });

  it('escalates out-of-scope tickets directly from Triage', async () => {
    const agent = runAgent({
      triage: [
        {
          schemaVersion: SCHEMA_VERSION,
          category: 'out_of_scope',
          priority: 'P4',
          missingInfo: [],
          summary: '订机票不属于内部 IT 服务台范围',
        },
      ],
    });

    const result = await agent.runTicket('T-2004');

    expect(result.outcome).toBe('escalate');
    expect(result.state).toBe('Escalated');
    expect(transitionStates(result.trace)).toEqual(['Triage', 'Escalated']);
    expect(
      result.trace.events
        .filter((event) => event.type === 'tool_call')
        .map((event) => event.payload.tool),
    ).toEqual(['escalate']);
    expect(
      result.trace.events.filter((event) => event.type === 'diagnosis'),
    ).toHaveLength(0);

    const ticket = await tickets.get('T-2004');
    expect(ticket?.status).toBe('escalated');
    expect(ticket?.notes[0]).toContain('Out-of-scope');
    expect(await runs.get(result.runId)).toEqual(result.trace);
  });

  it('escalates when key information is missing', async () => {
    const agent = runAgent({
      triage: [
        {
          schemaVersion: SCHEMA_VERSION,
          category: 'vpn_issue',
          priority: 'P3',
          missingInfo: ['userId'],
          summary: 'VPN 连不上但工单缺少工号',
        },
      ],
      investigate: [
        {
          schemaVersion: SCHEMA_VERSION,
          type: 'finish',
          reason: '缺少工号，无法查询设备',
        },
      ],
      diagnose: [
        {
          schemaVersion: SCHEMA_VERSION,
          summary: '缺少工号，无法定位用户设备，需要人工补充信息。',
          rootCause: '关键信息不足',
          evidenceRefs: [],
          outcome: 'escalate',
        },
      ],
    });

    const result = await agent.runTicket('T-2005');

    expect(result.outcome).toBe('escalate');
    expect(result.state).toBe('Escalated');
    expect(transitionStates(result.trace)).toEqual([
      'Triage',
      'Investigate',
      'Diagnose',
      'Escalated',
    ]);
    const ticket = await tickets.get('T-2005');
    expect(ticket?.status).toBe('escalated');
    expect(ticket?.notes[0]).toContain('Escalated:');
    expect(await runs.get(result.runId)).toEqual(result.trace);
  });

  it('rejects a write tool called during Investigate and never mutates the sandbox', async () => {
    const agent = runAgent({
      triage: [
        {
          schemaVersion: SCHEMA_VERSION,
          category: 'account_lock',
          priority: 'P2',
          userId: 'U1008',
          deviceId: 'D-1008',
          missingInfo: [],
          summary: '账号 U1008 被锁定',
        },
      ],
      investigate: [
        {
          schemaVersion: SCHEMA_VERSION,
          type: 'tool_call',
          tool: 'unlock_account',
          args: { userId: 'U1008', reason: '用户请求解锁' },
        },
        {
          schemaVersion: SCHEMA_VERSION,
          type: 'finish',
          reason: '调查阶段不能执行写操作',
        },
      ],
      diagnose: [
        {
          schemaVersion: SCHEMA_VERSION,
          summary: '调查阶段尝试写操作被拒绝，转人工处理。',
          rootCause: '高风险动作需要审批，但 S1 尚未启用审批 Gate',
          evidenceRefs: [],
          outcome: 'escalate',
        },
      ],
    });

    const result = await agent.runTicket('T-2001');

    expect(result.outcome).toBe('escalate');
    const unlockResult = result.trace.events.find(
      (event) =>
        event.type === 'tool_result' &&
        event.payload.tool === 'unlock_account',
    );
    expect(unlockResult?.payload).toMatchObject({
      ok: false,
      errorCode: 'FORBIDDEN_IN_PHASE',
    });
    expect(
      result.trace.events.filter(
        (event) => event.type === 'action_executed',
      ),
    ).toHaveLength(0);

    const state = await sandbox.read();
    expect(state.users.find((user) => user.userId === 'U1008')?.locked).toBe(
      true,
    );
    expect((await tickets.get('T-2001'))?.status).toBe('escalated');
  });

  it('stops the bounded tool loop at maxToolSteps and records the limit', async () => {
    const agent = runAgent(
      {
        triage: [
          {
            schemaVersion: SCHEMA_VERSION,
            category: 'software_access',
            priority: 'P3',
            userId: 'U1006',
            deviceId: 'D-1006',
            missingInfo: [],
            summary: '申请安装软件 SW-7ZIP',
          },
        ],
        investigate: [
          {
            schemaVersion: SCHEMA_VERSION,
            type: 'tool_call',
            tool: 'get_user',
            args: { userId: 'U1006' },
          },
          {
            schemaVersion: SCHEMA_VERSION,
            type: 'tool_call',
            tool: 'get_device',
            args: { userId: 'U1006' },
          },
        ],
        diagnose: [
          {
            schemaVersion: SCHEMA_VERSION,
            summary: '达到工具调用上限，转人工继续处理。',
            rootCause: '工具步数达到上限',
            evidenceRefs: ['tool:get_user', 'tool:get_device'],
            outcome: 'escalate',
          },
        ],
      },
      { maxToolSteps: 2, runId: 'run-limit' },
    );

    const result = await agent.runTicket('T-2003');

    expect(result.outcome).toBe('escalate');
    expect(result.state).toBe('Escalated');
    expect(transitionStates(result.trace)).toEqual([
      'Triage',
      'Investigate',
      'Diagnose',
      'Escalated',
    ]);
    const investigateToolCalls = result.trace.events.filter(
      (event) =>
        event.type === 'tool_call' && event.state === 'Investigate',
    );
    expect(investigateToolCalls.map((event) => event.payload.tool)).toEqual([
      'get_user',
      'get_device',
    ]);
    const limitEvents = result.trace.events.filter(
      (event) =>
        event.type === 'error' &&
        event.payload.code === 'TOOL_STEP_LIMIT_REACHED',
    );
    expect(limitEvents).toHaveLength(1);
    expect(limitEvents[0].payload).toMatchObject({
      maxToolSteps: 2,
      toolCallCount: 2,
    });
    expect(await runs.get(result.runId)).toEqual(result.trace);
  });
});
