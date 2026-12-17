import { mkdir, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { RunTraceSchema, type RunTrace } from '../contracts';
import type { RunStore } from '../runs';
import {
  JsonFileError,
  readOptionalJsonFile,
  writeJsonFileAtomic,
} from './json-file';

export interface JsonRunStoreOptions {
  runtimeDir: string;
}

export class JsonRunStore implements RunStore {
  private readonly tracesDir: string;

  constructor(options: JsonRunStoreOptions) {
    this.tracesDir = join(options.runtimeDir, 'traces');
  }

  async save(trace: RunTrace): Promise<void> {
    const parsed = RunTraceSchema.parse(trace);
    const filePath = this.pathFor(parsed.runId);
    await writeJsonFileAtomic(filePath, parsed);
  }

  async get(runId: string): Promise<RunTrace | undefined> {
    const raw = await readOptionalJsonFile(this.pathFor(runId));
    if (raw === undefined) {
      return undefined;
    }
    return RunTraceSchema.parse(raw);
  }

  async list(): Promise<RunTrace[]> {
    let entries: string[];
    try {
      entries = await readdir(this.tracesDir);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return [];
      }
      throw new JsonFileError(
        `Failed to list trace directory: ${this.tracesDir}`,
        this.tracesDir,
        error,
      );
    }

    const traces: RunTrace[] = [];
    for (const entry of entries) {
      if (!entry.endsWith('.json')) {
        continue;
      }
      const raw = await readOptionalJsonFile(join(this.tracesDir, entry));
      if (raw !== undefined) {
        traces.push(RunTraceSchema.parse(raw));
      }
    }
    return traces.sort((left, right) =>
      left.startedAt.localeCompare(right.startedAt),
    );
  }

  async reset(): Promise<void> {
    await rm(this.tracesDir, { recursive: true, force: true });
    await mkdir(this.tracesDir, { recursive: true });
  }

  private pathFor(runId: string): string {
    if (!/^[A-Za-z0-9._-]+$/.test(runId)) {
      throw new Error(`Invalid runId for trace storage: ${runId}`);
    }
    return join(this.tracesDir, `${runId}.json`);
  }
}
