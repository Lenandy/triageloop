import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import {
  GoldenCaseSchema,
  SCHEMA_VERSION,
  TicketAssessmentSchema,
  TicketSchema,
  type GoldenCase,
} from '../server/src/contracts';
import {
  findProjectRoot,
  getDefaultDocsDir,
  LlamaGgufEmbeddingProvider,
  loadSandboxDocs,
} from '../server/src/infra';
import {
  Bm25Retriever,
  buildRetrievalQuery,
  computeRetrievalMetrics,
  DeterministicEmbeddingProvider,
  HybridRetriever,
  LexicalRetriever,
  VectorIndex,
  type Retriever,
  type RetrievalMetricCase,
} from '../server/src/rag';

const TOP_K = 5;
const FIXED_EVAL_TIMESTAMP = '2026-12-17T00:00:00.000Z';

interface CliOptions {
  modelPath?: string;
  outPath: string;
}

interface StrategyDefinition {
  name: string;
  retrieverId: string;
  retriever: Retriever;
  embedding: {
    kind: 'deterministic' | 'local-gguf';
    provider: string;
    dimensions: number;
  } | null;
}

interface StrategyReport {
  name: string;
  retriever: string;
  embedding: StrategyDefinition['embedding'];
  metrics: {
    evaluatedCases: number;
    skippedCases: number;
    recallAt5: number;
    mrr: number;
  };
}

interface RetrievalReport {
  schemaVersion: 1;
  generatedAt: string;
  dataset: {
    path: string;
    sha256: string;
    totalCases: number;
    evaluatedCases: number;
    skippedCases: number;
  };
  topK: number;
  metricDefinitions: {
    recallAt5: string;
    mrr: string;
  };
  strategies: StrategyReport[];
  skippedStrategies: Array<{ name: string; reason: string }>;
}

function usage(): string {
  return [
    'Usage: pnpm --dir server eval:retrieval [--model-path <gguf>] [--out <report.json>]',
    'If --model-path is omitted, EMBEDDING_MODEL_PATH is used for hybrid-gguf.',
  ].join('\n');
}

function parseCliOptions(argv: string[], projectRoot: string): CliOptions {
  let modelPath = process.env.EMBEDDING_MODEL_PATH?.trim() || undefined;
  let outPath = join(
    projectRoot,
    'evals',
    'reports',
    'retrieval-report.json',
  );

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--') {
      continue;
    }
    if (arg === '--help' || arg === '-h') {
      console.log(usage());
      process.exitCode = 0;
      process.exit(0);
    }
    if (arg === '--model-path') {
      const value = argv[index + 1];
      if (!value) {
        throw new Error('--model-path requires a file path');
      }
      modelPath = value;
      index += 1;
      continue;
    }
    if (arg.startsWith('--model-path=')) {
      modelPath = arg.slice('--model-path='.length);
      continue;
    }
    if (arg === '--out') {
      const value = argv[index + 1];
      if (!value) {
        throw new Error('--out requires a file path');
      }
      outPath = value;
      index += 1;
      continue;
    }
    if (arg.startsWith('--out=')) {
      outPath = arg.slice('--out='.length);
      continue;
    }
    throw new Error(`Unknown argument: ${arg}\n${usage()}`);
  }

  return {
    modelPath: modelPath?.trim() || undefined,
    outPath,
  };
}

async function loadGoldenCases(
  casesPath: string,
): Promise<{ cases: GoldenCase[]; sha256: string }> {
  const raw = await readFile(casesPath);
  const sha256 = createHash('sha256').update(raw).digest('hex');
  const lines = raw
    .toString('utf8')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  const cases = lines.map((line, index) => {
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(line) as unknown;
    } catch (error) {
      throw new Error(
        `Invalid golden JSON at line ${index + 1}: ${String(error)}`,
      );
    }
    const parsed = GoldenCaseSchema.safeParse(parsedJson);
    if (!parsed.success) {
      const issues = parsed.error.issues
        .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
        .join('; ');
      throw new Error(
        `Golden case schema error at line ${index + 1}: ${issues}`,
      );
    }
    return parsed.data;
  });

  return { cases, sha256 };
}

function buildCaseQuery(golden: GoldenCase): string {
  const ticket = TicketSchema.parse({
    schemaVersion: SCHEMA_VERSION,
    id: golden.id,
    message: golden.input.message,
    userId: golden.input.userId,
    deviceId: golden.input.deviceId,
    channel: golden.input.channel,
    status: 'new',
    notes: [],
    createdAt: FIXED_EVAL_TIMESTAMP,
    updatedAt: FIXED_EVAL_TIMESTAMP,
  });
  const assessment = TicketAssessmentSchema.parse({
    schemaVersion: SCHEMA_VERSION,
    category: golden.labels.category,
    priority: golden.labels.priority,
    userId: golden.input.userId,
    deviceId: golden.input.deviceId,
    missingInfo: [],
    summary: golden.input.message,
  });
  return buildRetrievalQuery(ticket, assessment);
}

