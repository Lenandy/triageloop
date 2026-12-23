import { createHash, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';

export type AuthRole = 'admin' | 'agent' | 'viewer';

export interface AuthPrincipal {
  tenantId: string;
  userId: string;
  role: AuthRole;
}

export const AUTH_CONFIG = 'TRIAGELOOP_AUTH_CONFIG';

export const TENANT_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

export const DEFAULT_LOCAL_PRINCIPAL: AuthPrincipal = {
  tenantId: 'default',
  userId: 'local',
  role: 'admin',
};

export class AuthConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AuthConfigError';
  }
}

const AuthTokenEntrySchema = z.object({
  token: z.string().min(1),
  tenantId: z.string().regex(TENANT_ID_PATTERN),
  userId: z.string().min(1),
  role: z.enum(['admin', 'agent', 'viewer']),
});

const AuthTokenEntriesSchema = z.array(AuthTokenEntrySchema);

export type AuthTokenEntry = z.infer<typeof AuthTokenEntrySchema>;

interface StoredAuthTokenEntry {
  digest: Buffer;
  principal: AuthPrincipal;
}

function digestToken(token: string): Buffer {
  return createHash('sha256').update(token, 'utf8').digest();
}

export class AuthConfig {
  readonly enabled: boolean;
  private readonly entries: readonly StoredAuthTokenEntry[];

  constructor(entries: readonly AuthTokenEntry[]) {
    this.entries = entries.map((entry) => ({
      digest: digestToken(entry.token),
      principal: {
        tenantId: entry.tenantId,
        userId: entry.userId,
        role: entry.role,
      },
    }));
    this.enabled = this.entries.length > 0;
  }

  authenticate(token: string): AuthPrincipal | undefined {
    if (!token || this.entries.length === 0) {
      return undefined;
    }
    const candidate = digestToken(token);
    let matched: StoredAuthTokenEntry | undefined;
    for (const entry of this.entries) {
      if (
        entry.digest.length === candidate.length &&
        timingSafeEqual(entry.digest, candidate)
      ) {
        matched = entry;
      }
    }
    return matched ? { ...matched.principal } : undefined;
  }
}

export function createAuthConfig(
  env: NodeJS.ProcessEnv = process.env,
): AuthConfig {
  const raw = env.TRIAGELOOP_AUTH_TOKENS;
  if (!raw || raw.trim().length === 0) {
    return new AuthConfig([]);
  }

  let decoded: unknown;
  try {
    decoded = JSON.parse(raw) as unknown;
  } catch {
    throw new AuthConfigError(
      'Invalid TRIAGELOOP_AUTH_TOKENS: must be a valid JSON array',
    );
  }

  const parsed = AuthTokenEntriesSchema.safeParse(decoded);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((issue) =>
        issue.path.length > 0
          ? `${issue.path.join('.')}: ${issue.message}`
          : issue.message,
      )
      .join('; ');
    throw new AuthConfigError(
      `Invalid TRIAGELOOP_AUTH_TOKENS: ${issues}`,
    );
  }

  const seenDigests = new Set<string>();
  for (const entry of parsed.data) {
    const key = digestToken(entry.token).toString('hex');
    if (seenDigests.has(key)) {
      throw new AuthConfigError(
        'Invalid TRIAGELOOP_AUTH_TOKENS: duplicate token configured',
      );
    }
    seenDigests.add(key);
  }

  return new AuthConfig(parsed.data);
}
