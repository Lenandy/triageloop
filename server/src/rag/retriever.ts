import type { RetrievedEvidence } from '../contracts';

export interface RetrievalOptions {
  topK?: number;
  minScore?: number;
}

export interface Retriever {
  retrieve(
    query: string,
    options?: RetrievalOptions,
  ): Promise<RetrievedEvidence[]>;
}
