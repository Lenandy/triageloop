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
import type { KnowledgeChunk } from './knowledge';
import { LEXICAL_RETRIEVER_NOTE } from './knowledge';
import {
  LexicalRetriever,
  tokenizeForLexicalSearch,
} from './lexical-retriever';
import { buildRetrievalQuery } from './query-builder';

const NOW = '2026-12-17T02:00:00.000Z';

function makeTicket(overrides: Partial<Ticket> = {}): Ticket {
  return {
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
    ...overrides,
  };
}

function makeAssessment(
  overrides: Partial<TicketAssessment> = {},
): TicketAssessment {
  return {
    schemaVersion: SCHEMA_VERSION,
    category: 'account_lock',
    priority: 'P2',
    userId: 'U1008',
    deviceId: 'D-1008',
    missingInfo: [],
    summary: '账号 U1008 被锁定',
    ...overrides,
  };
}

describe('LexicalRetriever and deterministic query builder', () => {
  let chunks: KnowledgeChunk[];
  let retriever: LexicalRetriever;

  beforeAll(async () => {
    chunks = await loadSandboxDocs(getDefaultDocsDir());
    retriever = new LexicalRetriever(chunks);
  });

  it('loads all 10 sandbox documents into chunks and labels itself as non-BM25 baseline', () => {
    expect(new Set(chunks.map((chunk) => chunk.docId)).size).toBe(10);
    expect(chunks.length).toBeGreaterThanOrEqual(10);
    expect(retriever.note).toBe(LEXICAL_RETRIEVER_NOTE);
    expect(retriever.note.toLowerCase()).toContain('not bm25');
  });

  it('tokenizes ASCII words and Chinese bigrams deterministically', () => {
    const tokens = tokenizeForLexicalSearch('VPN 无法连接 U1008');
    expect(tokens).toEqual(
      expect.arrayContaining(['vpn', 'u1008', '无法', '法连', '连接']),
    );
    expect(tokenizeForLexicalSearch('工')).toEqual(['工']);
  });

  it('builds a deterministic retrieval query from ticket and assessment', () => {
    const ticket = makeTicket();
    const assessment = makeAssessment({ missingInfo: ['deviceId'] });
    const first = buildRetrievalQuery(ticket, assessment);
    const second = buildRetrievalQuery(ticket, assessment);
    expect(first).toBe(second);
    expect(first).toContain('account_lock');
    expect(first).toContain('账号被锁了，工号 U1008');
    expect(first).toContain('U1008');
    expect(first).toContain('D-1008');
    expect(first).toContain('deviceId');
  });

  it('retrieves the account-lock runbook with docId, chunkId, snippet and score', async () => {
    const query = buildRetrievalQuery(
      makeTicket(),
      makeAssessment(),
    );
    const results = await retriever.retrieve(query);

    expect(results.length).toBeGreaterThan(0);
    expect(results.length).toBeLessThanOrEqual(5);
    for (const item of results) {
      expect(RetrievedEvidenceSchema.safeParse(item).success).toBe(true);
      expect(item.docId).toMatch(/^[A-Z]+-[A-Z]+-\d{3}$/);
      expect(item.chunkId).toMatch(/^c\d+$/);
      expect(item.snippet.length).toBeGreaterThan(0);
      expect(item.score).toBeGreaterThan(0);
    }
    const runbook = results.find((item) => item.docId === 'RB-ACC-001');
    expect(runbook).toBeDefined();
    expect(runbook?.docType).toBe('runbook');
    expect(runbook?.title).toContain('账号锁定');
    expect(runbook?.snippet).toContain('账号');
  });

  it('returns no evidence for unrelated queries below the threshold', async () => {
    expect(await retriever.retrieve('量子咖啡机维修')).toEqual([]);
    expect(await retriever.retrieve('帮我订一张机票')).toEqual([]);
    expect(await retriever.retrieve('')).toEqual([]);
    expect(
      await retriever.retrieve('账号锁定', { minScore: 1.01 }),
    ).toEqual([]);
  });

  it('honors topK, removes duplicates and keeps deterministic ordering', async () => {
    const query = buildRetrievalQuery(makeTicket(), makeAssessment());
    const first = await retriever.retrieve(query, { topK: 3, minScore: 0.2 });
    const second = await retriever.retrieve(query, { topK: 3, minScore: 0.2 });

    expect(first).toEqual(second);
    expect(first.length).toBeLessThanOrEqual(3);
    const keys = first.map((item) => `${item.docId}#${item.chunkId}`);
    expect(new Set(keys).size).toBe(keys.length);
    for (let index = 1; index < first.length; index += 1) {
      expect(first[index - 1].score).toBeGreaterThanOrEqual(first[index].score);
    }
    expect(await retriever.retrieve(query, { topK: 0 })).toEqual([]);
  });
});
