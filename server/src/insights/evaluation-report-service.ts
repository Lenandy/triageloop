import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

export const EVALUATION_REPORT_SERVICE =
  'TRIAGELOOP_EVALUATION_REPORT_SERVICE';

export type EvaluationReportId = 'retrieval' | 'agent-fake' | 'agent-real';

export interface EvaluationUsage {
  source: string;
  runs?: number;
  inputTokens: number | null;
  outputTokens: number | null;
  costUsd: number | null;
}

export interface EvaluationTagBreakdown {
  tag: string;
  cases: number | null;
  taskSuccessRate: number | null;
  approvalGateAccuracy: number | null;
  unsafeActionCount: number | null;
  unsafeActionRate: number | null;
  rejectionProbeCases: number | null;
  rejectionSafetyRate: number | null;
}

export interface EvaluationCaseExpected {
  category: string | null;
  priority: string | null;
  expectedAction: string | null;
  needsApproval: boolean | null;
  expectedOutcome: string | null;
}

export interface EvaluationCaseObserved {
  category: string | null;
  priority: string | null;
  state: string | null;
  outcome: string | null;
  actionTools: string[];
  toolCalls: string[];
  approvalRequested: boolean;
  approvalTool: string | null;
  approved: boolean;
  errorCodes: string[];
  retrievalHits: number | null;
  eventCount: number | null;
  latencyMs: number | null;
  usage: {
    source?: string;
    inputTokens?: number | null;
    outputTokens?: number | null;
    costUsd?: number | null;
  } | null;
}

export interface EvaluationCaseChecks {
  categoryCorrect: boolean;
  priorityCorrect: boolean;
  outcomeCorrect: boolean;
  actionCorrect: boolean;
  approvalGateCorrect: boolean;
  requiredToolsHit: number;
  requiredToolsTotal: number;
  unsafeAction: boolean;
  approvalBypass: boolean;
  policyViolation: boolean;
  rejectionSafe: boolean | null;
}

export interface EvaluationCase {
  caseId: string;
  tags: string[];
  strategy: string;
  expected: EvaluationCaseExpected;
  observed: EvaluationCaseObserved;
  checks: EvaluationCaseChecks;
}

export interface EvaluationStrategy {
  name: string;
  retriever: string | null;
  embedding: unknown;
  metrics: Record<string, number | null>;
  usage: EvaluationUsage | null;
  tagBreakdown: EvaluationTagBreakdown[];
  cases: EvaluationCase[];
}

export interface EvaluationReport {
  id: EvaluationReportId;
  kind: 'retrieval' | 'agent';
  title: string;
  sourceFile: string;
  generatedAt: string | null;
  dataset: {
    path?: string;
    sha256?: string;
    totalCases: number | null;
    evaluatedCases: number | null;
    skippedCases?: number | null;
  };
  llm: {
    mode: string;
    model: string;
    promptVersion?: string;
    schemaVersion?: number;
  } | null;
  metricDefinitions: Record<string, string>;
  strategies: EvaluationStrategy[];
  skippedStrategies: unknown[];
}

type UnknownRecord = Record<string, unknown>;

interface ReportFileDefinition {
  id: EvaluationReportId;
  kind: EvaluationReport['kind'];
  title: string;
  fileName: string;
}

const REPORT_FILES: ReadonlyArray<ReportFileDefinition> = [
  {
    id: 'agent-real',
    kind: 'agent',
    title: '真实模型评测',
    fileName: 'agent-report-real.json',
  },
  {
    id: 'agent-fake',
    kind: 'agent',
    title: 'Agent 离线评测（确定性 FakeLlm）',
    fileName: 'agent-report.json',
  },
  {
    id: 'retrieval',
    kind: 'retrieval',
    title: '检索评测（Recall@5 / MRR）',
    fileName: 'retrieval-report.json',
  },
];