async function evaluateStrategy(
  strategy: StrategyDefinition,
  goldenCases: GoldenCase[],
  queries: string[],
): Promise<StrategyReport> {
  const metricCases: RetrievalMetricCase[] = [];

  for (let index = 0; index < goldenCases.length; index += 1) {
    const golden = goldenCases[index];
    let retrievedDocIds: string[] = [];

    if (golden.labels.relevant_doc_ids.length > 0) {
      const results = await strategy.retriever.retrieve(queries[index], {
        topK: TOP_K,
      });
      const seen = new Set<string>();
      for (const result of results) {
        if (seen.has(result.docId)) {
          continue;
        }
        seen.add(result.docId);
        retrievedDocIds.push(result.docId);
      }
      retrievedDocIds = retrievedDocIds.slice(0, TOP_K);
    }

    metricCases.push({
      id: golden.id,
      relevantDocIds: golden.labels.relevant_doc_ids,
      retrievedDocIds,
    });
  }

  return {
    name: strategy.name,
    retriever: strategy.retrieverId,
    embedding: strategy.embedding,
    metrics: computeRetrievalMetrics(metricCases, TOP_K),
  };
}

async function main(): Promise<void> {
  const projectRoot = findProjectRoot();
  const options = parseCliOptions(process.argv.slice(2), projectRoot);
  const casesPath = join(projectRoot, 'evals', 'golden', 'cases.jsonl');
  const { cases: goldenCases, sha256 } = await loadGoldenCases(casesPath);
  if (goldenCases.length === 0) {
    throw new Error('Golden dataset contains no cases');
  }

  const chunks = await loadSandboxDocs(getDefaultDocsDir(projectRoot));
  const queries = goldenCases.map(buildCaseQuery);
  const bm25 = new Bm25Retriever(chunks);
  const lexical = new LexicalRetriever(chunks);
  const deterministicEmbedding = new DeterministicEmbeddingProvider();

  const strategies: StrategyDefinition[] = [
    {
      name: 'lexical',
      retrieverId: lexical.id,
      retriever: lexical,
      embedding: null,
    },
    {
      name: 'bm25',
      retrieverId: 'bm25',
      retriever: bm25,
      embedding: null,
    },
    {
      name: 'hybrid-deterministic',
      retrieverId: 'hybrid-rrf',
      retriever: new HybridRetriever(
        bm25,
        new VectorIndex(chunks, deterministicEmbedding),
      ),
      embedding: {
        kind: 'deterministic',
        provider: deterministicEmbedding.id,
        dimensions: deterministicEmbedding.dimensions,
      },
    },
  ];

  const skippedStrategies: RetrievalReport['skippedStrategies'] = [];
  let ggufProvider: LlamaGgufEmbeddingProvider | undefined;

  try {
    if (options.modelPath) {
      ggufProvider = new LlamaGgufEmbeddingProvider({
        modelPath: options.modelPath,
      });
      const ggufVectorIndex = new VectorIndex(chunks, ggufProvider);
      strategies.push({
        name: 'hybrid-gguf',
        retrieverId: 'hybrid-rrf',
        retriever: new HybridRetriever(bm25, ggufVectorIndex),
        embedding: {
          kind: 'local-gguf',
          provider: ggufProvider.id,
          dimensions: ggufProvider.dimensions,
        },
      });
    } else {
      skippedStrategies.push({
        name: 'hybrid-gguf',
        reason:
          'No GGUF embedding model path provided (use --model-path or EMBEDDING_MODEL_PATH)',
      });
    }

    const strategyReports: StrategyReport[] = [];
    for (const strategy of strategies) {
      strategyReports.push(
        await evaluateStrategy(strategy, goldenCases, queries),
      );
    }

    const evaluatedCases = goldenCases.filter(
      (golden) => golden.labels.relevant_doc_ids.length > 0,
    ).length;
    const report: RetrievalReport = {
      schemaVersion: 1,
      generatedAt: new Date().toISOString(),
      dataset: {
        path: 'evals/golden/cases.jsonl',
        sha256,
        totalCases: goldenCases.length,
        evaluatedCases,
        skippedCases: goldenCases.length - evaluatedCases,
      },
      topK: TOP_K,
      metricDefinitions: {
        recallAt5:
          'Fraction of evaluated cases with at least one relevant docId in the top-5 unique retrieved documents',
        mrr: 'Mean reciprocal rank of the first relevant docId in the top-5 unique retrieved documents (0 when not found)',
      },
      strategies: strategyReports,
      skippedStrategies,
    };

    await mkdir(dirname(options.outPath), { recursive: true });
    await writeFile(
      options.outPath,
      `${JSON.stringify(report, null, 2)}\n`,
      'utf8',
    );

    console.log(`Retrieval report written to ${options.outPath}`);
    console.log(
      `Dataset: ${report.dataset.totalCases} cases (${evaluatedCases} evaluated, ${report.dataset.skippedCases} skipped), sha256=${sha256}`,
    );
    for (const strategy of strategyReports) {
      console.log(
        `- ${strategy.name}: Recall@${TOP_K}=${strategy.metrics.recallAt5.toFixed(4)}, MRR=${strategy.metrics.mrr.toFixed(4)} (evaluated=${strategy.metrics.evaluatedCases}, skipped=${strategy.metrics.skippedCases})`,
      );
    }
    for (const skipped of skippedStrategies) {
      console.log(`- ${skipped.name}: skipped (${skipped.reason})`);
    }
  } finally {
    if (ggufProvider) {
      await ggufProvider.dispose();
    }
  }
}

void main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
