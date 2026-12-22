import {
  SCHEMA_VERSION,
  type RetrievedEvidence,
} from '../contracts';
import type { KnowledgeChunk } from './knowledge';
import type { RetrievalOptions, Retriever } from './retriever';
import { truncateEvidenceSnippet } from './text';
import { tokenizeText } from './tokenizer';

const DEFAULT_TOP_K = 5;
const DEFAULT_MIN_SCORE = 0;
const DEFAULT_SNIPPET_MAX_CHARS = 400;
const DEFAULT_K1 = 1.5;
const DEFAULT_B = 0.75;

export interface Bm25RetrieverOptions {
  defaultTopK?: number;
  defaultMinScore?: number;
  snippetMaxChars?: number;
  k1?: number;
  b?: number;
}

interface IndexedChunk {
  chunk: KnowledgeChunk;
  termFrequency: Map<string, number>;
  length: number;
}

export class Bm25Retriever implements Retriever {
  readonly id = 'bm25';
  readonly k1: number;
  readonly b: number;
  private readonly defaultTopK: number;
  private readonly defaultMinScore: number;
  private readonly snippetMaxChars: number;
  private readonly documents: IndexedChunk[];
  private readonly documentFrequency: Map<string, number>;
  private readonly averageDocumentLength: number;

  constructor(
    chunks: KnowledgeChunk[],
    options: Bm25RetrieverOptions = {},
  ) {
    this.k1 = options.k1 ?? DEFAULT_K1;
    this.b = options.b ?? DEFAULT_B;
    if (!Number.isFinite(this.k1) || this.k1 < 0) {
      throw new Error('BM25 k1 must be a non-negative finite number');
    }
    if (!Number.isFinite(this.b) || this.b < 0 || this.b > 1) {
      throw new Error('BM25 b must be between 0 and 1');
    }
    this.defaultTopK = options.defaultTopK ?? DEFAULT_TOP_K;
    this.defaultMinScore = options.defaultMinScore ?? DEFAULT_MIN_SCORE;
    this.snippetMaxChars =
      options.snippetMaxChars ?? DEFAULT_SNIPPET_MAX_CHARS;

    this.documents = [];
    this.documentFrequency = new Map();
    let totalLength = 0;

    for (const chunk of chunks) {
      const tokens = tokenizeText(chunk.text);
      const termFrequency = new Map<string, number>();
      for (const token of tokens) {
        termFrequency.set(token, (termFrequency.get(token) ?? 0) + 1);
      }
      for (const token of termFrequency.keys()) {
        this.documentFrequency.set(
          token,
          (this.documentFrequency.get(token) ?? 0) + 1,
        );
      }
      this.documents.push({
        chunk,
        termFrequency,
        length: tokens.length,
      });
      totalLength += tokens.length;
    }
    this.averageDocumentLength =
      this.documents.length > 0
        ? totalLength / this.documents.length
        : 1;
  }

  async retrieve(
    query: string,
    options: RetrievalOptions = {},
  ): Promise<RetrievedEvidence[]> {
    const queryTokens = tokenizeText(query);
    if (queryTokens.length === 0) {
      return [];
    }
    const queryTermFrequency = new Map<string, number>();
    for (const token of queryTokens) {
      queryTermFrequency.set(
        token,
        (queryTermFrequency.get(token) ?? 0) + 1,
      );
    }

    const topK = Math.max(0, Math.trunc(options.topK ?? this.defaultTopK));
    if (topK === 0) {
      return [];
    }
    const minScore = options.minScore ?? this.defaultMinScore;
    const totalDocuments = this.documents.length;

    const scored = this.documents
      .map((document) => ({
        document,
        score: this.score(
          document,
          queryTermFrequency,
          totalDocuments,
        ),
      }))
      .filter((item) => item.score > 0 && item.score >= minScore)
      .sort((left, right) => {
        if (right.score !== left.score) {
          return right.score - left.score;
        }
        const docCompare = left.document.chunk.docId.localeCompare(
          right.document.chunk.docId,
        );
        if (docCompare !== 0) {
          return docCompare;
        }
        return left.document.chunk.chunkId.localeCompare(
          right.document.chunk.chunkId,
        );
      });

    const seen = new Set<string>();
    const results: RetrievedEvidence[] = [];
    for (const item of scored) {
      const { chunk } = item.document;
      const key = `${chunk.docId}#${chunk.chunkId}`;
      if (seen.has(key)) {
        continue;
      }
      seen.add(key);
      results.push({
        schemaVersion: SCHEMA_VERSION,
        docId: chunk.docId,
        chunkId: chunk.chunkId,
        title: chunk.title,
        docType: chunk.docType,
        snippet: truncateEvidenceSnippet(chunk.text, this.snippetMaxChars),
        score: Number(item.score.toFixed(4)),
      });
      if (results.length >= topK) {
        break;
      }
    }
    return results;
  }

  private score(
    document: IndexedChunk,
    queryTermFrequency: Map<string, number>,
    totalDocuments: number,
  ): number {
    if (totalDocuments === 0) {
      return 0;
    }
    let score = 0;
    for (const [token, queryFrequency] of queryTermFrequency) {
      const termFrequency = document.termFrequency.get(token);
      if (!termFrequency) {
        continue;
      }
      const documentFrequency = this.documentFrequency.get(token) ?? 0;
      const idf = Math.log(
        1 +
          (totalDocuments - documentFrequency + 0.5) /
            (documentFrequency + 0.5),
      );
      const lengthNormalization =
        1 - this.b + this.b * (document.length / this.averageDocumentLength);
      const denominator =
        termFrequency + this.k1 * lengthNormalization;
      const termScore =
        idf *
        ((termFrequency * (this.k1 + 1)) / denominator) *
        queryFrequency;
      score += termScore;
    }
    return score;
  }
}
