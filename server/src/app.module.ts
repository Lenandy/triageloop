import { Module } from '@nestjs/common';
import { join } from 'node:path';
import {
  AdminController,
  ApprovalsController,
  AuthController,
  EvaluationsController,
  KnowledgeController,
  OidcController,
  OverviewController,
  RunsController,
  SystemController,
  TenantsController,
  TicketsController,
} from './api';
import { AppController } from './app.controller';
import {
  createDefaultRetriever,
  createTenantAwareTicketRuntimeService,
} from './app-runtime';
import { AppService } from './app.service';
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
} from './auth';
import {
  findProjectRoot,
  getDefaultDocsDir,
  getDefaultRuntimeDir,
  getDefaultSeedDir,
  loadSandboxDocs,
  resolveRuntimeStoreKind,
} from './infra';
import {
  EVALUATION_REPORT_SERVICE,
  EvaluationReportService,
  KNOWLEDGE_SERVICE,
  KnowledgeService,
  SYSTEM_INFO_SERVICE,
  SystemInfoService,
  extractModelFileName,
} from './insights';
import { TICKET_RUNTIME_SERVICE } from './runtime';
import {
  TENANT_ADMIN_CONFIG,
  TENANT_MANAGEMENT_SERVICE,
  TenantManagementService,
  createTenantAdminConfig,
  type TenantAdminConfig,
} from './tenants';
import {
  AUDIT_LOG,
  AuditLog,
  RateLimitGuard,
  SECURITY_CONFIG,
  createSecurityConfig,
  type SecurityConfig,
} from './security';

@Module({
  imports: [],
  controllers: [
    AppController,
    AuthController,
    OidcController,
    TicketsController,
    ApprovalsController,
    RunsController,
    TenantsController,
    OverviewController,
    EvaluationsController,
    KnowledgeController,
    SystemController,
    AdminController,
  ],
  providers: [
    AppService,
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
    {
      provide: SECURITY_CONFIG,
      useFactory: () =>
        createSecurityConfig(process.env, {
          defaultAuditLogPath: join(
            getDefaultRuntimeDir(),
            'audit',
            'audit.jsonl',
          ),
        }),
    },
    {
      provide: AUDIT_LOG,
      inject: [SECURITY_CONFIG],
      useFactory: (config: SecurityConfig) =>
        new AuditLog(config.auditLogPath),
    },
    RateLimitGuard,
    {
      provide: TENANT_ADMIN_CONFIG,
      useFactory: () => createTenantAdminConfig(process.env),
    },
    {
      provide: TICKET_RUNTIME_SERVICE,
      useFactory: () =>
        createTenantAwareTicketRuntimeService({
          allowUnconfiguredLlm: true,
        }),
    },
    {
      provide: TENANT_MANAGEMENT_SERVICE,
      inject: [TICKET_RUNTIME_SERVICE, TENANT_ADMIN_CONFIG, AUTH_CONFIG],
      useFactory: (
        runtime: Awaited<
          ReturnType<typeof createTenantAwareTicketRuntimeService>
        >,
        adminConfig: TenantAdminConfig,
        authConfig: Awaited<ReturnType<typeof createAuthConfig>>,
      ) =>
        new TenantManagementService({
          runtime,
          adminConfig,
          authConfig,
          runtimeDir: getDefaultRuntimeDir(),
          seedDir: getDefaultSeedDir(),
          storageKind: resolveRuntimeStoreKind(process.env),
        }),
    },
    {
      provide: EVALUATION_REPORT_SERVICE,
      useFactory: () =>
        new EvaluationReportService({
          reportsDir: join(findProjectRoot(), 'evals', 'reports'),
        }),
    },
    {
      provide: KNOWLEDGE_SERVICE,
      useFactory: async () => {
        const chunks = await loadSandboxDocs(getDefaultDocsDir());
        const embeddingModel = extractModelFileName(
          process.env.EMBEDDING_MODEL_PATH,
        );
        return new KnowledgeService({
          chunks,
          retriever: createDefaultRetriever(chunks, process.env),
          strategy: embeddingModel ? 'hybrid' : 'bm25',
          embeddingModel,
        });
      },
    },
    {
      provide: SYSTEM_INFO_SERVICE,
      inject: [AUTH_CONFIG, OIDC_SERVICE],
      useFactory: (
        authConfig: Awaited<ReturnType<typeof createAuthConfig>>,
        oidc: OidcService,
      ) =>
        new SystemInfoService({
          env: process.env,
          authEnabled: Boolean(authConfig?.enabled || oidc?.enabled),
          oidcEnabled: Boolean(oidc?.enabled),
          storageKind: resolveRuntimeStoreKind(process.env),
        }),
    },
  ],
})
export class AppModule {}
