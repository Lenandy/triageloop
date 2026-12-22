import { join } from 'node:path';
import {
  PausedRunFileSchema,
  PausedRunSnapshotSchema,
  SCHEMA_VERSION,
  type PausedRunSnapshot,
} from '../contracts';
import type { PausedRunStore } from '../runs';
import {
  JsonFileError,
  readOptionalJsonFile,
  writeJsonFileAtomic,
} from './json-file';

export interface JsonPausedRunStoreOptions {
  runtimeDir: string;
}

export class JsonPausedRunStore implements PausedRunStore {
  private readonly filePath: string;

  constructor(options: JsonPausedRunStoreOptions) {
    this.filePath = join(options.runtimeDir, 'paused-runs.json');
  }

  async save(snapshot: PausedRunSnapshot): Promise<void> {
    const parsed = PausedRunSnapshotSchema.parse(snapshot);
    const runs = await this.loadRuns();
    const index = runs.findIndex((item) => item.runId === parsed.runId);
    if (index >= 0) {
      runs[index] = parsed;
    } else {
      runs.push(parsed);
    }
    await this.writeRuns(runs);
  }

  async get(runId: string): Promise<PausedRunSnapshot | undefined> {
    const runs = await this.loadRuns();
    return runs.find((item) => item.runId === runId);
  }

  async delete(runId: string): Promise<void> {
    const runs = await this.loadRuns();
    const filtered = runs.filter((item) => item.runId !== runId);
    if (filtered.length !== runs.length) {
      await this.writeRuns(filtered);
    }
  }

  async list(): Promise<PausedRunSnapshot[]> {
    return this.loadRuns();
  }

  async reset(): Promise<void> {
    await this.writeRuns([]);
  }

  private async loadRuns(): Promise<PausedRunSnapshot[]> {
    const raw = await readOptionalJsonFile(this.filePath);
    if (raw === undefined) {
      return [];
    }
    try {
      return PausedRunFileSchema.parse(raw).runs;
    } catch (error) {
      throw new JsonFileError(
        `Invalid paused runs file: ${this.filePath}`,
        this.filePath,
        error,
      );
    }
  }

  private async writeRuns(runs: PausedRunSnapshot[]): Promise<void> {
    await writeJsonFileAtomic(
      this.filePath,
      PausedRunFileSchema.parse({
        schemaVersion: SCHEMA_VERSION,
        runs,
      }),
    );
  }
}
