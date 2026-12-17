import type { RunTrace } from '../contracts';

export interface RunStore {
  save(trace: RunTrace): Promise<void>;
  get(runId: string): Promise<RunTrace | undefined>;
  list(): Promise<RunTrace[]>;
  reset(): Promise<void>;
}
