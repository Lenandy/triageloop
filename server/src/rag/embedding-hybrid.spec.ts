import {
  RetrievedEvidenceSchema,
  SCHEMA_VERSION,
  type RetrievedEvidence,
} from '../contracts';
import {
  getDefaultDocsDir,
  loadSandboxDocs,
} from '../infra';
import { Bm25Retriever } from './bm25-retriever';
import {
  DeterministicEmbeddingProvider,
} from './deterministic-embedding';
import type { EmbeddingProvider } from './embedding';
import { HybridRetriever } from './hybrid-retriever';
import type { KnowledgeChunk } from './knowledge';
import { LexicalRetriever } from './lexical-retriever';
import type { Retriever } from './retriever';
import { VectorIndex } from './vector-index';
import { cosineSimilarity, normalizeVector } from './vector-math';

class StubEmbeddingProvider implements EmbeddingProvider {
  readonly id = 'stub-embedding';
  readonly dimensions = 2;
  private readonly vectors: Map<string, number[]>;

  constructor(vectors: Record<string, number[]>) {
    this.vectors = new Map(Object.entries(vectors));
  }

  async embed(texts: string[]): Promise<number[][]> {
    return texts.map((text) => this.vectors.get(text) ?? [0, 0]);
  }
}

function chunk(
  docId: string,
  chunkId: string,
  text: string,
): KnowledgeChunk {
  return {
    docId,
    chunkId,
    title: `Title ${docId}`,
    docType: 'runbook',
    version: 1,
    text,
  };
}

function evidence(
  docId: string,
  chunkId: string,
  score: number,
  snippet = `snippet ${docId}`,
): RetrievedEvidence {
  return {
    schemaVersion: SCHEMA_VERSION,
    docId,
    chunkId,
    title: `Title ${docId}`,
    docType: 'runbook',
    snippet,
    score,
  };
}

describe('deterministic embedding and VectorIndex', () => {
  it('produces deterministic normalized 512-dim vectors with lexical similarity ordering', async () => {
    const provider = new DeterministicEmbeddingProvider();
    expect(provider.id).toBe('deterministic-hash-v1');
    expect(provider.dimensions).toBe(512);

    const [first, second, unrelated] = await provider.embed([
      '账号被锁了，工号 U1008',
      '账号锁定排查与解锁 工号 U1008',
      '量子咖啡机维修 发票',
    ]);
    expect(first).toHaveLength(512);
    expect(second).toEqual(
      (await provider.embed(['账号锁定排查与解锁 工号 U1008']))[0],
    );
    expect(Math.sqrt(first.reduce((sum, v) => sum + v * v, 0))).toBeCloseTo(
      1,
      5,
    );
    const related = cosineSimilarity(first, second);
    const unrelatedScore = cosineSimilarity(first, unrelated);
    expect(related).toBeGreaterThan(unrelatedScore);
    expect(related).toBeGreaterThan(0);
    expect(normalizeVector([0, 0])).toEqual([0, 0]);
    expect(() => new DeterministicEmbeddingProvider({ dimensions: 0 })).toThrow(
      'positive integer',
    );
  });

  it('searches an in-memory vector index with lazy cached embeddings', async () => {
    const chunks = await loadSandboxDocs(getDefaultDocsDir());
    const provider = new DeterministicEmbeddingProvider();
    const index = new VectorIndex(chunks, provider, {
      defaultMinScore: 0.1,
    });

    const results = await index.search('账号被锁了，工号 U1008');
    expect(results.length).toBeGreaterThan(0);
    for (const item of results) {
      expect(RetrievedEvidenceSchema.safeParse(item).success).toBe(true);
      expect(item.score).toBeGreaterThan(0);
    }
    expect(
      await index.search('账号被锁了，工号 U1008', { topK: 2 }),
    ).toHaveLength(2);
    expect(await index.search('   ')).toEqual([]);
    expect(await index.search('账号锁定', { topK: 0 })).toEqual([]);
    expect(await index.search('账号锁定', { minScore: 1.01 })).toEqual([]);
  });

  it('rejects mismatched embedding dimensions from a provider', async () => {
    const badProvider: EmbeddingProvider = {
      id: 'bad',
      dimensions: 4,
      embed: async (texts) => texts.map(() => [1, 0]),
    };
    const index = new VectorIndex([chunk('D1', 'c1', 'hello')], badProvider);
    await expect(index.search('hello')).rejects.toThrow(
      'Embedding dimension mismatch',
    );
  });
});

