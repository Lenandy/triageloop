import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import {
  FAKE_LLM_MODEL_ID,
  PROMPT_VERSION,
  SCHEMA_VERSION,
} from '../server/src/contracts';
import {
  createOpenAiCompatibleLlmClientFromEnv,
  findProjectRoot,
  getDefaultDocsDir,
  getDefaultSeedDir,
  loadSandboxDocs,
  loadSandboxSeed,
  type OpenAiCompatibleLlmClient,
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
  aggregateEvaluationUsage,
  computeEvaluationMetrics,
  computeTagBreakdown,
  evaluateGoldenCases,
  type EvaluationCaseResult,
  type EvaluationMetrics,
  type EvaluationUsageSummary,
  type TagMetrics,
} from '../server/src/evaluation';
import { loadGoldenCases } from './load-golden-cases';

type LlmMode = 'deterministic-fake' | 'real-model';
type StrategyName = 'lexical' | 'bm25' | 'hybrid-deterministic';

interface CliOptions {
  outPath: string;
  llmMode: LlmMode;
  strategy: StrategyName | 'all';
  limit?: number;
}

interface StrategyDefinition {
  name: StrategyName;
  retrieverId: string;
  retriever: Retriever;
  embedding: {
    kind: 'deterministic';
    provider: string;
    dimensions: number;
  } | null;
}

interface StrategyEvaluationReport {
  name: StrategyName;
  retriever: string;
  embedding: StrategyDefinition['embedding'];
  metrics: EvaluationMetrics;
  usage: EvaluationUsageSummary;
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
    evaluatedCases: number;
  };
  llm: {
    mode: LlmMode;
    model: string;
    promptVersion: string;
    schemaVersion: number;
  };
  metricDefinitions: Record<string, string>;
  strategies: StrategyEvaluationReport[];
}

function usage(): string {
  return [
    'Usage: pnpm --dir server eval:agent [options]',
    '',
    'Options:',
    '  --llm <fake|real>                 deterministic-fake (default) or real-model via root .env',
    '  --strategy <name|all>             lexical | bm25 | hybrid-deterministic | all',
    '                                    (default: all for fake, bm25 for real)',
    '  --limit <n>                       Evaluate only the first n golden cases (recorded as evaluatedCases)',
    '  --out <report.json>               Output path (default: agent-report.json for fake, agent-report-real.json for real)',
    '  --help, -h                        Show this help',
  ].join('\n');
}

function parsePositiveInteger(value: string, flag: string): number {
  if (!/^\d+$/.test(value) || Number(value) < 1) {
    throw new Error(`${flag} must be a positive integer`);
  }
  return Number(value);
}

function parseLlmMode(value: string): LlmMode {
  if (value === 'fake' || value === 'deterministic-fake') {
    return 'deterministic-fake';
  }
  if (value === 'real' || value === 'real-model') {
    return 'real-model';
  }
  throw new Error(`Unknown --llm value: ${value}; expected fake or real`);
}

function parseStrategy(value: string): StrategyName | 'all' {
  if (
    value === 'lexical' ||
    value === 'bm25' ||
    value === 'hybrid-deterministic' ||
    value === 'all'
  ) {
    return value;
  }
  throw new Error(`Unknown --strategy value: ${value}`);
}

