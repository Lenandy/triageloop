import type { EmbeddingProvider } from './embedding';
import { tokenizeText } from './tokenizer';
import { normalizeVector } from './vector-math';

const DEFAULT_DIMENSIONS = 512;

export interface DeterministicEmbeddingOptions {
  dimensions?: number;
}

/**
 * Deterministic feature-hashing embedding for tests and offline fallback.
 * It captures lexical overlap only and is NOT a semantic embedding model.
 */
export class DeterministicEmbeddingProvider implements EmbeddingProvider {
  readonly id = 'deterministic-hash-v1';
  readonly dimensions: number;

  constructor(options: DeterministicEmbeddingOptions = {}) {
    this.dimensions = options.dimensions ?? DEFAULT_DIMENSIONS;
    if (
      !Number.isInteger(this.dimensions) ||
      this.dimensions < 1
    ) {
      throw new Error('Embedding dimensions must be a positive integer');
    }
  }

  async embed(texts: string[]): Promise<number[][]> {
    return texts.map((text) => this.embedOne(text));
  }

  private embedOne(text: string): number[] {
    const vector = Array.from({ length: this.dimensions }, () => 0);
    for (const token of tokenizeText(text)) {
      const hash = fnv1a(token);
      const index = hash % this.dimensions;
      const sign = ((hash >>> 16) & 1) === 0 ? 1 : -1;
      vector[index] += sign;
    }
    return normalizeVector(vector);
  }
}

function fnv1a(value: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}
