import { appendFile, mkdir } from 'node:fs/promises';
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
}
