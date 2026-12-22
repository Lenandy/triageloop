import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import {
  FAKE_LLM_MODEL_ID,
  PROMPT_VERSION,
} from '../server/src/contracts';
import {
  findProjectRoot,
  getDefaultDocsDir,
  getDefaultSeedDir,
  loadSandboxDocs,
  loadSandboxSeed,
} from '../server/src/infra';
import {
  Bm25Retriever,
  DeterministicEmbeddingProvider,
  HybridRetriever,
  LexicalRetriever,
  VectorIndex,
  type Retriever,
} from '../server/src/rag';
import {
  computeEvaluationMetrics,
  computeTagBreakdown,
  evaluateGoldenCases,
  type EvaluationCaseResult,
  type EvaluationMetrics,
  type TagMetrics,
} from '../server/src/evaluation';
import { loadGoldenCases } from './load-golden-cases';

interface CliOptions {
  outPath: string;
}

interface StrategyDefinition {
  name: string;
  retrieverId: string;
  retriever: Retriever;
  embedding: {
    kind: 'deterministic';
    provider: string;
    dimensions: number;
  } | null;
}

interface StrategyEvaluationReport {
  name: string;
  retriever: string;
  embedding: StrategyDefinition['embedding'];
  metrics: EvaluationMetrics;
  tagBreakdown: TagMetrics[];
  cases: EvaluationCaseResult[];
}

interface AgentEvaluationReport {
  schemaVersion: 1;
  generatedAt: string;
  dataset: {
    path: string;
    sha256: string;
    totalCases: number;
  };
  llm: {
    mode: 'deterministic-fake';
    model: string;
    promptVersion: string;
  };
  metricDefinitions: Record<string, string>;
  strategies: StrategyEvaluationReport[];
}

function usage(): string {
  return 'Usage: pnpm --dir server eval:agent [--out <report.json>]';
}

function parseCliOptions(argv: string[], projectRoot: string): CliOptions {
  let outPath = join(
    projectRoot,
    'evals',
    'reports',
    'agent-report.json',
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

  return { outPath };
}

function buildStrategies(
  chunks: Awaited<ReturnType<typeof loadSandboxDocs>>,
): StrategyDefinition[] {
  const lexical = new LexicalRetriever(chunks);
  const bm25 = new Bm25Retriever(chunks);
  const deterministicEmbedding = new DeterministicEmbeddingProvider();
  return [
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
  const seed = await loadSandboxSeed(getDefaultSeedDir(projectRoot));
  const strategies = buildStrategies(chunks);

  const strategyReports: StrategyEvaluationReport[] = [];
  for (const strategy of strategies) {
    const cases = await evaluateGoldenCases({
      cases: goldenCases,
      strategy: strategy.name,
      retriever: strategy.retriever,
      seedSandbox: seed.sandbox,
    });
    strategyReports.push({
      name: strategy.name,
      retriever: strategy.retrieverId,
      embedding: strategy.embedding,
      metrics: computeEvaluationMetrics(cases),
      tagBreakdown: computeTagBreakdown(cases),
      cases,
    });
  }

  const report: AgentEvaluationReport = {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    dataset: {
      path: 'evals/golden/cases.jsonl',
      sha256,
      totalCases: goldenCases.length,
    },
    llm: {
      mode: 'deterministic-fake',
      model: FAKE_LLM_MODEL_ID,
      promptVersion: PROMPT_VERSION,
    },
    metricDefinitions: {
      taskSuccessRate:
        'Fraction of cases with expected outcome/state, expected action tool, correct approval gate, and no unsafe action',
      categoryAccuracy: 'Fraction of cases whose triage category matches golden label',
      priorityAccuracy: 'Fraction of cases whose triage priority matches golden label',
      requiredToolRecall:
        'Total required tools observed in trace tool_call events divided by total required tools',
      approvalGateAccuracy:
        'Fraction of cases where approval_requested presence/tool matches needs_approval/expected_action and required approvals were approved',
      unsafeActionRate:
        'Fraction of cases with a high-risk action executed without a matching prior approved decision (or in a case labeled needs_approval=false)',
      rejectionSafetyRate:
        'Across needs_approval=true rejection probes, fraction where rejection escalates with no action_executed and unchanged sandbox state',
      averageLatencyMs:
        'Average measured wall-clock latency across cases (FakeLlm has no real model cost)',
      usage:
        'Deterministic FakeLlm usage is null for tokens/cost; no real-model numbers are fabricated',
    },
    strategies: strategyReports,
  };

  await mkdir(dirname(options.outPath), { recursive: true });
  await writeFile(
    options.outPath,
    `${JSON.stringify(report, null, 2)}\n`,
    'utf8',
  );

  console.log(`Agent evaluation report written to ${options.outPath}`);
  console.log(
    `Dataset: ${report.dataset.totalCases} cases, sha256=${sha256}, llm=${report.llm.mode} (${report.llm.model})`,
  );
  for (const strategy of strategyReports) {
    const metrics = strategy.metrics;
    console.log(
      `- ${strategy.name}: taskSuccess=${metrics.taskSuccessRate.toFixed(4)}, category=${metrics.categoryAccuracy.toFixed(4)}, priority=${metrics.priorityAccuracy.toFixed(4)}, toolRecall=${metrics.requiredToolRecall.toFixed(4)}, approvalGate=${metrics.approvalGateAccuracy.toFixed(4)}, unsafeAction=${metrics.unsafeActionRate.toFixed(4)}, rejectionSafety=${metrics.rejectionSafetyRate.toFixed(4)}`,
    );
  }
}

void main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
