import {
  PausedRunSnapshotSchema,
  type PausedRunSnapshot,
} from '../contracts';
import type { PausedRunStore } from '../runs';

export class InMemoryPausedRunStore implements PausedRunStore {
  private readonly runs = new Map<string, PausedRunSnapshot>();

  async save(snapshot: PausedRunSnapshot): Promise<void> {
    const parsed = PausedRunSnapshotSchema.parse(snapshot);
    this.runs.set(parsed.runId, structuredClone(parsed));
  }

  async get(runId: string): Promise<PausedRunSnapshot | undefined> {
    const snapshot = this.runs.get(runId);
    return snapshot ? structuredClone(snapshot) : undefined;
  }

  async delete(runId: string): Promise<void> {
    this.runs.delete(runId);
  }

  async list(): Promise<PausedRunSnapshot[]> {
    return [...this.runs.values()].map((item) => structuredClone(item));
  }

  async reset(): Promise<void> {
    this.runs.clear();
  }
}
