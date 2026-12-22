export interface RetrievalMetricCase {
  id?: string;
  relevantDocIds: string[];
  retrievedDocIds: string[];
}

export interface RetrievalMetrics {
  evaluatedCases: number;
  skippedCases: number;
  recallAt5: number;
  mrr: number;
}

/**
 * Doc-level retrieval metrics over the top-K results.
 * Recall@5 here is hit-style: fraction of evaluated cases with at least one
 * relevant document in the top-K list. MRR uses the rank of the first
 * relevant document (1-based, 0 when not found in top-K).
 */
export function computeRetrievalMetrics(
  cases: RetrievalMetricCase[],
  topK = 5,
): RetrievalMetrics {
  if (!Number.isInteger(topK) || topK < 1) {
    throw new Error('topK must be a positive integer');
  }
  let evaluatedCases = 0;
  let skippedCases = 0;
  let hitCases = 0;
  let reciprocalRankSum = 0;

  for (const item of cases) {
    const relevant = new Set(
      item.relevantDocIds.filter((id) => id.length > 0),
    );
    if (relevant.size === 0) {
      skippedCases += 1;
      continue;
    }
    evaluatedCases += 1;
    const top = [...new Set(item.retrievedDocIds)].slice(0, topK);
    const rankIndex = top.findIndex((docId) => relevant.has(docId));
    if (rankIndex >= 0) {
      hitCases += 1;
      reciprocalRankSum += 1 / (rankIndex + 1);
    }
  }

  return {
    evaluatedCases,
    skippedCases,
    recallAt5:
      evaluatedCases === 0
        ? 0
        : Number((hitCases / evaluatedCases).toFixed(4)),
    mrr:
      evaluatedCases === 0
        ? 0
        : Number((reciprocalRankSum / evaluatedCases).toFixed(4)),
  };
}
