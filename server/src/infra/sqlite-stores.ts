import type { DatabaseSync } from 'node:sqlite';
import {
  ApprovalRequestSchema,
  PausedRunSnapshotSchema,
  RunTraceSchema,
  SandboxStateSchema,
  TicketSchema,
  type ApprovalRequest,
  type PausedRunSnapshot,
  type RunTrace,
  type SandboxState,
  type Ticket,
} from '../contracts';
import type { ApprovalStore } from '../approvals';
import type { PausedRunStore, RunStore } from '../runs';
import type { TicketStore } from '../tickets';
import type { SandboxStore } from '../tools';
import { loadSandboxSeed, type LoadedSandboxSeed } from './seed-loader';
import {
  parseStoredJson,
  runSqliteTransaction,
  sqliteRuntimePath,
  SqliteRuntimeError,
  withSqliteDatabase,
  type SqliteDatabaseOptions,
} from './sqlite-database';

export interface SqliteSeedStoreOptions extends SqliteDatabaseOptions {
  seedDir: string;
}

function parseRow<T>(
  schema: { parse(input: unknown): T },
  raw: unknown,
  context: string,
  dbPath: string,
): T {
  const parsed = parseStoredJson(raw, context, dbPath);
  try {
    return schema.parse(parsed);
  } catch (error) {
    throw new SqliteRuntimeError(
      `Invalid SQLite record for ${context}: schema validation failed`,
      dbPath,
      error,
    );
  }
}

function writeTimestamp(): string {
  return new Date().toISOString();
}

function assertRunId(runId: string): void {
  if (!/^[A-Za-z0-9._-]+$/.test(runId)) {
    throw new Error(`Invalid runId for trace storage: ${runId}`);
  }
}

function readRow(
  db: DatabaseSync,
  sql: string,
  parameter: string,
): { data_json?: unknown } | undefined {
  return db.prepare(sql).get(parameter) as
    | { data_json?: unknown }
    | undefined;
}

function readRows(db: DatabaseSync, sql: string): Array<{ data_json?: unknown }> {
  return db.prepare(sql).all() as Array<{ data_json?: unknown }>;
}

export class SqliteSandboxStore implements SandboxStore {
  private readonly dbPath: string;

  constructor(private readonly options: SqliteSeedStoreOptions) {
    this.dbPath = sqliteRuntimePath(options.runtimeDir);
  }

  async read(): Promise<SandboxState> {
    return withSqliteDatabase(this.options, (db) => {
      const row = db
        .prepare('SELECT state_json AS data_json FROM sandbox_state WHERE id = 1')
        .get() as { data_json?: unknown } | undefined;
      if (!row) {
        throw new SqliteRuntimeError(
          `Runtime sandbox state not found in SQLite database: ${this.dbPath}. Run sandbox reset first.`,
          this.dbPath,
        );
      }
      return parseRow(
        SandboxStateSchema,
        row.data_json,
        'sandbox_state',
        this.dbPath,
      );
    });
  }

  async write(state: SandboxState): Promise<void> {
    const parsed = SandboxStateSchema.parse(state);
    withSqliteDatabase(this.options, (db) => {
      db.prepare(
        `INSERT INTO sandbox_state (id, state_json, updated_at)
         VALUES (1, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           state_json = excluded.state_json,
           updated_at = excluded.updated_at`,
      ).run(JSON.stringify(parsed), writeTimestamp());
    });
  }

  async reset(): Promise<void> {
    const seed = await loadSandboxSeed(this.options.seedDir);
    await this.write(seed.sandbox);
  }
}

export class SqliteTicketStore implements TicketStore {
  private readonly dbPath: string;

  constructor(private readonly options: SqliteSeedStoreOptions) {
    this.dbPath = sqliteRuntimePath(options.runtimeDir);
  }

  async get(ticketId: string): Promise<Ticket | undefined> {
    return withSqliteDatabase(this.options, (db) => {
      const row = readRow(
        db,
        'SELECT data_json FROM tickets WHERE id = ?',
        ticketId,
      );
      if (!row) {
        return undefined;
      }
      return parseRow(TicketSchema, row.data_json, 'tickets', this.dbPath);
    });
  }

