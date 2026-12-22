import {
  SCHEMA_VERSION,
  type RetrievedEvidence,
} from '../contracts';
import type { KnowledgeChunk } from './knowledge';
import { LEXICAL_RETRIEVER_NOTE } from './knowledge';
import type { RetrievalOptions, Retriever } from './retriever';

const DEFAULT_TOP_K = 5;
const DEFAULT_MIN_SCORE = 0.2;
const DEFAULT_SNIPPET_MAX_CHARS = 400;

export interface LexicalRetrieverOptions {
  defaultTopK?: number;
  defaultMinScore?: number;
  snippetMaxChars?: number;
}

/**
 * Deterministic lexical-overlap baseline for the walking skeleton.
 * This is intentionally NOT BM25 and will be compared against a BM25 /
 * hybrid retriever in the next slice.
 */
export class LexicalRetriever implements Retriever {
  readonly note = LEXICAL_RETRIEVER_NOTE;
  private readonly chunks: KnowledgeChunk[];
  private readonly defaultTopK: number;
  private readonly defaultMinScore: number;
  private readonly snippetMaxChars: number;

  constructor(
    chunks: KnowledgeChunk[],
    options: LexicalRetrieverOptions = {},
  ) {
    this.chunks = chunks;
    this.defaultTopK = options.defaultTopK ?? DEFAULT_TOP_K;
    this.defaultMinScore = options.defaultMinScore ?? DEFAULT_MIN_SCORE;
    this.snippetMaxChars =
      options.snippetMaxChars ?? DEFAULT_SNIPPET_MAX_CHARS;
  }

  async retrieve(
    query: string,
    options: RetrievalOptions = {},
  ): Promise<RetrievedEvidence[]> {
    const queryTokens = new Set(tokenizeForLexicalSearch(query));
    if (queryTokens.size === 0) {
      return [];
    }

    const topK = Math.max(0, Math.trunc(options.topK ?? this.defaultTopK));
    if (topK === 0) {
      return [];
    }
    const minScore = options.minScore ?? this.defaultMinScore;

    const scored = this.chunks
      .map((chunk) => {
        const chunkTokens = new Set(tokenizeForLexicalSearch(chunk.text));
        let overlap = 0;
        for (const token of queryTokens) {
          if (chunkTokens.has(token)) {
            overlap += 1;
          }
        }
        return {
          chunk,
          score: overlap / queryTokens.size,
        };
      })
      .filter((item) => item.score > 0 && item.score >= minScore)
      .sort((left, right) => {
        if (right.score !== left.score) {
          return right.score - left.score;
        }
        const docCompare = left.chunk.docId.localeCompare(right.chunk.docId);
        if (docCompare !== 0) {
          return docCompare;
        }
        return left.chunk.chunkId.localeCompare(right.chunk.chunkId);
      });

    const seen = new Set<string>();
    const results: RetrievedEvidence[] = [];
    for (const item of scored) {
      const key = `${item.chunk.docId}#${item.chunk.chunkId}`;
      if (seen.has(key)) {
        continue;
      }
      seen.add(key);
      results.push({
        schemaVersion: SCHEMA_VERSION,
        docId: item.chunk.docId,
        chunkId: item.chunk.chunkId,
        title: item.chunk.title,
        docType: item.chunk.docType,
        snippet: truncateSnippet(item.chunk.text, this.snippetMaxChars),
        score: Number(item.score.toFixed(4)),
      });
      if (results.length >= topK) {
        break;
      }
    }
    return results;
  }
}

export function tokenizeForLexicalSearch(text: string): string[] {
  const lower = text.toLowerCase();
  const tokens: string[] = [];
  const asciiWords = lower.match(/[a-z0-9_]+/g) ?? [];
  tokens.push(...asciiWords);

  const cjkRuns = lower.match(/[\u3400-\u9fff]+/g) ?? [];
  for (const run of cjkRuns) {
    if (run.length === 1) {
      tokens.push(run);
      continue;
    }
    for (let index = 0; index < run.length - 1; index += 1) {
      tokens.push(run.slice(index, index + 2));
    }
  }
  return tokens;
}

function truncateSnippet(text: string, maxChars: number): string {
  const trimmed = text.trim();
  if (trimmed.length <= maxChars) {
    return trimmed;
  }
  return `${trimmed.slice(0, Math.max(0, maxChars - 1))}…`;
}
