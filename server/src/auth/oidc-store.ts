import { createHash, randomBytes } from 'node:crypto';
import type { AuthPrincipal } from './auth-config';

export interface PendingAuthorization {
  state: string;
  nonce: string;
  codeVerifier: string;
  codeChallenge: string;
  expiresAt: number;
}

export interface ConsumedAuthorization {
  nonce: string;
  codeVerifier: string;
}

export interface OidcSessionRecord {
  principal: AuthPrincipal;
  expiresAt: number;
}

function randomToken(bytes: number): string {
  return randomBytes(bytes).toString('base64url');
}

function pruneEntries<T extends { expiresAt: number }>(
  map: Map<string, T>,
  nowMs: number,
): void {
  for (const [key, entry] of map) {
    if (entry.expiresAt <= nowMs) {
      map.delete(key);
    }
  }
}

export class OidcPendingStore {
  private readonly pending = new Map<
    string,
    Omit<PendingAuthorization, 'codeChallenge'> & { codeChallenge: string }
  >();

  constructor(private readonly ttlMs: number) {}

  create(nowMs: number): PendingAuthorization {
    if (this.pending.size > 500) {
      pruneEntries(this.pending, nowMs);
    }
    const state = randomToken(24);
    const nonce = randomToken(24);
    const codeVerifier = randomToken(32);
    const codeChallenge = createHash('sha256')
      .update(codeVerifier, 'ascii')
      .digest('base64url');
    const record: PendingAuthorization = {
      state,
      nonce,
      codeVerifier,
      codeChallenge,
      expiresAt: nowMs + this.ttlMs,
    };
    this.pending.set(state, record);
    return record;
  }

  consume(state: string, nowMs: number): ConsumedAuthorization | undefined {
    const record = this.pending.get(state);
    this.pending.delete(state);
    if (!record || record.expiresAt <= nowMs) {
      return undefined;
    }
    return { nonce: record.nonce, codeVerifier: record.codeVerifier };
  }
}

export class OidcSessionStore {
  private readonly sessions = new Map<string, OidcSessionRecord>();

  constructor(private readonly ttlMs: number) {}

  create(principal: AuthPrincipal, nowMs: number): string {
    if (this.sessions.size > 1000) {
      pruneEntries(this.sessions, nowMs);
    }
    const token = randomToken(32);
    this.sessions.set(token, {
      principal: { ...principal },
      expiresAt: nowMs + this.ttlMs,
    });
    return token;
  }

  get(token: string, nowMs: number): AuthPrincipal | undefined {
    const record = this.sessions.get(token);
    if (!record || record.expiresAt <= nowMs) {
      if (record) {
        this.sessions.delete(token);
      }
      return undefined;
    }
    return { ...record.principal };
  }

  revoke(token: string): void {
    this.sessions.delete(token);
  }

  clear(): void {
    this.sessions.clear();
  }
}

export function parseCookieValue(
  cookieHeader: string | undefined,
  name: string,
): string | undefined {
  if (!cookieHeader) {
    return undefined;
  }
  for (const part of cookieHeader.split(';')) {
    const separator = part.indexOf('=');
    if (separator < 0) {
      continue;
    }
    if (part.slice(0, separator).trim() === name) {
      const value = part.slice(separator + 1).trim();
      if (value.length > 0) {
        return value;
      }
    }
  }
  return undefined;
}

export function serializeCookie(
  name: string,
  value: string,
  options: { maxAgeSeconds: number; secure: boolean },
): string {
  // Values are generated base64url tokens; encode defensively anyway.
  const encoded = encodeURIComponent(value);
  const parts = [
    `${name}=${encoded}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${Math.max(0, Math.trunc(options.maxAgeSeconds))}`,
  ];
  if (options.secure) {
    parts.push('Secure');
  }
  return parts.join('; ');
}
