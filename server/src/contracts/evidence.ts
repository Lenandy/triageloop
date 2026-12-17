import { z } from 'zod';
import { SchemaVersionSchema } from './common';

export const DocumentTypeSchema = z.enum(['runbook', 'policy', 'history_ticket']);

export const EvidenceSourceSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('ticket'), id: z.string().min(1) }),
  z.object({
    type: z.literal('doc'),
    id: z.string().min(1),
    chunkId: z.string().min(1),
  }),
  z.object({ type: z.literal('tool'), id: z.string().min(1) }),
]);

export const EvidenceFactSchema = z.object({
  fact: z.string().min(1),
  value: z.string(),
  source: EvidenceSourceSchema,
  confidence: z.number().min(0).max(1),
});

export const EvidenceHypothesisSchema = z.object({
  statement: z.string().min(1),
  confidence: z.number().min(0).max(1),
  basis: z.string().optional(),
});

export const EvidenceBoardSchema = z.object({
  schemaVersion: SchemaVersionSchema,
  confirmedFacts: z.array(EvidenceFactSchema),
  hypotheses: z.array(EvidenceHypothesisSchema),
  ruledOut: z.array(EvidenceHypothesisSchema),
  openQuestions: z.array(z.string()),
});

export const RetrievedEvidenceSchema = z.object({
  schemaVersion: SchemaVersionSchema,
  docId: z.string().min(1),
  chunkId: z.string().min(1),
  title: z.string().min(1),
  docType: DocumentTypeSchema,
  snippet: z.string().min(1),
  score: z.number().nonnegative(),
});

export type EvidenceSource = z.infer<typeof EvidenceSourceSchema>;
export type EvidenceFact = z.infer<typeof EvidenceFactSchema>;
export type EvidenceHypothesis = z.infer<typeof EvidenceHypothesisSchema>;
export type EvidenceBoard = z.infer<typeof EvidenceBoardSchema>;
export type RetrievedEvidence = z.infer<typeof RetrievedEvidenceSchema>;
export type DocumentType = z.infer<typeof DocumentTypeSchema>;
