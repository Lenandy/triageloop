import { RunTraceSchema, type RunTrace } from '../contracts';
import type { RunStore } from '../runs';

export class InMemoryRunStore implements RunStore {
  private readonly traces = new Map<string, RunTrace>();

  async save(trace: RunTrace): Promise<void> {
    const parsed = RunTraceSchema.parse(trace);
    this.traces.set(parsed.runId, structuredClone(parsed));
  }

  async get(runId: string): Promise<RunTrace | undefined> {
    const trace = this.traces.get(runId);
    return trace ? structuredClone(trace) : undefined;
  }

  async list(): Promise<RunTrace[]> {
    return [...this.traces.values()].map((trace) => structuredClone(trace));
  }

  async reset(): Promise<void> {
    this.traces.clear();
  }
}