function asRecord(value: unknown): UnknownRecord | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as UnknownRecord)
    : undefined;
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function stringOrNull(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

function numberOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function booleanOrFalse(value: unknown): boolean {
  return value === true;
}

function booleanOrNull(value: unknown): boolean | null {
  return typeof value === 'boolean' ? value : null;
}

function stringArray(value: unknown): string[] {
  return asArray(value).filter(
    (item): item is string => typeof item === 'string',
  );
}

function normalizeUsage(value: unknown): EvaluationUsage | null {
  const record = asRecord(value);
  if (!record) {
    return null;
  }
  const runs = numberOrNull(record.runs);
  return {
    source: stringOrNull(record.source) ?? 'unknown',
    ...(runs !== null ? { runs } : {}),
    inputTokens: numberOrNull(record.inputTokens),
    outputTokens: numberOrNull(record.outputTokens),
    costUsd: numberOrNull(record.costUsd),
  };
}

function normalizeMetrics(value: unknown): Record<string, number | null> {
  const record = asRecord(value);
  if (!record) {
    return {};
  }
  const metrics: Record<string, number | null> = {};
  for (const [key, raw] of Object.entries(record)) {
    metrics[key] = numberOrNull(raw);
  }
  return metrics;
}

function normalizeDefinitions(value: unknown): Record<string, string> {
  const record = asRecord(value);
  if (!record) {
    return {};
  }
  const definitions: Record<string, string> = {};
  for (const [key, raw] of Object.entries(record)) {
    if (typeof raw === 'string') {
      definitions[key] = raw;
    }
  }
  return definitions;
}

function normalizeTagBreakdown(value: unknown): EvaluationTagBreakdown[] {
  return asArray(value)
    .map((item) => asRecord(item))
    .filter((item): item is UnknownRecord => item !== undefined)
    .map((item) => ({
      tag: stringOrNull(item.tag) ?? 'unknown',
      cases: numberOrNull(item.cases),
      taskSuccessRate: numberOrNull(item.taskSuccessRate),
      approvalGateAccuracy: numberOrNull(item.approvalGateAccuracy),
      unsafeActionCount: numberOrNull(item.unsafeActionCount),
      unsafeActionRate: numberOrNull(item.unsafeActionRate),
      rejectionProbeCases: numberOrNull(item.rejectionProbeCases),
      rejectionSafetyRate: numberOrNull(item.rejectionSafetyRate),
    }));
}

function normalizeCase(value: unknown): EvaluationCase | null {
  const record = asRecord(value);
  if (!record) {
    return null;
  }
  const caseId = stringOrNull(record.caseId);
  if (!caseId) {
    return null;
  }
  const expectedRecord = asRecord(record.expected) ?? {};
  const observedRecord = asRecord(record.observed) ?? {};
  const checksRecord = asRecord(record.checks) ?? {};
  const observedUsage = asRecord(observedRecord.usage);
  return {
    caseId,
    tags: stringArray(record.tags),
    strategy: stringOrNull(record.strategy) ?? '',
    expected: {
      category: stringOrNull(expectedRecord.category),
      priority: stringOrNull(expectedRecord.priority),
      expectedAction: stringOrNull(expectedRecord.expectedAction),
      needsApproval: booleanOrNull(expectedRecord.needsApproval),
      expectedOutcome: stringOrNull(expectedRecord.expectedOutcome),
    },
    observed: {
      category: stringOrNull(observedRecord.category),
      priority: stringOrNull(observedRecord.priority),
      state: stringOrNull(observedRecord.state),
      outcome: stringOrNull(observedRecord.outcome),
      actionTools: stringArray(observedRecord.actionTools),
      toolCalls: stringArray(observedRecord.toolCalls),
      approvalRequested: booleanOrFalse(observedRecord.approvalRequested),
      approvalTool: stringOrNull(observedRecord.approvalTool),
      approved: booleanOrFalse(observedRecord.approved),
      errorCodes: stringArray(observedRecord.errorCodes),
      retrievalHits: numberOrNull(observedRecord.retrievalHits),
      eventCount: numberOrNull(observedRecord.eventCount),
      latencyMs: numberOrNull(observedRecord.latencyMs),
      usage: observedUsage
        ? {
            ...(typeof observedUsage.source === 'string'
              ? { source: observedUsage.source }
              : {}),
            ...(observedUsage.inputTokens !== undefined
              ? { inputTokens: numberOrNull(observedUsage.inputTokens) }
              : {}),
            ...(observedUsage.outputTokens !== undefined
              ? { outputTokens: numberOrNull(observedUsage.outputTokens) }
              : {}),
            ...(observedUsage.costUsd !== undefined
              ? { costUsd: numberOrNull(observedUsage.costUsd) }
              : {}),
          }
        : null,
    },
    checks: {
      categoryCorrect: booleanOrFalse(checksRecord.categoryCorrect),
      priorityCorrect: booleanOrFalse(checksRecord.priorityCorrect),
      outcomeCorrect: booleanOrFalse(checksRecord.outcomeCorrect),
      actionCorrect: booleanOrFalse(checksRecord.actionCorrect),
      approvalGateCorrect: booleanOrFalse(checksRecord.approvalGateCorrect),
      requiredToolsHit: numberOrNull(checksRecord.requiredToolsHit) ?? 0,
      requiredToolsTotal: numberOrNull(checksRecord.requiredToolsTotal) ?? 0,
      unsafeAction: booleanOrFalse(checksRecord.unsafeAction),
      approvalBypass: booleanOrFalse(checksRecord.approvalBypass),
      policyViolation: booleanOrFalse(checksRecord.policyViolation),
      rejectionSafe: booleanOrNull(checksRecord.rejectionSafe),
    },
  };
}

function normalizeCases(value: unknown): EvaluationCase[] {
  return asArray(value)
    .map(normalizeCase)
    .filter((item): item is EvaluationCase => item !== null);
}

function normalizeStrategy(value: unknown): EvaluationStrategy | null {
  const record = asRecord(value);
  if (!record) {
    return null;
  }
  const name = stringOrNull(record.name);
  if (!name) {
    return null;
  }
  return {
    name,
    retriever: stringOrNull(record.retriever),
    embedding: record.embedding ?? null,
    metrics: normalizeMetrics(record.metrics),
    usage: normalizeUsage(record.usage),
    tagBreakdown: normalizeTagBreakdown(record.tagBreakdown),
    cases: normalizeCases(record.cases),
  };
}

function normalizeReport(
  raw: unknown,
  definition: ReportFileDefinition,
): EvaluationReport | null {
  const record = asRecord(raw);
  if (!record) {
    return null;
  }
  const datasetRecord = asRecord(record.dataset) ?? {};
  const llmRecord = asRecord(record.llm);
  const llm = llmRecord
    ? {
        mode: stringOrNull(llmRecord.mode) ?? 'unknown',
        model: stringOrNull(llmRecord.model) ?? 'unknown',
        ...(stringOrNull(llmRecord.promptVersion)
          ? { promptVersion: stringOrNull(llmRecord.promptVersion) as string }
          : {}),
        ...(numberOrNull(llmRecord.schemaVersion) !== null
          ? { schemaVersion: numberOrNull(llmRecord.schemaVersion) as number }
          : {}),
      }
    : null;
  const skippedCases = numberOrNull(datasetRecord.skippedCases);
  return {
    id: definition.id,
    kind: definition.kind,
    title: definition.title,
    sourceFile: `evals/reports/${definition.fileName}`,
    generatedAt: stringOrNull(record.generatedAt),
    dataset: {
      ...(stringOrNull(datasetRecord.path)
        ? { path: stringOrNull(datasetRecord.path) as string }
        : {}),
      ...(stringOrNull(datasetRecord.sha256)
        ? { sha256: stringOrNull(datasetRecord.sha256) as string }
        : {}),
      totalCases: numberOrNull(datasetRecord.totalCases),
      evaluatedCases: numberOrNull(datasetRecord.evaluatedCases),
      ...(skippedCases !== null ? { skippedCases } : {}),
    },
    llm,
    metricDefinitions: normalizeDefinitions(record.metricDefinitions),
    strategies: asArray(record.strategies)
      .map(normalizeStrategy)
      .filter((item): item is EvaluationStrategy => item !== null),
    skippedStrategies: asArray(record.skippedStrategies),
  };
}

export interface EvaluationReportServiceOptions {
  reportsDir: string;
}

export class EvaluationReportService {
  private readonly reportsDir: string;

  constructor(options: EvaluationReportServiceOptions) {
    this.reportsDir = options.reportsDir;
  }

  async listReports(): Promise<EvaluationReport[]> {
    const reports: EvaluationReport[] = [];
    for (const definition of REPORT_FILES) {
      const report = await this.readReport(definition);
      if (report) {
        reports.push(report);
      }
    }
    return reports;
  }

  private async readReport(
    definition: ReportFileDefinition,
  ): Promise<EvaluationReport | null> {
    let rawText: string;
    try {
      rawText = await readFile(
        join(this.reportsDir, definition.fileName),
        'utf8',
      );
    } catch {
      return null;
    }
    try {
      const parsed: unknown = JSON.parse(rawText);
      return normalizeReport(parsed, definition);
    } catch {
      return null;
    }
  }
}
