import { Module } from '@nestjs/common';
import {
  AUTH_CONFIG,
  OIDC_CONFIG,
  OIDC_SERVICE,
  OIDC_SESSION_STORE,
  OidcClient,
  OidcPendingStore,
  OidcService,
  OidcSessionStore,
  createAuthConfig,
  createOidcConfig,
  type OidcConfig,
} from '../auth';

@Module({
  providers: [
    {
      provide: AUTH_CONFIG,
      useFactory: () => createAuthConfig(process.env),
    },
    {
      provide: OIDC_CONFIG,
      useFactory: () => createOidcConfig(process.env),
    },
    {
      provide: OIDC_SESSION_STORE,
      inject: [OIDC_CONFIG],
      useFactory: (config: OidcConfig) =>
        new OidcSessionStore(config.sessionTtlMs),
    },
    {
      provide: OIDC_SERVICE,
      inject: [OIDC_CONFIG, OIDC_SESSION_STORE],
      useFactory: (config: OidcConfig, sessions: OidcSessionStore) =>
        new OidcService({
          config,
          client: new OidcClient({ config }),
          sessions,
          pending: new OidcPendingStore(config.pendingTtlMs),
        }),
    },
  ],
  exports: [AUTH_CONFIG, OIDC_CONFIG, OIDC_SESSION_STORE, OIDC_SERVICE],
})
export class AuthModule {}
