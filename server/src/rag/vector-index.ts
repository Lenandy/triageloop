import {
  SCHEMA_VERSION,
  type RetrievedEvidence,
} from '../contracts';
import type { EmbeddingProvider } from './embedding';
import type { KnowledgeChunk } from './knowledge';
import { truncateEvidenceSnippet } from './text';
import { cosineSimilarity } from './vector-math';

const DEFAULT_TOP_K = 5;
const DEFAULT_MIN_SCORE = 0.45;
const DEFAULT_SNIPPET_MAX_CHARS = 400;

export interface VectorIndexOptions {
  defaultTopK?: number;
  defaultMinScore?: number;
  snippetMaxChars?: number;
}

export interface VectorSearchOptions {
  topK?: number;
  minScore?: number;
}

interface IndexedChunkVector {
  chunk: KnowledgeChunk;
  vector: number[];
}

export class VectorIndex {
  private readonly defaultTopK: number;
  private readonly defaultMinScore: number;
  private readonly snippetMaxChars: number;
  private indexedPromise?: Promise<IndexedChunkVector[]>;

  constructor(
    private readonly chunks: KnowledgeChunk[],
    private readonly embeddingProvider: EmbeddingProvider,
    options: VectorIndexOptions = {},
  ) {
    this.defaultTopK = options.defaultTopK ?? DEFAULT_TOP_K;
    this.defaultMinScore = options.defaultMinScore ?? DEFAULT_MIN_SCORE;
    this.snippetMaxChars =
      options.snippetMaxChars ?? DEFAULT_SNIPPET_MAX_CHARS;
  }

  async search(
    query: string,
    options: VectorSearchOptions = {},
  ): Promise<RetrievedEvidence[]> {
    if (query.trim().length === 0) {
      return [];
    }
    const topK = Math.max(0, Math.trunc(options.topK ?? this.defaultTopK));
    if (topK === 0) {
      return [];
    }
    const minScore = options.minScore ?? this.defaultMinScore;

    const entries = await this.ensureIndexed();
    if (entries.length === 0) {
      return [];
    }
    const queryVectors = await this.embeddingProvider.embed([query]);
    const queryVector = queryVectors[0];
    if (!queryVector) {
      throw new Error('Embedding provider returned no query vector');
    }
    if (queryVector.length !== this.embeddingProvider.dimensions) {
      throw new Error(
        `Embedding dimension mismatch: expected ${this.embeddingProvider.dimensions}, got ${queryVector.length}`,
      );
    }

    const scored = entries
      .map((entry) => ({
        entry,
        score: cosineSimilarity(queryVector, entry.vector),
      }))
      .filter((item) => item.score > 0 && item.score >= minScore)
      .sort((left, right) => {
        if (right.score !== left.score) {
          return right.score - left.score;
        }
        const docCompare = left.entry.chunk.docId.localeCompare(
          right.entry.chunk.docId,
        );
        if (docCompare !== 0) {
          return docCompare;
        }
        return left.entry.chunk.chunkId.localeCompare(
          right.entry.chunk.chunkId,
        );
      });

    const seen = new Set<string>();
    const results: RetrievedEvidence[] = [];
    for (const item of scored) {
      const { chunk } = item.entry;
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
        snippet: truncateEvidenceSnippet(
          chunk.text,
          this.snippetMaxChars,
        ),
        score: Number(item.score.toFixed(4)),
      });
      if (results.length >= topK) {
        break;
      }
    }
    return results;
  }

  private async ensureIndexed(): Promise<IndexedChunkVector[]> {
    if (!this.indexedPromise) {
      this.indexedPromise = this.buildIndex();
    }
    try {
      return await this.indexedPromise;
    } catch (error) {
      this.indexedPromise = undefined;
      throw error;
    }
  }

  private async buildIndex(): Promise<IndexedChunkVector[]> {
    if (this.chunks.length === 0) {
      return [];
    }
    const texts = this.chunks.map((chunk) => chunk.text);
    const vectors = await this.embeddingProvider.embed(texts);
    if (vectors.length !== this.chunks.length) {
      throw new Error(
        `Embedding provider returned ${vectors.length} vectors for ${this.chunks.length} chunks`,
      );
    }
    return this.chunks.map((chunk, index) => {
      const vector = vectors[index];
      if (vector.length !== this.embeddingProvider.dimensions) {
        throw new Error(
          `Embedding dimension mismatch for ${chunk.docId}#${chunk.chunkId}: expected ${this.embeddingProvider.dimensions}, got ${vector.length}`,
        );
      }
      return { chunk, vector };
    });
  }
}
