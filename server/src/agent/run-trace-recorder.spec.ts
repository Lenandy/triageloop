import {
  SCHEMA_VERSION,
  TicketSchema,
  type RunTrace,
  type TraceEvent,
} from '../contracts';
import { InMemoryRunStore } from '../infra';
import { RunTraceRecorder } from './run-trace-recorder';
import type { ActiveRun } from './run-types';

const NOW = new Date('2026-12-26T02:00:00.000Z');

function createRun(): ActiveRun {
  const ticket = TicketSchema.parse({
    schemaVersion: SCHEMA_VERSION,
    id: 'T-1',
    message: 'VPN cannot connect',
    channel: 'portal',
    status: 'in_progress',
    notes: [],
    createdAt: NOW.toISOString(),
    updatedAt: NOW.toISOString(),
  });
  const trace: RunTrace = {
    schemaVersion: SCHEMA_VERSION,
    runId: 'run-1',
    ticketId: ticket.id,
    promptVersion: 'test',
    model: 'fake',
    usage: {
      source: 'fake',
      inputTokens: null,
      outputTokens: null,
      costUsd: null,
    },
    latencyMs: null,
    startedAt: NOW.toISOString(),
    events: [],
  };
  return {
    runId: 'run-1',
    ticket,
    trace,
    currentState: 'Triage',
    toolSummaries: [],
  };
}

describe('RunTraceRecorder', () => {
  it('records state transitions and trace events while persisting and notifying', async () => {
    const runs = new InMemoryRunStore();
    const notifications: Array<{ trace: RunTrace; event: TraceEvent }> = [];
    const recorder = new RunTraceRecorder({
      runs,
      now: () => NOW,
      onTraceEvent: (notification) => {
        notifications.push({
          trace: notification.trace,
          event: notification.event,
        });
      },
    });
    const run = createRun();

    await recorder.moveState(run, 'Investigate', {
      assessment: { category: 'vpn_issue' },
    });
    await recorder.recordEvent(run, 'tool_call', {
      tool: 'get_user',
      args: { userId: 'U1008' },
    });

    expect(run.currentState).toBe('Investigate');
    expect(run.trace.events).toMatchObject([
      {
        seq: 1,
        at: NOW.toISOString(),
        type: 'state_transition',
        state: 'Investigate',
        payload: {
          from: 'Triage',
          to: 'Investigate',
          assessment: { category: 'vpn_issue' },
        },
      },
      {
        seq: 2,
        at: NOW.toISOString(),
        type: 'tool_call',
        state: 'Investigate',
        payload: { tool: 'get_user', args: { userId: 'U1008' } },
      },
    ]);
    expect(await runs.get('run-1')).toEqual(run.trace);
    expect(notifications).toHaveLength(2);
    expect(notifications[0].event.type).toBe('state_transition');
    expect(notifications[1].trace.events).toHaveLength(2);

    notifications[1].event.payload.tool = 'mutated';
    expect(run.trace.events[1].payload.tool).toBe('get_user');
  });

  it('isolates onTraceEvent failures from trace recording', async () => {
    const runs = new InMemoryRunStore();
    const recorder = new RunTraceRecorder({
      runs,
      now: () => NOW,
      onTraceEvent: () => {
        throw new Error('observer failed');
      },
    });
    const run = createRun();

    await expect(
      recorder.recordEvent(run, 'tool_call', { tool: 'get_user' }),
    ).resolves.toBeUndefined();
    expect(run.trace.events).toHaveLength(1);
    expect(await runs.get('run-1')).toEqual(run.trace);
  });

  it('finalizes runs with endedAt, latency and a cloned persisted trace', async () => {
    const runs = new InMemoryRunStore();
    const recorder = new RunTraceRecorder({ runs, now: () => NOW });
    const run = createRun();
    await recorder.recordEvent(run, 'retrieval', { results: [] });

    const result = await recorder.finalizeRun(run, 'resolved');

    expect(result).toMatchObject({
      runId: 'run-1',
      ticketId: 'T-1',
      state: 'Triage',
      outcome: 'resolved',
    });
    expect(result.trace.endedAt).toBe(NOW.toISOString());
    expect(result.trace.latencyMs).toBeGreaterThanOrEqual(0);
    expect(await runs.get('run-1')).toEqual(result.trace);
    result.trace.events[0].payload.results = ['mutated'];
    expect(run.trace.events[0].payload.results).toEqual([]);
  });

  it('answers trace state and approval replay queries', async () => {
    const runs = new InMemoryRunStore();
    const recorder = new RunTraceRecorder({ runs, now: () => NOW });
    const run = createRun();
    await recorder.moveState(run, 'Investigate');
    await recorder.recordEvent(run, 'approval_decision', {
      approvalId: 'APR-1',
    });
    await recorder.recordEvent(run, 'action_executed', {
      approvalId: 'APR-1',
      ok: true,
    });
    await recorder.recordEvent(run, 'verification', {
      approvalId: 'APR-1',
      passed: true,
    });

    expect(recorder.deriveCurrentState(run.trace)).toBe('Investigate');
    expect(recorder.traceTerminalState(run.trace)).toBeNull();
    expect(recorder.traceHasApprovalDecision(run.trace, 'APR-1')).toBe(true);
    expect(recorder.traceHasApprovalDecision(run.trace, 'APR-2')).toBe(false);
    expect(recorder.traceHasSuccessfulAction(run.trace, 'APR-1')).toBe(true);
    expect(recorder.traceHasPassedVerification(run.trace, 'APR-1')).toBe(
      true,
    );

    await recorder.moveState(run, 'Closed');
    expect(recorder.traceTerminalState(run.trace)).toBe('Closed');
  });
});