  async save(ticket: Ticket): Promise<void> {
    const parsed = TicketSchema.parse(ticket);
    withSqliteDatabase(this.options, (db) => {
      db.prepare(
        `INSERT INTO tickets (id, data_json, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           data_json = excluded.data_json,
           updated_at = excluded.updated_at`,
      ).run(parsed.id, JSON.stringify(parsed), writeTimestamp());
    });
  }

  async list(): Promise<Ticket[]> {
    return withSqliteDatabase(this.options, (db) =>
      readRows(db, 'SELECT data_json FROM tickets ORDER BY rowid').map((row) =>
        parseRow(TicketSchema, row.data_json, 'tickets', this.dbPath),
      ),
    );
  }

  async reset(): Promise<void> {
    const seed = await loadSandboxSeed(this.options.seedDir);
    const tickets = seed.tickets.map((ticket) => TicketSchema.parse(ticket));
    const timestamp = writeTimestamp();
    withSqliteDatabase(this.options, (db) => {
      runSqliteTransaction(db, () => {
        db.exec('DELETE FROM tickets');
        const insert = db.prepare(
          'INSERT INTO tickets (id, data_json, updated_at) VALUES (?, ?, ?)',
        );
        for (const ticket of tickets) {
          insert.run(ticket.id, JSON.stringify(ticket), timestamp);
        }
      });
    });
  }
}

export class SqliteApprovalStore implements ApprovalStore {
  private readonly dbPath: string;

  constructor(private readonly options: SqliteDatabaseOptions) {
    this.dbPath = sqliteRuntimePath(options.runtimeDir);
  }

  async get(approvalId: string): Promise<ApprovalRequest | undefined> {
    return withSqliteDatabase(this.options, (db) => {
      const row = readRow(
        db,
        'SELECT data_json FROM approvals WHERE id = ?',
        approvalId,
      );
      if (!row) {
        return undefined;
      }
      return parseRow(
        ApprovalRequestSchema,
        row.data_json,
        'approvals',
        this.dbPath,
      );
    });
  }

  async save(request: ApprovalRequest): Promise<void> {
    const parsed = ApprovalRequestSchema.parse(request);
    withSqliteDatabase(this.options, (db) => {
      db.prepare(
        `INSERT INTO approvals (id, run_id, data_json, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           run_id = excluded.run_id,
           data_json = excluded.data_json,
           updated_at = excluded.updated_at`,
      ).run(
        parsed.id,
        parsed.runId,
        JSON.stringify(parsed),
        writeTimestamp(),
      );
    });
  }

  async list(): Promise<ApprovalRequest[]> {
    return withSqliteDatabase(this.options, (db) =>
      readRows(db, 'SELECT data_json FROM approvals ORDER BY rowid').map((row) =>
        parseRow(ApprovalRequestSchema, row.data_json, 'approvals', this.dbPath),
      ),
    );
  }

  async listByRun(runId: string): Promise<ApprovalRequest[]> {
    return withSqliteDatabase(this.options, (db) =>
      (
        db
          .prepare(
            'SELECT data_json FROM approvals WHERE run_id = ? ORDER BY rowid',
          )
          .all(runId) as Array<{ data_json?: unknown }>
      ).map((row) =>
        parseRow(ApprovalRequestSchema, row.data_json, 'approvals', this.dbPath),
      ),
    );
  }

  async reset(): Promise<void> {
    withSqliteDatabase(this.options, (db) => {
      db.exec('DELETE FROM approvals');
    });
  }
}

export class SqliteRunStore implements RunStore {
  private readonly dbPath: string;

  constructor(private readonly options: SqliteDatabaseOptions) {
    this.dbPath = sqliteRuntimePath(options.runtimeDir);
  }

  async save(trace: RunTrace): Promise<void> {
    const parsed = RunTraceSchema.parse(trace);
    assertRunId(parsed.runId);
    withSqliteDatabase(this.options, (db) => {
      db.prepare(
        `INSERT INTO runs (run_id, ticket_id, started_at, data_json, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(run_id) DO UPDATE SET
           ticket_id = excluded.ticket_id,
           started_at = excluded.started_at,
           data_json = excluded.data_json,
           updated_at = excluded.updated_at`,
      ).run(
        parsed.runId,
        parsed.ticketId,
        parsed.startedAt,
        JSON.stringify(parsed),
        writeTimestamp(),
      );
    });
  }

