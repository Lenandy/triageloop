import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { TicketAgent } from '../agent';
import {
  ApprovalService,
} from '../approvals';
import { InMemoryKeyedLock } from '../concurrency';
import {
  JsonApprovalStore,
  JsonPausedRunStore,
  JsonRunStore,
  JsonSandboxStore,
  JsonTicketStore,
  LlamaGgufEmbeddingProvider,
  SqliteApprovalStore,
  SqlitePausedRunStore,
  SqliteRunStore,
  SqliteSandboxStore,
  SqliteTicketStore,
  createOpenAiCompatibleLlmClientFromEnv,
  findProjectRoot,
  getDefaultDocsDir,
  getDefaultRuntimeDir,
  getDefaultSeedDir,
  loadSandboxDocs,
  resetRuntimeData,
  resolveRuntimeStoreKind,
  sqliteRuntimePath,
  type RuntimeStoreKind,
} from '../infra';
import {
  LlmConfigError,
  UnavailableLlmClient,
  type LlmClient,
} from '../llm';
import {
  Bm25Retriever,
  HybridRetriever,
  VectorIndex,
  type KnowledgeChunk,
  type Retriever,
} from '../rag';
import {
  InMemoryRunEventBus,
  TenantRuntimeRegistry,
  TicketRuntimeService,
  assertValidTenantId,
} from '../runtime';
import {
  createBuiltinTools,
  ToolRegistry,
} from '../tools';

export interface CreateDefaultRuntimeOptions {
  env?: NodeJS.ProcessEnv;
  runtimeDir?: string;
  seedDir?: string;
  docsDir?: string;
  runtimeStore?: RuntimeStoreKind;
  llm?: LlmClient;
  retriever?: Retriever;
  allowUnconfiguredLlm?: boolean;
  maxRepairAttempts?: number;
  contextMaxTokens?: number;
  now?: () => Date;
  runIdFactory?: () => string;
  approvalIdFactory?: () => string;
  idFactory?: () => string;
}

export function loadEnvFileIfPresent(envPath?: string): void {
  const target = envPath ?? join(findProjectRoot(), '.env');
  if (!existsSync(target)) {
    return;
  }
  process.loadEnvFile(target);
}

export function createDefaultRetriever(
  chunks: KnowledgeChunk[],
  env: NodeJS.ProcessEnv = process.env,
): Retriever {
  const bm25 = new Bm25Retriever(chunks);
  const modelPath = env.EMBEDDING_MODEL_PATH?.trim();
  if (!modelPath) {
    return bm25;
  }
  const embeddingProvider = new LlamaGgufEmbeddingProvider({
    modelPath,
  });
  return new HybridRetriever(
    bm25,
    new VectorIndex(chunks, embeddingProvider),
  );
}

export async function createDefaultTicketRuntimeService(
  options: CreateDefaultRuntimeOptions = {},
): Promise<TicketRuntimeService> {
  const env = options.env ?? process.env;
  const runtimeDir = options.runtimeDir ?? getDefaultRuntimeDir();
  const seedDir = options.seedDir ?? getDefaultSeedDir();
  const docsDir = options.docsDir ?? getDefaultDocsDir();
  const runtimeStore =
    options.runtimeStore ?? resolveRuntimeStoreKind(env);

  const stores =
    runtimeStore === 'sqlite'
      ? {
          sandbox: new SqliteSandboxStore({ runtimeDir, seedDir }),
          tickets: new SqliteTicketStore({ runtimeDir, seedDir }),
          approvals: new SqliteApprovalStore({ runtimeDir }),
          runs: new SqliteRunStore({ runtimeDir }),
          pausedRuns: new SqlitePausedRunStore({ runtimeDir }),
        }
      : {
          sandbox: new JsonSandboxStore({ runtimeDir, seedDir }),
          tickets: new JsonTicketStore({ runtimeDir, seedDir }),
          approvals: new JsonApprovalStore({ runtimeDir }),
          runs: new JsonRunStore({ runtimeDir }),
          pausedRuns: new JsonPausedRunStore({ runtimeDir }),
        };
  const tools = new ToolRegistry(
    createBuiltinTools({
      sandbox: stores.sandbox,
      tickets: stores.tickets,
    }),
  );
  const chunks = await loadSandboxDocs(docsDir);
  const retriever =
    options.retriever ?? createDefaultRetriever(chunks, env);

  let llm = options.llm;
  if (!llm) {
    try {
      llm = createOpenAiCompatibleLlmClientFromEnv(env);
    } catch (error) {
      if (
        error instanceof LlmConfigError &&
        options.allowUnconfiguredLlm
      ) {
        llm = new UnavailableLlmClient(error);
      } else {
        throw error;
      }
    }
  }

  const runEventBus = new InMemoryRunEventBus();
  const lock = new InMemoryKeyedLock();
  const agent = new TicketAgent({
    llm,
    tools,
    tickets: stores.tickets,
    approvals: stores.approvals,
    runs: stores.runs,
    pausedRuns: stores.pausedRuns,
    retriever,
    maxRepairAttempts: options.maxRepairAttempts,
    contextMaxTokens: options.contextMaxTokens,
    runIdFactory: options.runIdFactory,
    approvalIdFactory: options.approvalIdFactory,
    now: options.now,
    lock,
    onTraceEvent: (notification) => {
      runEventBus.publishTrace(notification);
    },
  });
  const approvalService = new ApprovalService({
    store: stores.approvals,
    now: options.now,
    idFactory: options.approvalIdFactory,
    lock,
  });
  return new TicketRuntimeService({
    tickets: stores.tickets,
    approvals: stores.approvals,
    runs: stores.runs,
    agent,
    approvalService,
    runEventBus,
    now: options.now,
    idFactory: options.idFactory,
  });
}

export interface CreateTenantAwareRuntimeOptions
  extends CreateDefaultRuntimeOptions {
  defaultTenantId?: string;
}

export async function createTenantAwareTicketRuntimeService(
  options: CreateTenantAwareRuntimeOptions = {},
): Promise<TenantRuntimeRegistry> {
  const { defaultTenantId = 'default', ...runtimeOptions } = options;
  const env = runtimeOptions.env ?? process.env;
  const baseRuntimeDir = runtimeOptions.runtimeDir ?? getDefaultRuntimeDir();
  const seedDir = runtimeOptions.seedDir ?? getDefaultSeedDir();
  const runtimeStore =
    runtimeOptions.runtimeStore ?? resolveRuntimeStoreKind(env);

  const createRuntimeForTenant = async (
    tenantId: string,
  ): Promise<TicketRuntimeService> => {
    const normalized = assertValidTenantId(tenantId);
    const tenantRuntimeDir =
      normalized === defaultTenantId
        ? baseRuntimeDir
        : join(baseRuntimeDir, 'tenants', normalized);
    if (normalized !== defaultTenantId) {
      const initialized =
        runtimeStore === 'sqlite'
          ? existsSync(sqliteRuntimePath(tenantRuntimeDir))
          : existsSync(join(tenantRuntimeDir, 'tickets.json'));
      if (!initialized) {
        await resetRuntimeData({
          runtimeDir: tenantRuntimeDir,
          seedDir,
          all: false,
        });
      }
    }
    return createDefaultTicketRuntimeService({
      ...runtimeOptions,
      env,
      runtimeDir: tenantRuntimeDir,
      seedDir,
      runtimeStore,
    });
  };

  const defaultRuntime = await createRuntimeForTenant(defaultTenantId);
  return new TenantRuntimeRegistry({
    defaultTenantId,
    defaultRuntime,
    createRuntime: createRuntimeForTenant,
  });
}
