import type {
  DocumentType,
  RetrievedEvidence,
} from '../contracts';
import type { KnowledgeChunk, Retriever } from '../rag';

export const KNOWLEDGE_SERVICE = 'TRIAGELOOP_KNOWLEDGE_SERVICE';

export type KnowledgeStrategy = 'bm25' | 'hybrid';

export interface KnowledgeRetrievalInfo {
  strategy: KnowledgeStrategy;
  embeddingModel: string | null;
}

export interface KnowledgeChunkItem {
  chunkId: string;
  text: string;
}

export interface KnowledgeDocument {
  docId: string;
  title: string;
  docType: DocumentType;
  version: number;
  chunks: KnowledgeChunkItem[];
}

export interface KnowledgeDocsResponse extends KnowledgeRetrievalInfo {
  documentCount: number;
  chunkCount: number;
  documents: KnowledgeDocument[];
}

export interface KnowledgeSearchResponse extends KnowledgeRetrievalInfo {
  query: string;
  results: RetrievedEvidence[];
}

export interface KnowledgeServiceOptions {
  chunks: KnowledgeChunk[];
  retriever: Retriever;
  strategy: KnowledgeStrategy;
  embeddingModel: string | null;
}

const DOC_TYPE_ORDER: Record<DocumentType, number> = {
  runbook: 0,
  policy: 1,
  history_ticket: 2,
};

export class KnowledgeService {
  private readonly chunks: KnowledgeChunk[];
  private readonly retriever: Retriever;
  private readonly retrievalInfo: KnowledgeRetrievalInfo;

  constructor(options: KnowledgeServiceOptions) {
    this.chunks = options.chunks;
    this.retriever = options.retriever;
    this.retrievalInfo = {
      strategy: options.strategy,
      embeddingModel: options.embeddingModel,
    };
  }

  listDocuments(): KnowledgeDocsResponse {
    const documents = new Map<
      string,
      KnowledgeDocument & { sortVersion: number }
    >();
    for (const chunk of this.chunks) {
      const existing = documents.get(chunk.docId);
      if (existing) {
        existing.chunks.push({ chunkId: chunk.chunkId, text: chunk.text });
        continue;
      }
      documents.set(chunk.docId, {
        docId: chunk.docId,
        title: chunk.title,
        docType: chunk.docType,
        version: chunk.version,
        chunks: [{ chunkId: chunk.chunkId, text: chunk.text }],
        sortVersion: chunk.version,
      });
    }
    const sorted = [...documents.values()]
      .sort((left, right) => {
        const byType =
          DOC_TYPE_ORDER[left.docType] - DOC_TYPE_ORDER[right.docType];
        return byType !== 0 ? byType : left.docId.localeCompare(right.docId);
      })
      .map(({ sortVersion: _sortVersion, ...document }) => document);
    return {
      ...this.retrievalInfo,
      documentCount: sorted.length,
      chunkCount: this.chunks.length,
      documents: sorted,
    };
  }

  async search(
    query: string,
    topK: number,
  ): Promise<KnowledgeSearchResponse> {
    const normalizedQuery = query.trim();
    const results =
      normalizedQuery.length > 0
        ? await this.retriever.retrieve(normalizedQuery, { topK })
        : [];
    return {
      ...this.retrievalInfo,
      query: normalizedQuery,
      results,
    };
  }
}
