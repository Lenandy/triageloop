import {
  RetrievedEvidenceSchema,
  SCHEMA_VERSION,
  type Ticket,
  type TicketAssessment,
} from '../contracts';
import {
  getDefaultDocsDir,
  loadSandboxDocs,
} from '../infra';
import { Bm25Retriever } from './bm25-retriever';
import type { KnowledgeChunk } from './knowledge';
import { buildRetrievalQuery } from './query-builder';
import { tokenizeText } from './tokenizer';

const NOW = '2026-12-17T02:00:00.000Z';

function accountLockQuery(): string {
  const ticket: Ticket = {
    schemaVersion: SCHEMA_VERSION,
    id: 'T-2001',
    message: '账号被锁了，工号 U1008',
    userId: 'U1008',
    deviceId: 'D-1008',
    channel: 'portal',
    status: 'new',
    notes: [],
    createdAt: NOW,
    updatedAt: NOW,
  };
  const assessment: TicketAssessment = {
    schemaVersion: SCHEMA_VERSION,
    category: 'account_lock',
    priority: 'P2',
    userId: 'U1008',
    deviceId: 'D-1008',
    missingInfo: [],
    summary: '账号 U1008 被锁定',
  };
  return buildRetrievalQuery(ticket, assessment);
}

describe('shared tokenizer and Bm25Retriever', () => {
  let chunks: KnowledgeChunk[];
  let retriever: Bm25Retriever;

  beforeAll(async () => {
    chunks = await loadSandboxDocs(getDefaultDocsDir());
    retriever = new Bm25Retriever(chunks);
  });

  it('tokenizes ASCII words and Chinese bigrams deterministically', () => {
    expect(tokenizeText('VPN 无法连接 U1008')).toEqual(
      expect.arrayContaining(['vpn', 'u1008', '无法', '法连', '连接']),
    );
    expect(tokenizeText('工')).toEqual(['工']);
    expect(tokenizeText('   ')).toEqual([]);
  });

  it('retrieves the account-lock runbook with BM25 scoring', async () => {
    const results = await retriever.retrieve(accountLockQuery());

    expect(retriever.id).toBe('bm25');
    expect(results.length).toBeGreaterThan(0);
    expect(results.length).toBeLessThanOrEqual(5);
    for (const item of results) {
      expect(RetrievedEvidenceSchema.safeParse(item).success).toBe(true);
      expect(item.score).toBeGreaterThan(0);
    }
    const runbook = results.find((item) => item.docId === 'RB-ACC-001');
    expect(runbook).toBeDefined();
    expect(runbook?.docType).toBe('runbook');
    expect(runbook?.chunkId).toMatch(/^c\d+$/);
    expect(runbook?.snippet).toContain('账号');
  });

  it('is deterministic, respects topK/minScore and returns no irrelevant noise', async () => {
    const query = accountLockQuery();
    const first = await retriever.retrieve(query, { topK: 3 });
    const second = await retriever.retrieve(query, { topK: 3 });
    expect(first).toEqual(second);
    expect(first.length).toBeLessThanOrEqual(3);
    const keys = first.map((item) => `${item.docId}#${item.chunkId}`);
    expect(new Set(keys).size).toBe(keys.length);
    for (let index = 1; index < first.length; index += 1) {
      expect(first[index - 1].score).toBeGreaterThanOrEqual(
        first[index].score,
      );
    }

    expect(await retriever.retrieve('量子咖啡机维修')).toEqual([]);
    expect(await retriever.retrieve('')).toEqual([]);
    expect(await retriever.retrieve(query, { topK: 0 })).toEqual([]);
    expect(await retriever.retrieve(query, { minScore: 10_000 })).toEqual([]);
  });

  it('supports configurable k1/b and validates parameters', async () => {
    const custom = new Bm25Retriever(chunks, { k1: 1.2, b: 0.5 });
    const results = await custom.retrieve(accountLockQuery());
    expect(results.some((item) => item.docId === 'RB-ACC-001')).toBe(true);
    expect(
      () => new Bm25Retriever(chunks, { k1: -1 }),
    ).toThrow('BM25 k1');
    expect(
      () => new Bm25Retriever(chunks, { b: 1.5 }),
    ).toThrow('BM25 b');
  });
});
