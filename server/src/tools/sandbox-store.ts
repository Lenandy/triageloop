import type { SandboxState } from '../contracts';

export interface SandboxStore {
  read(): Promise<SandboxState>;
  write(state: SandboxState): Promise<void>;
  reset(): Promise<void>;
}
