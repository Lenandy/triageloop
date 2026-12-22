import type { PausedRunSnapshot } from '../contracts';

export interface PausedRunStore {
  save(snapshot: PausedRunSnapshot): Promise<void>;
  get(runId: string): Promise<PausedRunSnapshot | undefined>;
  delete(runId: string): Promise<void>;
  list(): Promise<PausedRunSnapshot[]>;
  reset(): Promise<void>;
}
