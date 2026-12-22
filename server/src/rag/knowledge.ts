import type { DocumentType } from '../contracts';

export interface KnowledgeChunk {
  docId: string;
  chunkId: string;
  title: string;
  docType: DocumentType;
  version: number;
  text: string;
}

export const LEXICAL_RETRIEVER_NOTE =
  'Deterministic lexical-overlap baseline (not BM25).';