  async get(runId: string): Promise<RunTrace | undefined> {
    assertRunId(runId);
    return withSqliteDatabase(this.options, (db) => {
      const row = readRow(
        db,
        'SELECT data_json FROM runs WHERE run_id = ?',
        runId,
      );
      if (!row) {
        return undefined;
      }
      return parseRow(RunTraceSchema, row.data_json, 'runs', this.dbPath);
    });
  }

  async list(): Promise<RunTrace[]> {
    return withSqliteDatabase(this.options, (db) =>
      readRows(
        db,
        'SELECT data_json FROM runs ORDER BY started_at, run_id',
      ).map((row) =>
        parseRow(RunTraceSchema, row.data_json, 'runs', this.dbPath),
      ),
    );
  }

  async reset(): Promise<void> {
    withSqliteDatabase(this.options, (db) => {
      db.exec('DELETE FROM runs');
    });
  }
}

export class SqlitePausedRunStore implements PausedRunStore {
  private readonly dbPath: string;

  constructor(private readonly options: SqliteDatabaseOptions) {
    this.dbPath = sqliteRuntimePath(options.runtimeDir);
  }

  async save(snapshot: PausedRunSnapshot): Promise<void> {
    const parsed = PausedRunSnapshotSchema.parse(snapshot);
    withSqliteDatabase(this.options, (db) => {
      db.prepare(
        `INSERT INTO paused_runs (run_id, ticket_id, approval_id, data_json, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(run_id) DO UPDATE SET
           ticket_id = excluded.ticket_id,
           approval_id = excluded.approval_id,
           data_json = excluded.data_json,
           updated_at = excluded.updated_at`,
      ).run(
        parsed.runId,
        parsed.ticketId,
        parsed.approvalId,
        JSON.stringify(parsed),
        writeTimestamp(),
      );
    });
  }

  async get(runId: string): Promise<PausedRunSnapshot | undefined> {
    return withSqliteDatabase(this.options, (db) => {
      const row = readRow(
        db,
        'SELECT data_json FROM paused_runs WHERE run_id = ?',
        runId,
      );
      if (!row) {
        return undefined;
      }
      return parseRow(
        PausedRunSnapshotSchema,
        row.data_json,
        'paused_runs',
        this.dbPath,
      );
    });
  }

  async delete(runId: string): Promise<void> {
    withSqliteDatabase(this.options, (db) => {
      db.prepare('DELETE FROM paused_runs WHERE run_id = ?').run(runId);
    });
  }

  async list(): Promise<PausedRunSnapshot[]> {
    return withSqliteDatabase(this.options, (db) =>
      readRows(db, 'SELECT data_json FROM paused_runs ORDER BY rowid').map(
        (row) =>
          parseRow(
            PausedRunSnapshotSchema,
            row.data_json,
            'paused_runs',
            this.dbPath,
          ),
      ),
    );
  }

  async reset(): Promise<void> {
    withSqliteDatabase(this.options, (db) => {
      db.exec('DELETE FROM paused_runs');
    });
  }
}

export interface ResetSqliteRuntimeOptions {
  runtimeDir: string;
  seed: LoadedSandboxSeed;
  all?: boolean;
}

export async function resetSqliteRuntimeData(
  options: ResetSqliteRuntimeOptions,
): Promise<string> {
  const sandbox = SandboxStateSchema.parse(options.seed.sandbox);
  const tickets = options.seed.tickets.map((ticket) =>
    TicketSchema.parse(ticket),
  );
  const timestamp = writeTimestamp();

  withSqliteDatabase({ runtimeDir: options.runtimeDir }, (db) => {
    runSqliteTransaction(db, () => {
      db.exec(
        'DELETE FROM sandbox_state; DELETE FROM tickets; DELETE FROM approvals; DELETE FROM paused_runs;',
      );
      if (options.all) {
        db.exec('DELETE FROM runs');
      }
      db.prepare(
        'INSERT INTO sandbox_state (id, state_json, updated_at) VALUES (1, ?, ?)',
      ).run(JSON.stringify(sandbox), timestamp);
      const insertTicket = db.prepare(
        'INSERT INTO tickets (id, data_json, updated_at) VALUES (?, ?, ?)',
      );
      for (const ticket of tickets) {
        insertTicket.run(ticket.id, JSON.stringify(ticket), timestamp);
      }
    });
  });

  return sqliteRuntimePath(options.runtimeDir);
}
