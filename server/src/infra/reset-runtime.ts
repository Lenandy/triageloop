import { mkdir, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import {
  ApprovalFileSchema,
  PausedRunFileSchema,
  SCHEMA_VERSION,
  SandboxStateSchema,
  TicketSeedFileSchema,
} from '../contracts';
import { writeJsonFileAtomic } from './json-file';
import { loadSandboxSeed } from './seed-loader';
import { resetSqliteRuntimeData } from './sqlite-stores';

export interface ResetRuntimeOptions {
  runtimeDir: string;
  seedDir: string;
  all?: boolean;
}

export interface ResetRuntimeResult {
  runtimeDir: string;
  resetFiles: string[];
  clearedTraces: boolean;
}

export async function resetRuntimeData(
  options: ResetRuntimeOptions,
): Promise<ResetRuntimeResult> {
  return resetRuntimeDataInternal(options, true);
}

export async function resetRuntimeDataOnly(
  options: ResetRuntimeOptions,
): Promise<ResetRuntimeResult> {
  return resetRuntimeDataInternal(options, false);
}

async function resetRuntimeDataInternal(
  options: ResetRuntimeOptions,
  includeTenants: boolean,
): Promise<ResetRuntimeResult> {
  const { runtimeDir, seedDir, all = false } = options;

  // Load and validate the seed before deleting anything so a broken seed
  // cannot wipe existing runtime data or traces.
  const seed = await loadSandboxSeed(seedDir);
  const sandbox = SandboxStateSchema.parse(seed.sandbox);
  const ticketsFile = TicketSeedFileSchema.parse({
    schemaVersion: SCHEMA_VERSION,
    tickets: seed.tickets,
  });
  const approvalsFile = ApprovalFileSchema.parse({
    schemaVersion: SCHEMA_VERSION,
    approvals: [],
  });
  const pausedRunsFile = PausedRunFileSchema.parse({
    schemaVersion: SCHEMA_VERSION,
    runs: [],
  });

  if (all) {
    await rm(runtimeDir, { recursive: true, force: true });
  }
  await mkdir(runtimeDir, { recursive: true });

  const sandboxPath = join(runtimeDir, 'sandbox.json');
  const ticketsPath = join(runtimeDir, 'tickets.json');
  const approvalsPath = join(runtimeDir, 'approvals.json');
  const pausedRunsPath = join(runtimeDir, 'paused-runs.json');

  await writeJsonFileAtomic(sandboxPath, sandbox);
  await writeJsonFileAtomic(ticketsPath, ticketsFile);
  await writeJsonFileAtomic(approvalsPath, approvalsFile);
  await writeJsonFileAtomic(pausedRunsPath, pausedRunsFile);
  const sqlitePath = await resetSqliteRuntimeData({
    runtimeDir,
    seed,
    all,
  });
  const resetFiles = [
    sandboxPath,
    ticketsPath,
    approvalsPath,
    pausedRunsPath,
    sqlitePath,
  ];

  if (includeTenants) {
    const tenantsDir = join(runtimeDir, 'tenants');
    let tenantEntries: Array<{ name: string; isDirectory(): boolean }> = [];
    try {
      tenantEntries = await readdir(tenantsDir, { withFileTypes: true });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        throw error;
      }
    }
    for (const entry of tenantEntries) {
      if (!entry.isDirectory()) {
        continue;
      }
      const tenantResult = await resetRuntimeDataInternal(
        { runtimeDir: join(tenantsDir, entry.name), seedDir, all },
        false,
      );
      resetFiles.push(...tenantResult.resetFiles);
    }
  }

  return {
    runtimeDir,
    resetFiles,
    clearedTraces: all,
  };
}
