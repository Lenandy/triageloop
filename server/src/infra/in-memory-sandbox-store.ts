import { SandboxStateSchema, type SandboxState } from '../contracts';
import type { SandboxStore } from '../tools';

export class InMemorySandboxStore implements SandboxStore {
  private state: SandboxState;

  constructor(private readonly initialState: SandboxState) {
    this.state = SandboxStateSchema.parse(structuredClone(initialState));
  }

  async read(): Promise<SandboxState> {
    return structuredClone(this.state);
  }

  async write(state: SandboxState): Promise<void> {
    this.state = SandboxStateSchema.parse(structuredClone(state));
  }

  async reset(): Promise<void> {
    this.state = SandboxStateSchema.parse(structuredClone(this.initialState));
  }
}
