import { PROMPT_VERSION, SCHEMA_VERSION } from '../contracts';
import type { RuntimeStoreKind } from '../infra';

export const SYSTEM_INFO_SERVICE = 'TRIAGELOOP_SYSTEM_INFO_SERVICE';

export interface SystemInfoResponse {
  authEnabled: boolean;
  oidcEnabled: boolean;
  storageKind: RuntimeStoreKind;
  retrieval: {
    strategy: 'bm25' | 'hybrid';
    embeddingConfigured: boolean;
    embeddingModel: string | null;
  };
  llm: {
    provider: string;
    configured: boolean;
    model: string | null;
    promptVersion: string;
    schemaVersion: number;
  };
}

export interface SystemInfoServiceOptions {
  env: NodeJS.ProcessEnv;
  authEnabled: boolean;
  oidcEnabled: boolean;
  storageKind: RuntimeStoreKind;
}

export function extractModelFileName(
  rawPath: string | undefined,
): string | null {
  const trimmed = rawPath?.trim();
  if (!trimmed) {
    return null;
  }
  const parts = trimmed.split(/[\\/]/).filter((part) => part.length > 0);
  return parts.length > 0 ? parts[parts.length - 1] : null;
}

export function resolveRetrievalInfo(
  env: NodeJS.ProcessEnv,
): SystemInfoResponse['retrieval'] {
  const embeddingModel = extractModelFileName(env.EMBEDDING_MODEL_PATH);
  return {
    strategy: embeddingModel ? 'hybrid' : 'bm25',
    embeddingConfigured: embeddingModel !== null,
    embeddingModel,
  };
}

export class SystemInfoService {
  private readonly info: SystemInfoResponse;

  constructor(options: SystemInfoServiceOptions) {
    const env = options.env;
    const provider =
      env.LLM_PROVIDER?.trim() || 'openai-compatible';
    const model = env.LLM_MODEL?.trim() || null;
    const configured = Boolean(
      env.LLM_BASE_URL?.trim() && env.LLM_MODEL?.trim(),
    );
    this.info = {
      authEnabled: options.authEnabled,
      oidcEnabled: options.oidcEnabled,
      storageKind: options.storageKind,
      retrieval: resolveRetrievalInfo(env),
      llm: {
        provider,
        configured,
        model,
        promptVersion: PROMPT_VERSION,
        schemaVersion: SCHEMA_VERSION,
      },
    };
  }

  getInfo(): SystemInfoResponse {
    return {
      ...this.info,
      retrieval: { ...this.info.retrieval },
      llm: { ...this.info.llm },
    };
  }
}
