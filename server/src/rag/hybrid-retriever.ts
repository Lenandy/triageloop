import type { RetrievedEvidence } from '../contracts';
import type { RetrievalOptions, Retriever } from './retriever';
import type { VectorIndex } from './vector-index';

const DEFAULT_TOP_K = 5;
const DEFAULT_CANDIDATE_K = 20;
const DEFAULT_RRF_K = 60;
const DEFAULT_BM25_WEIGHT = 0.5;
const DEFAULT_VECTOR_WEIGHT = 0.5;
export const DEFAULT_MIN_VECTOR_SCORE = 0.45;

export interface HybridRetrieverOptions {
  defaultTopK?: number;
  candidateK?: number;
  rrfK?: number;
  bm25Weight?: number;
  vectorWeight?: number;
  minVectorScore?: number;
}

interface FusedCandidate {
  evidence: RetrievedEvidence;
  bm25Rank?: number;
  vectorRank?: number;
}

export class HybridRetriever implements Retriever {
  readonly id = 'hybrid-rrf';
  private readonly defaultTopK: number;
  private readonly candidateK: number;
  private readonly rrfK: number;
  private readonly bm25Weight: number;
  private readonly vectorWeight: number;
  private readonly minVectorScore: number;

  constructor(
    private readonly bm25Retriever: Retriever,
    private readonly vectorIndex: VectorIndex,
    options: HybridRetrieverOptions = {},
  ) {
    this.defaultTopK = options.defaultTopK ?? DEFAULT_TOP_K;
    this.candidateK = options.candidateK ?? DEFAULT_CANDIDATE_K;
    this.rrfK = options.rrfK ?? DEFAULT_RRF_K;
    this.bm25Weight = options.bm25Weight ?? DEFAULT_BM25_WEIGHT;
    this.vectorWeight = options.vectorWeight ?? DEFAULT_VECTOR_WEIGHT;
    this.minVectorScore =
      options.minVectorScore ?? DEFAULT_MIN_VECTOR_SCORE;
    if (this.bm25Weight < 0 || this.vectorWeight < 0) {
      throw new Error('Hybrid retriever weights must be non-negative');
    }
    if (this.bm25Weight + this.vectorWeight <= 0) {
      throw new Error('At least one hybrid retriever weight must be positive');
    }
    if (this.rrfK < 0) {
      throw new Error('RRF k must be non-negative');
    }
  }

  async retrieve(
    query: string,
    options: RetrievalOptions = {},
  ): Promise<RetrievedEvidence[]> {
    if (query.trim().length === 0) {
      return [];
    }
    const topK = Math.max(0, Math.trunc(options.topK ?? this.defaultTopK));
    if (topK === 0) {
      return [];
    }
    const candidateK = Math.max(topK, this.candidateK);
    const [bm25Results, vectorResults] = await Promise.all([
      this.bm25Retriever.retrieve(query, { topK: candidateK }),
      this.vectorIndex.search(query, {
        topK: candidateK,
        minScore: this.minVectorScore,
      }),
    ]);

    const candidates = new Map<string, FusedCandidate>();
    bm25Results.forEach((evidence, index) => {
      const key = `${evidence.docId}#${evidence.chunkId}`;
      const existing = candidates.get(key);
      if (existing) {
        existing.bm25Rank = index + 1;
      } else {
        candidates.set(key, { evidence, bm25Rank: index + 1 });
      }
    });
    vectorResults.forEach((evidence, index) => {
      const key = `${evidence.docId}#${evidence.chunkId}`;
      const existing = candidates.get(key);
      if (existing) {
        existing.vectorRank = index + 1;
      } else {
        candidates.set(key, { evidence, vectorRank: index + 1 });
      }
    });

    const maxRawScore =
      this.bm25Weight / (this.rrfK + 1) +
      this.vectorWeight / (this.rrfK + 1);

    const fused = [...candidates.values()]
      .map((candidate) => {
        const rawScore =
          (candidate.bm25Rank
            ? this.bm25Weight / (this.rrfK + candidate.bm25Rank)
            : 0) +
          (candidate.vectorRank
            ? this.vectorWeight / (this.rrfK + candidate.vectorRank)
            : 0);
        return {
          evidence: candidate.evidence,
          rawScore,
          score: rawScore / maxRawScore,
        };
      })
      .filter((item) => item.score > 0)
      .filter((item) => item.score >= (options.minScore ?? 0))
      .sort((left, right) => {
        if (right.rawScore !== left.rawScore) {
          return right.rawScore - left.rawScore;
        }
        const docCompare = left.evidence.docId.localeCompare(
          right.evidence.docId,
        );
        if (docCompare !== 0) {
          return docCompare;
        }
        return left.evidence.chunkId.localeCompare(
          right.evidence.chunkId,
        );
      });

    return fused.slice(0, topK).map((item) => ({
      ...item.evidence,
      score: Number(item.score.toFixed(4)),
    }));
  }
}
