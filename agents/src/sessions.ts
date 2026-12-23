import { randomUUID } from 'node:crypto';
import { MemorySession } from '@openai/agents';

export const SESSION_ID_PATTERN = /^[A-Za-z0-9._-]{1,64}$/;

export class InvalidSessionIdError extends Error {
  constructor() {
    super('Invalid sessionId');
    this.name = 'InvalidSessionIdError';
  }
}

export class SessionLimitError extends Error {
  constructor() {
    super('Too many active sessions');
    this.name = 'SessionLimitError';
  }
}

export interface SessionStoreOptions {
  ttlMs: number;
  maxSessions: number;
  now?: () => number;
}

interface SessionEntry {
  id: string;
  session: MemorySession;
  lastUsedAt: number;
  active: number;
  tail: Promise<void>;
}

export interface SessionContext {
  sessionId: string;
  session: MemorySession;
}

export class SessionStore {
  private readonly entries = new Map<string, SessionEntry>();
  private readonly now: () => number;

  constructor(private readonly options: SessionStoreOptions) {
    this.now = options.now ?? (() => Date.now());
  }

  async run<T>(
    requestedId: string | undefined,
    task: (context: SessionContext) => Promise<T>,
  ): Promise<T> {
    this.cleanup();
    const raw = requestedId?.trim();
    const id = raw ? this.validate(raw) : `sess-${randomUUID()}`;
    let entry = this.entries.get(id);
    if (entry && this.isExpired(entry)) {
      this.entries.delete(id);
      entry = undefined;
    }
    if (!entry) {
      this.ensureCapacity();
      entry = {
        id,
        session: new MemorySession(),
        lastUsedAt: this.now(),
        active: 0,
        tail: Promise.resolve(),
      };
      this.entries.set(id, entry);
    }
    return this.enqueue(entry, task);
  }

  private validate(id: string): string {
    if (!SESSION_ID_PATTERN.test(id)) {
      throw new InvalidSessionIdError();
    }
    return id;
  }

  private isExpired(entry: SessionEntry): boolean {
    return (
      entry.active === 0 &&
      this.now() - entry.lastUsedAt > this.options.ttlMs
    );
  }

  private cleanup(): void {
    for (const [id, entry] of this.entries) {
      if (this.isExpired(entry)) {
        this.entries.delete(id);
      }
    }
  }

  private ensureCapacity(): void {
    if (this.entries.size < this.options.maxSessions) {
      return;
    }
    let oldest: SessionEntry | undefined;
    for (const entry of this.entries.values()) {
      if (
        entry.active === 0 &&
        (!oldest || entry.lastUsedAt < oldest.lastUsedAt)
      ) {
        oldest = entry;
      }
    }
    if (!oldest) {
      throw new SessionLimitError();
    }
    this.entries.delete(oldest.id);
  }

  private async enqueue<T>(
    entry: SessionEntry,
    task: (context: SessionContext) => Promise<T>,
  ): Promise<T> {
    const previous = entry.tail;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const tail = previous.catch(() => undefined).then(() => gate);
    entry.tail = tail;
    entry.active += 1;
    entry.lastUsedAt = this.now();
    await previous.catch(() => undefined);
    try {
      return await task({ sessionId: entry.id, session: entry.session });
    } finally {
      entry.active = Math.max(0, entry.active - 1);
      entry.lastUsedAt = this.now();
      release();
    }
  }
}
