import { join } from 'node:path';
import { SandboxStateSchema, type SandboxState } from '../contracts';
import type { SandboxStore } from '../tools';
import {
  JsonFileError,
  readOptionalJsonFile,
  writeJsonFileAtomic,
} from './json-file';
import { loadSandboxSeed } from './seed-loader';

export interface JsonSandboxStoreOptions {
  runtimeDir: string;
  seedDir: string;
}

export class JsonSandboxStore implements SandboxStore {
  private readonly filePath: string;

  constructor(private readonly options: JsonSandboxStoreOptions) {
    this.filePath = join(options.runtimeDir, 'sandbox.json');
  }

  async read(): Promise<SandboxState> {
    const raw = await readOptionalJsonFile(this.filePath);
    if (raw === undefined) {
      throw new JsonFileError(
        `Runtime sandbox file not found: ${this.filePath}. Run sandbox reset first.`,
        this.filePath,
      );
    }
    return SandboxStateSchema.parse(raw);
  }

  async write(state: SandboxState): Promise<void> {
    const parsed = SandboxStateSchema.parse(state);
    await writeJsonFileAtomic(this.filePath, parsed);
  }

  async reset(): Promise<void> {
    const seed = await loadSandboxSeed(this.options.seedDir);
    await this.write(seed.sandbox);
  }
}
