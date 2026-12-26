import {
  SCHEMA_VERSION,
  TraceEventSchema,
  type AgentOutcome,
  type AgentState,
  type JsonObject,
  type RunTrace,
  type TraceEventType,
} from '../contracts';
import type { RunStore } from '../runs';
import type {
  ActiveRun,
  AgentRunResult,
  TraceEventNotification,
} from './run-types';

export interface RunTraceRecorderOptions {
  runs: RunStore;
  now: () => Date;
  onTraceEvent?: (notification: TraceEventNotification) => void;
}

export class RunTraceRecorder {
  constructor(private readonly options: RunTraceRecorderOptions) {}

  async recordEvent(
    run: ActiveRun,
    type: TraceEventType,
    payload: JsonObject,
  ): Promise<void> {
    const event = TraceEventSchema.parse({
      schemaVersion: SCHEMA_VERSION,
      seq: run.trace.events.length + 1,
      at: this.options.now().toISOString(),
      type,
      state: run.currentState,
      payload,
    });
    run.trace.events.push(event);
    await this.options.runs.save(run.trace);
    try {
      this.options.onTraceEvent?.({
        runId: run.runId,
        ticketId: run.ticket.id,
        trace: structuredClone(run.trace),
        event: structuredClone(event),
      });
    } catch {
      // Observability hooks must never break the core agent run.
    }
  }

  async moveState(
    run: ActiveRun,
    to: AgentState,
    extra: JsonObject = {},
  ): Promise<void> {
    const from = run.currentState;
    run.currentState = to;
    await this.recordEvent(run, 'state_transition', {
      from,
      to,
      ...extra,
    });
  }

  async finalizeRun(
    run: ActiveRun,
    outcome: AgentOutcome,
    startedAtMs?: number,
  ): Promise<AgentRunResult> {
    run.trace.endedAt = this.options.now().toISOString();
    if (startedAtMs !== undefined) {
      run.trace.latencyMs = Math.max(
        0,
        Math.round(performance.now() - startedAtMs),
      );
    } else {
      const startedAt = Date.parse(run.trace.startedAt);
      run.trace.latencyMs = Number.isFinite(startedAt)
        ? Math.max(0, this.options.now().getTime() - startedAt)
        : 0;
    }
    await this.options.runs.save(run.trace);
    return {
      runId: run.runId,
      ticketId: run.ticket.id,
      state: run.currentState,
      outcome,
      trace: structuredClone(run.trace),
    };
  }

  deriveCurrentState(trace: RunTrace): AgentState {
    let state: AgentState | undefined;
    for (const event of trace.events) {
      if (event.type === 'state_transition' && event.state) {
        state = event.state;
      }
    }
    return state ?? 'AwaitApproval';
  }

  traceTerminalState(trace: RunTrace): 'Closed' | 'Escalated' | null {
    let terminal: 'Closed' | 'Escalated' | null = null;
    for (const event of trace.events) {
      if (
        event.type === 'state_transition' &&
        (event.state === 'Closed' || event.state === 'Escalated')
      ) {
        terminal = event.state;
      }
    }
    return terminal;
  }

  traceHasApprovalDecision(trace: RunTrace, approvalId: string): boolean {
    return trace.events.some(
      (event) =>
        event.type === 'approval_decision' &&
        event.payload.approvalId === approvalId,
    );
  }

  traceHasSuccessfulAction(trace: RunTrace, approvalId: string): boolean {
    return trace.events.some(
      (event) =>
        event.type === 'action_executed' &&
        event.payload.approvalId === approvalId &&
        event.payload.ok === true,
    );
  }

  traceHasPassedVerification(trace: RunTrace, approvalId: string): boolean {
    return trace.events.some(
      (event) =>
        event.type === 'verification' &&
        event.payload.approvalId === approvalId &&
        event.payload.passed === true,
    );
  }
}
