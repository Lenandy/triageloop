import type { AuthPrincipal } from './auth-config';
import type { OidcConfig } from './oidc-config';
import type { OidcClient } from './oidc-client';
import {
  mapOidcClaimsToPrincipal,
} from './oidc-client';
import {
  OidcPendingStore,
  OidcSessionStore,
  parseCookieValue,
  serializeCookie,
} from './oidc-store';

export class OidcStateError extends Error {
  constructor(message = 'Invalid OIDC login state') {
    super(message);
    this.name = 'OidcStateError';
  }
}

export interface OidcServiceOptions {
  config: OidcConfig;
  client: OidcClient;
  sessions: OidcSessionStore;
  pending?: OidcPendingStore;
  nowMs?: () => number;
}

export interface OidcLoginStartResult {
  authorizationUrl: string;
  stateCookie: string;
}

export interface OidcLoginCompleteResult {
  principal: AuthPrincipal;
  sessionCookie: string;
}

function stateCookieName(cookieName: string): string {
  return `${cookieName}_oidc_state`;
}

export class OidcService {
  readonly enabled: boolean;
  private readonly config: OidcConfig;
  private readonly client: OidcClient;
  private readonly sessions: OidcSessionStore;
  private readonly pending: OidcPendingStore;
  private readonly nowMs: () => number;

  constructor(options: OidcServiceOptions) {
    this.config = options.config;
    this.client = options.client;
    this.sessions = options.sessions;
    this.pending =
      options.pending ?? new OidcPendingStore(options.config.pendingTtlMs);
    this.nowMs = options.nowMs ?? Date.now;
    this.enabled = options.config.enabled;
  }

  get postLoginRedirect(): string {
    return this.config.postLoginRedirect;
  }

  async startLogin(): Promise<OidcLoginStartResult> {
    if (!this.enabled) {
      throw new OidcStateError('OIDC is not enabled');
    }
    const pending = this.pending.create(this.nowMs());
    const authorizationUrl =
      await this.client.buildAuthorizationUrl(pending);
    return {
      authorizationUrl,
      stateCookie: serializeCookie(
        stateCookieName(this.config.cookieName),
        pending.state,
        {
          maxAgeSeconds: Math.max(
            1,
            Math.floor(this.config.pendingTtlMs / 1000),
          ),
          secure: this.config.cookieSecure,
        },
      ),
    };
  }

  async completeLogin(input: {
    code: string;
    state: string;
    cookieHeader?: string;
  }): Promise<OidcLoginCompleteResult> {
    if (!this.enabled) {
      throw new OidcStateError('OIDC is not enabled');
    }
    const stateFromCookie = parseCookieValue(
      input.cookieHeader,
      stateCookieName(this.config.cookieName),
    );
    if (!input.state || !stateFromCookie || stateFromCookie !== input.state) {
      throw new OidcStateError();
    }
    const consumed = this.pending.consume(input.state, this.nowMs());
    if (!consumed) {
      throw new OidcStateError();
    }
    const idToken = await this.client.exchangeCode(
      input.code,
      consumed.codeVerifier,
    );
    const claims = await this.client.verifyIdToken(
      idToken,
      consumed.nonce,
    );
    const principal = mapOidcClaimsToPrincipal(claims, this.config);
    const sessionToken = this.sessions.create(principal, this.nowMs());
    return {
      principal,
      sessionCookie: serializeCookie(
        this.config.cookieName,
        sessionToken,
        {
          maxAgeSeconds: Math.max(
            1,
            Math.floor(this.config.sessionTtlMs / 1000),
          ),
          secure: this.config.cookieSecure,
        },
      ),
    };
  }

  readSession(cookieHeader: string | undefined): AuthPrincipal | undefined {
    if (!this.enabled) {
      return undefined;
    }
    const token = parseCookieValue(cookieHeader, this.config.cookieName);
    if (!token) {
      return undefined;
    }
    return this.sessions.get(token, this.nowMs());
  }

  revokeSession(cookieHeader: string | undefined): void {
    if (!this.enabled) {
      return;
    }
    const token = parseCookieValue(cookieHeader, this.config.cookieName);
    if (token) {
      this.sessions.revoke(token);
    }
  }

  clearSessionCookie(): string {
    return serializeCookie(this.config.cookieName, '', {
      maxAgeSeconds: 0,
      secure: this.config.cookieSecure,
    });
  }

  clearStateCookie(): string {
    return serializeCookie(
      stateCookieName(this.config.cookieName),
      '',
      { maxAgeSeconds: 0, secure: this.config.cookieSecure },
    );
  }
}
