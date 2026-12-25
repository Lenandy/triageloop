import { appendFile, mkdir, readFile } from 'node:fs/promises';
import { dirname } from 'node:path';

export const AUDIT_LOG = 'TRIAGELOOP_AUDIT_LOG';

export type AuditAction =
  | 'ticket.create'
  | 'ticket.run'
  | 'ticket.stream'
  | 'approval.decide'
  | 'run.resume'
  | 'tenant.create'
  | 'tenant.reset'
  | 'auth.failure'
  | 'auth.forbidden'
  | 'rate.limited';

export interface AuditRecord {
  timestamp: string;
  action: AuditAction;
  method: string;
  path: string;
  statusCode: number;
  durationMs: number;
  tenantId?: string;
  userId?: string;
  role?: string;
}

const AUDIT_ACTIONS: ReadonlySet<string> = new Set<AuditAction>([
  'ticket.create',
  'ticket.run',
  'ticket.stream',
  'approval.decide',
  'run.resume',
  'tenant.create',
  'tenant.reset',
  'auth.failure',
  'auth.forbidden',
  'rate.limited',
]);

function isAuditRecord(value: unknown): value is AuditRecord {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const record = value as Record<string, unknown>;
  return (
    typeof record.timestamp === 'string' &&
    typeof record.action === 'string' &&
    AUDIT_ACTIONS.has(record.action) &&
    typeof record.method === 'string' &&
    typeof record.path === 'string' &&
    typeof record.statusCode === 'number' &&
    typeof record.durationMs === 'number'
  );
}

export class AuditLog {
  private queue: Promise<void> = Promise.resolve();

  constructor(private readonly logPath: string) {}

  record(record: AuditRecord): void {
    let line: string;
    try {
      line = `${JSON.stringify(record)}\n`;
    } catch {
      return;
    }
    this.queue = this.queue.then(async () => {
      try {
        await mkdir(dirname(this.logPath), { recursive: true });
        await appendFile(this.logPath, line, 'utf8');
      } catch {
        // Audit failures must not affect API responses or leak secrets.
      }
    });
  }

  async flush(): Promise<void> {
    await this.queue;
  }

  async readRecent(limit = 100): Promise<AuditRecord[]> {
    if (limit < 1) {
      return [];
    }
    await this.queue;
    let content: string;
    try {
      content = await readFile(this.logPath, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return [];
      }
      throw error;
    }
    const lines = content
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.length > 0);
    const records: AuditRecord[] = [];
    for (
      let index = lines.length - 1;
      index >= 0 && records.length < limit;
      index -= 1
    ) {
      try {
        const parsed: unknown = JSON.parse(lines[index]);
        if (isAuditRecord(parsed)) {
          records.push(parsed);
        }
      } catch {
        // Skip malformed audit lines; never fail the read on a partial log.
      }
    }
    return records;
  }
}
