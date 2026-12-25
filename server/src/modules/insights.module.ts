import { Module } from '@nestjs/common';
import { join } from 'node:path';
import {
  AUTH_CONFIG,
  OIDC_SERVICE,
  type AuthConfig,
  type OidcService,
} from '../auth';
import { createDefaultRetriever } from '../composition/app-runtime';
import { loadSandboxDocs } from '../infra';
import {
  EVALUATION_REPORT_SERVICE,
  EvaluationReportService,
  KNOWLEDGE_SERVICE,
  KnowledgeService,
  SYSTEM_INFO_SERVICE,
  SystemInfoService,
  extractModelFileName,
} from '../insights';
import { AuthModule } from './auth.module';
import { RuntimeModule } from './runtime.module';
import {
  RUNTIME_SETTINGS,
  type RuntimeSettings,
} from './runtime-settings';

@Module({
  imports: [RuntimeModule, AuthModule],
  providers: [
    {
      provide: EVALUATION_REPORT_SERVICE,
      inject: [RUNTIME_SETTINGS],
      useFactory: (settings: RuntimeSettings) =>
        new EvaluationReportService({
          reportsDir: join(settings.projectRoot, 'evals', 'reports'),
        }),
    },
    {
      provide: KNOWLEDGE_SERVICE,
      inject: [RUNTIME_SETTINGS],
      useFactory: async (settings: RuntimeSettings) => {
        const chunks = await loadSandboxDocs(settings.docsDir);
        const embeddingModel = extractModelFileName(
          settings.env.EMBEDDING_MODEL_PATH,
        );
        return new KnowledgeService({
          chunks,
          retriever: createDefaultRetriever(chunks, settings.env),
          strategy: embeddingModel ? 'hybrid' : 'bm25',
          embeddingModel,
        });
      },
    },
    {
      provide: SYSTEM_INFO_SERVICE,
      inject: [RUNTIME_SETTINGS, AUTH_CONFIG, OIDC_SERVICE],
      useFactory: (
        settings: RuntimeSettings,
        authConfig: AuthConfig,
        oidc: OidcService,
      ) =>
        new SystemInfoService({
          env: settings.env,
          authEnabled: Boolean(authConfig?.enabled || oidc?.enabled),
          oidcEnabled: Boolean(oidc?.enabled),
          storageKind: settings.storageKind,
        }),
    },
  ],
  exports: [
    EVALUATION_REPORT_SERVICE,
    KNOWLEDGE_SERVICE,
    SYSTEM_INFO_SERVICE,
  ],
})
export class InsightsModule {}