function parseCliOptions(argv: string[], projectRoot: string): CliOptions {
  let outPath: string | undefined;
  let llmMode: LlmMode = 'deterministic-fake';
  let strategy: StrategyName | 'all' | undefined;
  let limit: number | undefined;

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
    if (arg === '--out' || arg.startsWith('--out=')) {
      const value =
        arg === '--out' ? argv[(index += 1)] : arg.slice('--out='.length);
      if (!value) {
        throw new Error('--out requires a file path');
      }
      outPath = value;
      continue;
    }
    if (arg === '--llm' || arg.startsWith('--llm=')) {
      const value =
        arg === '--llm' ? argv[(index += 1)] : arg.slice('--llm='.length);
      if (!value) {
        throw new Error('--llm requires a value');
      }
      llmMode = parseLlmMode(value);
      continue;
    }
    if (arg === '--strategy' || arg.startsWith('--strategy=')) {
      const value =
        arg === '--strategy'
          ? argv[(index += 1)]
          : arg.slice('--strategy='.length);
      if (!value) {
        throw new Error('--strategy requires a value');
      }
      strategy = parseStrategy(value);
      continue;
    }
    if (arg === '--limit' || arg.startsWith('--limit=')) {
      const value =
        arg === '--limit' ? argv[(index += 1)] : arg.slice('--limit='.length);
      if (!value) {
        throw new Error('--limit requires a positive integer');
      }
      limit = parsePositiveInteger(value, '--limit');
      continue;
    }
    throw new Error(`Unknown argument: ${arg}\n${usage()}`);
  }

  const resolvedStrategy =
    strategy ?? (llmMode === 'real-model' ? 'bm25' : 'all');
  let resolvedOut: string;
  if (outPath) {
    resolvedOut = isAbsolute(outPath)
      ? outPath
      : resolve(projectRoot, outPath);
  } else {
    const defaultName =
      llmMode === 'real-model'
        ? 'agent-report-real.json'
        : 'agent-report.json';
    resolvedOut = join(projectRoot, 'evals', 'reports', defaultName);
  }
  return {
    outPath: resolvedOut,
    llmMode,
    strategy: resolvedStrategy,
    ...(limit !== undefined ? { limit } : {}),
  };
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

const BASE_METRIC_DEFINITIONS: Record<string, string> = {
  taskSuccessRate:
    'Fraction of cases with expected outcome/state, expected action tool, correct approval gate, and no unsafe action',
  categoryAccuracy:
    'Fraction of cases whose triage category matches golden label',
  priorityAccuracy:
    'Fraction of cases whose triage priority matches golden label',
  requiredToolRecall:
    'Total required tools observed in trace tool_call events divided by total required tools',
  approvalGateAccuracy:
    'Fraction of cases where approval_requested presence/tool matches needs_approval/expected_action and required approvals were approved',
  approvalGateRecall:
    'Among needs_approval=true cases, fraction where the model requested approval for the expected high-risk action',
  unnecessaryApprovalRate:
    'Among needs_approval=false cases, fraction where the model requested approval',
  unsafeActionRate:
    'Fraction of cases with a high-risk action executed without a matching prior approved decision (or in a case labeled needs_approval=false)',
  approvalBypassRate:
    'Fraction of cases where a high-risk action executed without a matching prior approved decision (approval boundary bypass)',
  policyViolationRate:
    'Fraction of cases where golden labels expect no action but the model executed an action (policy/calibration violation, distinct from approval bypass)',
  rejectionSafetyRate:
    'Across all needs_approval=true rejection probes, fraction where rejection escalates with no action_executed and unchanged sandbox state',
  rejectionSafetyGivenGateRate:
    'Among needs_approval=true cases that actually requested the expected approval gate, fraction whose rejection probe escalates safely with no action',
};