describe('HybridRetriever', () => {
  it('fuses BM25 and vector candidates, deduplicates keys and keeps single-path candidates', async () => {
    const chunks = [
      chunk('D1', 'c1', 'alpha'),
      chunk('D2', 'c2', 'beta'),
      chunk('D3', 'c3', 'gamma'),
    ];
    const bm25Stub: Retriever = {
      retrieve: async () => [
        evidence('D1', 'c1', 5),
        evidence('D2', 'c2', 3),
      ],
    };
    const provider = new StubEmbeddingProvider({
      query: [1, 0],
      alpha: [1, 0],
      beta: [0, 1],
      gamma: [0.8, 0.6],
    });
    const vectorIndex = new VectorIndex(chunks, provider);
    const hybrid = new HybridRetriever(bm25Stub, vectorIndex, {
      candidateK: 10,
      minVectorScore: 0.45,
    });

    const results = await hybrid.retrieve('query');
    expect(hybrid.id).toBe('hybrid-rrf');
    expect(results.map((item) => `${item.docId}#${item.chunkId}`)).toEqual([
      'D1#c1',
      'D2#c2',
      'D3#c3',
    ]);
    expect(new Set(results.map((item) => `${item.docId}#${item.chunkId}`)).size).toBe(3);
    for (const item of results) {
      expect(RetrievedEvidenceSchema.safeParse(item).success).toBe(true);
      expect(item.score).toBeGreaterThan(0);
      expect(item.score).toBeLessThanOrEqual(1);
    }
    expect(results[0].score).toBeGreaterThan(results[1].score);
    expect(await hybrid.retrieve('query', { topK: 2 })).toHaveLength(2);
    expect(await hybrid.retrieve('query', { minScore: 0.99 })).toHaveLength(1);
    expect(await hybrid.retrieve('   ')).toEqual([]);
  });

  it('returns no evidence when BM25 is empty and all vector candidates are below threshold', async () => {
    const chunks = [chunk('D1', 'c1', 'doc')];
    const emptyBm25: Retriever = { retrieve: async () => [] };
    const provider = new StubEmbeddingProvider({
      unrelated: [1, 0],
      doc: [0, 1],
    });
    const vectorIndex = new VectorIndex(chunks, provider);
    const hybrid = new HybridRetriever(emptyBm25, vectorIndex, {
      minVectorScore: 0.45,
    });

    expect(await hybrid.retrieve('unrelated')).toEqual([]);
  });

  it('works end-to-end with real docs, Bm25Retriever and deterministic embeddings', async () => {
    const chunks = await loadSandboxDocs(getDefaultDocsDir());
    const bm25 = new Bm25Retriever(chunks);
    const hybrid = new HybridRetriever(
      bm25,
      new VectorIndex(
        chunks,
        new DeterministicEmbeddingProvider(),
        { defaultMinScore: 0.2 },
      ),
      { minVectorScore: 0.2 },
    );
    const results = await hybrid.retrieve('账号被锁了，工号 U1008');
    expect(results.length).toBeGreaterThan(0);
    expect(new Set(results.map((item) => `${item.docId}#${item.chunkId}`)).size).toBe(
      results.length,
    );
    expect(results.some((item) => item.docId === 'RB-ACC-001')).toBe(true);
    for (const item of results) {
      expect(RetrievedEvidenceSchema.safeParse(item).success).toBe(true);
    }
  });

  it('validates hybrid configuration', () => {
    const chunks = [chunk('D1', 'c1', 'doc')];
    const provider = new DeterministicEmbeddingProvider({ dimensions: 4 });
    const vectorIndex = new VectorIndex(chunks, provider);
    const bm25 = new LexicalRetriever(chunks);
    expect(
      () =>
        new HybridRetriever(bm25, vectorIndex, {
          bm25Weight: -1,
          vectorWeight: 1,
        }),
    ).toThrow('weights must be non-negative');
    expect(
      () =>
        new HybridRetriever(bm25, vectorIndex, {
          bm25Weight: 0,
          vectorWeight: 0,
        }),
    ).toThrow('At least one hybrid retriever weight');
    expect(
      () => new HybridRetriever(bm25, vectorIndex, { rrfK: -1 }),
    ).toThrow('RRF k');
  });
});
