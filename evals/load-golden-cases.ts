import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import {
  GoldenCaseSchema,
  type GoldenCase,
} from '../server/src/contracts';

export interface LoadedGoldenCases {
  cases: GoldenCase[];
  sha256: string;
}

export async function loadGoldenCases(
  casesPath: string,
): Promise<LoadedGoldenCases> {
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
