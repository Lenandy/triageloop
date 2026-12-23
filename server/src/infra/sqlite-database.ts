import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export type RuntimeStoreKind = 'json' | 'sqlite';

export const SQLITE_RUNTIME_FILE = 'triageloop.sqlite';
export const DEFAULT_SQLITE_BUSY_TIMEOUT_MS = 5000;

export class RuntimeStoreConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RuntimeStoreConfigError';
  }
}

export class SqliteRuntimeError extends Error {
  constructor(
    message: string,
    readonly dbPath: string,
    cause?: unknown,
  ) {
    super(message);
    this.name = 'SqliteRuntimeError';
    if (cause !== undefined) {
      this.cause = cause;
    }
  }
}

export function resolveRuntimeStoreKind(
  env: NodeJS.ProcessEnv = process.env,
): RuntimeStoreKind {
  const raw = env.TRIAGELOOP_RUNTIME_STORE?.trim().toLowerCase();
  if (!raw || raw === 'json') {
    return 'json';
  }
  if (raw === 'sqlite') {
    return 'sqlite';
  }
  throw new RuntimeStoreConfigError(
    `Unsupported TRIAGELOOP_RUNTIME_STORE "${raw}"; expected "json" or "sqlite"`,
  );
}

export function sqliteRuntimePath(runtimeDir: string): string {
  return join(runtimeDir, SQLITE_RUNTIME_FILE);
}

export interface SqliteDatabaseOptions {
  runtimeDir: string;
  readOnly?: boolean;
  busyTimeoutMs?: number;
}

export function openSqliteDatabase(
  options: SqliteDatabaseOptions,
): DatabaseSync {
  const dbPath = sqliteRuntimePath(options.runtimeDir);
  const busyTimeoutMs =
    options.busyTimeoutMs ?? DEFAULT_SQLITE_BUSY_TIMEOUT_MS;

  if (options.readOnly) {
    if (!existsSync(dbPath)) {
      throw new SqliteRuntimeError(
        `Runtime SQLite database not found: ${dbPath}. Run sandbox reset first.`,
        dbPath,
      );
    }
    const db = new DatabaseSync(dbPath, { readOnly: true });
    try {
      db.exec(`PRAGMA busy_timeout = ${busyTimeoutMs}`);
      return db;
    } catch (error) {
      db.close();
      throw new SqliteRuntimeError(
        `Failed to open SQLite runtime database: ${dbPath}`,
        dbPath,
        error,
      );
    }
  }

  mkdirSync(options.runtimeDir, { recursive: true });
  const db = new DatabaseSync(dbPath);
  try {
    db.exec(`PRAGMA busy_timeout = ${busyTimeoutMs}`);
    db.exec('PRAGMA journal_mode = WAL');
    db.exec('PRAGMA foreign_keys = ON');
    ensureSqliteSchema(db);
    return db;
  } catch (error) {
    db.close();
    throw new SqliteRuntimeError(
      `Failed to initialize SQLite runtime database: ${dbPath}`,
      dbPath,
      error,
    );
  }
}

export function withSqliteDatabase<T>(
  options: SqliteDatabaseOptions,
  operation: (db: DatabaseSync) => T,
): T {
  const dbPath = sqliteRuntimePath(options.runtimeDir);
  const db = openSqliteDatabase(options);
  try {
    return operation(db);
  } catch (error) {
    if (error instanceof SqliteRuntimeError) {
      throw error;
    }
    throw new SqliteRuntimeError(
      `SQLite runtime operation failed: ${dbPath}`,
      dbPath,
      error,
    );
  } finally {
    db.close();
  }
}

export function runSqliteTransaction<T>(
  db: DatabaseSync,
  operation: () => T,
): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = operation();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // Ignore rollback failure so the original error is preserved.
    }
    throw error;
  }
}

export function parseStoredJson(
  raw: unknown,
  context: string,
  dbPath: string,
): unknown {
  if (typeof raw !== 'string') {
    throw new SqliteRuntimeError(
      `Invalid SQLite record for ${context}: expected JSON text`,
      dbPath,
    );
  }
  try {
    return JSON.parse(raw) as unknown;
  } catch (error) {
    throw new SqliteRuntimeError(
      `Invalid JSON stored in SQLite for ${context}`,
      dbPath,
      error,
    );
  }
}

export function ensureSqliteSchema(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS sandbox_state (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      state_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS tickets (
      id TEXT PRIMARY KEY,
      data_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS approvals (
      id TEXT PRIMARY KEY,
      run_id TEXT NOT NULL,
      data_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_approvals_run_id
      ON approvals (run_id);

    CREATE TABLE IF NOT EXISTS runs (
      run_id TEXT PRIMARY KEY,
      ticket_id TEXT NOT NULL,
      started_at TEXT NOT NULL,
      data_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_runs_started_at
      ON runs (started_at);

    CREATE TABLE IF NOT EXISTS paused_runs (
      run_id TEXT PRIMARY KEY,
      ticket_id TEXT NOT NULL,
      approval_id TEXT NOT NULL,
      data_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `);
}
