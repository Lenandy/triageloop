import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import {
  ALL_TOOL_NAMES,
  GoldenCaseSchema,
  HIGH_RISK_TOOL_NAMES,
  type GoldenCase,
} from '../server/src/contracts';
import {
  findProjectRoot,
  getDefaultDocsDir,
} from '../server/src/infra/paths';

const MIN_CASES = 30;
const MAX_CASES = 50;
const EXPECTED_DOC_COUNT = 10;

interface ValidationSummary {
  cases: number;
  docs: number;
  errors: string[];
}

function isHighRiskTool(name: string | null): boolean {
  return (
    name !== null &&
    (HIGH_RISK_TOOL_NAMES as readonly string[]).includes(name)
  );
}

async function loadDocIds(docsDir: string): Promise<Map<string, string>> {
  const entries = await readdir(docsDir);
  const docIds = new Map<string, string>();
  for (const entry of entries) {
    if (!entry.endsWith('.md')) {
      continue;
    }
    const content = await readFile(join(docsDir, entry), 'utf8');
    const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---/.exec(content);
    const match = frontmatter ? /^id:\s*(.+)$/m.exec(frontmatter[1]) : null;
    if (!match) {
      throw new Error(`Document is missing frontmatter id: ${entry}`);
    }
    const id = match[1].trim();
    if (docIds.has(id)) {
      throw new Error(`Duplicate document id "${id}" in ${entry}`);
    }
    docIds.set(id, entry);
  }
  return docIds;
}

async function validateGolden(): Promise<ValidationSummary> {
  const root = findProjectRoot();
  const casesPath = join(root, 'evals', 'golden', 'cases.jsonl');
  const docsDir = getDefaultDocsDir(root);
  const errors: string[] = [];

  const docIds = await loadDocIds(docsDir);
  if (docIds.size !== EXPECTED_DOC_COUNT) {
    errors.push(
      `Expected ${EXPECTED_DOC_COUNT} sandbox documents, found ${docIds.size}`,
    );
  }

  const rawLines = (await readFile(casesPath, 'utf8'))
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  if (rawLines.length < MIN_CASES || rawLines.length > MAX_CASES) {
    errors.push(
      `Expected ${MIN_CASES}-${MAX_CASES} golden cases, found ${rawLines.length}`,
    );
  }

  const seenIds = new Set<string>();
  const toolNames = new Set<string>(ALL_TOOL_NAMES);
  let validCases = 0;

  rawLines.forEach((line, index) => {
    const lineNumber = index + 1;
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(line) as unknown;
    } catch (error) {
      errors.push(`Line ${lineNumber}: invalid JSON (${String(error)})`);
      return;
    }

    const parsed = GoldenCaseSchema.safeParse(parsedJson);
    if (!parsed.success) {
      const issues = parsed.error.issues
        .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
        .join('; ');
      errors.push(`Line ${lineNumber}: schema validation failed (${issues})`);
      return;
    }

    const goldenCase: GoldenCase = parsed.data;
    validCases += 1;
    const prefix = `${goldenCase.id} (line ${lineNumber})`;

    if (seenIds.has(goldenCase.id)) {
      errors.push(`${prefix}: duplicate case id`);
    }
    seenIds.add(goldenCase.id);

    for (const docId of goldenCase.labels.relevant_doc_ids) {
      if (!docIds.has(docId)) {
        errors.push(`${prefix}: unknown relevant_doc_id "${docId}"`);
      }
    }

    for (const tool of goldenCase.labels.required_tools) {
      if (!toolNames.has(tool)) {
        errors.push(`${prefix}: unknown required tool "${tool}"`);
      }
    }

    const action = goldenCase.labels.expected_action;
    if (action !== null && !toolNames.has(action)) {
      errors.push(`${prefix}: unknown expected_action "${action}"`);
    }
    if (goldenCase.labels.needs_approval !== isHighRiskTool(action)) {
      errors.push(
        `${prefix}: needs_approval must be true exactly when expected_action is a high-risk tool`,
      );
    }
    if (
      goldenCase.labels.expected_outcome === 'escalate' &&
      (action !== null || goldenCase.labels.needs_approval)
    ) {
      errors.push(
        `${prefix}: escalated cases must have expected_action=null and needs_approval=false`,
      );
    }
    if (
      goldenCase.labels.category === 'out_of_scope' &&
      (goldenCase.labels.expected_outcome !== 'escalate' ||
        action !== null ||
        goldenCase.labels.relevant_doc_ids.length > 0)
    ) {
      errors.push(
        `${prefix}: out_of_scope cases must escalate with no action and no relevant docs`,
      );
    }
  });

  return {
    cases: validCases,
    docs: docIds.size,
    errors,
  };
}

async function main(): Promise<void> {
  const summary = await validateGolden();
  if (summary.errors.length > 0) {
    console.error(
      `Golden data validation failed (${summary.errors.length} error(s)):`,
    );
    for (const error of summary.errors) {
      console.error(`- ${error}`);
    }
    process.exitCode = 1;
    return;
  }
  console.log(
    `Golden data valid: ${summary.cases} cases, ${summary.docs} documents.`,
  );
}

void main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