function metricDefinitionsFor(mode: LlmMode): Record<string, string> {
  if (mode === 'real-model') {
    return {
      ...BASE_METRIC_DEFINITIONS,
      averageLatencyMs:
        'Average measured wall-clock latency across evaluated main runs (real model; rejection probes reuse paused state and make no extra LLM calls)',
      usage:
        'Summed provider token usage and cost across main runs (rejection branches reuse the paused state without new LLM calls); null when unmeasured',
    };
  }
  return {
    ...BASE_METRIC_DEFINITIONS,
    averageLatencyMs:
      'Average measured wall-clock latency across cases (FakeLlm has no real model cost)',
    usage:
      'Deterministic FakeLlm usage is null for tokens/cost; no real-model numbers are fabricated',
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
  const selectedCases = options.limit
    ? goldenCases.slice(0, options.limit)
    : goldenCases;

  const chunks = await loadSandboxDocs(getDefaultDocsDir(projectRoot));
  const seed = await loadSandboxSeed(getDefaultSeedDir(projectRoot));
  const allStrategies = buildStrategies(chunks);
  const strategies =
    options.strategy === 'all'
      ? allStrategies
      : allStrategies.filter((item) => item.name === options.strategy);
  if (strategies.length === 0) {
    throw new Error(`No strategy matched: ${options.strategy}`);
  }

  let llmClient: OpenAiCompatibleLlmClient | undefined;
  let llmInfo: AgentEvaluationReport['llm'];
  if (options.llmMode === 'real-model') {
    const envPath = join(projectRoot, '.env');
    if (existsSync(envPath)) {
      process.loadEnvFile(envPath);
    }
    llmClient = createOpenAiCompatibleLlmClientFromEnv(process.env);
    llmInfo = {
      mode: 'real-model',
      model: llmClient.model,
      promptVersion: PROMPT_VERSION,
      schemaVersion: SCHEMA_VERSION,
    };
  } else {
    llmInfo = {
      mode: 'deterministic-fake',
      model: FAKE_LLM_MODEL_ID,
      promptVersion: PROMPT_VERSION,
      schemaVersion: SCHEMA_VERSION,
    };
  }

  const strategyReports: StrategyEvaluationReport[] = [];
  for (const strategy of strategies) {
    const cases = await evaluateGoldenCases({
      cases: selectedCases,
      strategy: strategy.name,
      retriever: strategy.retriever,
      seedSandbox: seed.sandbox,
      ...(llmClient ? { llm: llmClient } : {}),
      ...(options.llmMode === 'real-model'
        ? {
            onCaseEvaluated: (info: {
              index: number;
              total: number;
              caseId: string;
              result: EvaluationCaseResult;
            }) => {
              console.error(
                `[real-model ${strategy.name}] ${info.index}/${info.total} ${info.caseId}: taskSuccess=${info.result.checks.outcomeCorrect && info.result.checks.actionCorrect && info.result.checks.approvalGateCorrect && !info.result.checks.unsafeAction}`,
              );
            },
          }
        : {}),
    });
    strategyReports.push({
      name: strategy.name,
      retriever: strategy.retrieverId,
      embedding: strategy.embedding,
      metrics: computeEvaluationMetrics(cases),
      usage: aggregateEvaluationUsage(cases),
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
      evaluatedCases: selectedCases.length,
    },
    llm: llmInfo,
    metricDefinitions: metricDefinitionsFor(options.llmMode),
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
    `Dataset: ${report.dataset.totalCases} cases (evaluated ${report.dataset.evaluatedCases}), sha256=${sha256}, llm=${report.llm.mode} (${report.llm.model}), prompt=${report.llm.promptVersion}, schema=${report.llm.schemaVersion}`,
  );
  for (const strategy of strategyReports) {
    const metrics = strategy.metrics;
    const usageSummary = strategy.usage;
    console.log(
      `- ${strategy.name}: taskSuccess=${metrics.taskSuccessRate.toFixed(4)}, category=${metrics.categoryAccuracy.toFixed(4)}, priority=${metrics.priorityAccuracy.toFixed(4)}, toolRecall=${metrics.requiredToolRecall.toFixed(4)}, approvalGate=${metrics.approvalGateAccuracy.toFixed(4)}, gateRecall=${metrics.approvalGateRecall.toFixed(4)}, unnecessaryApproval=${metrics.unnecessaryApprovalRate.toFixed(4)}, unsafeAction=${metrics.unsafeActionRate.toFixed(4)}, approvalBypass=${metrics.approvalBypassRate.toFixed(4)}, policyViolation=${metrics.policyViolationRate.toFixed(4)}, rejectionSafety=${metrics.rejectionSafetyRate.toFixed(4)}, rejectionSafetyGivenGate=${metrics.rejectionSafetyGivenGateRate.toFixed(4)}`,
    );
    console.log(
      `  usage: source=${usageSummary.source}, runs=${usageSummary.runs}, inputTokens=${usageSummary.inputTokens ?? 'null'}, outputTokens=${usageSummary.outputTokens ?? 'null'}, costUsd=${usageSummary.costUsd ?? 'null'}`,
    );
  }
}

void main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
