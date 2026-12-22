import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { TicketAgent } from './agent';
import {
  ApprovalService,
} from './approvals';
import {
  JsonApprovalStore,
  JsonPausedRunStore,
  JsonRunStore,
  JsonSandboxStore,
  JsonTicketStore,
  LlamaGgufEmbeddingProvider,
  createOpenAiCompatibleLlmClientFromEnv,
  findProjectRoot,
  getDefaultDocsDir,
  getDefaultRuntimeDir,
  getDefaultSeedDir,
  loadSandboxDocs,
} from './infra';
import {
  LlmConfigError,
  UnavailableLlmClient,
  type LlmClient,
} from './llm';
import {
  Bm25Retriever,
  HybridRetriever,
  VectorIndex,
  type KnowledgeChunk,
  type Retriever,
} from './rag';
import {
  InMemoryRunEventBus,
  TicketRuntimeService,
} from './runtime';
import {
  createBuiltinTools,
  ToolRegistry,
} from './tools';

export interface CreateDefaultRuntimeOptions {
  env?: NodeJS.ProcessEnv;
  runtimeDir?: string;
  seedDir?: string;
  docsDir?: string;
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

  const sandbox = new JsonSandboxStore({ runtimeDir, seedDir });
  const tickets = new JsonTicketStore({ runtimeDir, seedDir });
  const approvals = new JsonApprovalStore({ runtimeDir });
  const runs = new JsonRunStore({ runtimeDir });
  const pausedRuns = new JsonPausedRunStore({ runtimeDir });
  const tools = new ToolRegistry(
    createBuiltinTools({ sandbox, tickets }),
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
  const agent = new TicketAgent({
    llm,
    tools,
    tickets,
    approvals,
    runs,
    pausedRuns,
    retriever,
    maxRepairAttempts: options.maxRepairAttempts,
    contextMaxTokens: options.contextMaxTokens,
    runIdFactory: options.runIdFactory,
    approvalIdFactory: options.approvalIdFactory,
    now: options.now,
    onTraceEvent: (notification) => {
      runEventBus.publishTrace(notification);
    },
  });
  const approvalService = new ApprovalService({
    store: approvals,
    now: options.now,
    idFactory: options.approvalIdFactory,
  });
  return new TicketRuntimeService({
    tickets,
    approvals,
    runs,
    agent,
    approvalService,
    runEventBus,
    now: options.now,
    idFactory: options.idFactory,
  });
}
