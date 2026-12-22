import type {
  DiagnosisOutcome,
  RetrievedEvidence,
} from '../contracts';

export interface CitationValidationResult {
  valid: boolean;
  invalidRefs: string[];
  insufficientEvidence: boolean;
}

export function formatEvidenceRef(
  evidence: Pick<RetrievedEvidence, 'docId' | 'chunkId'>,
): string {
  return `${evidence.docId}#${evidence.chunkId}`;
}

export function validateDiagnosisCitations(
  evidenceRefs: string[],
  retrievedEvidence: RetrievedEvidence[],
  outcome: DiagnosisOutcome,
): CitationValidationResult {
  const validRefs = new Set(retrievedEvidence.map(formatEvidenceRef));
  const invalidRefs = [...new Set(evidenceRefs)].filter(
    (ref) => !validRefs.has(ref),
  );
  const insufficientEvidence =
    outcome === 'resolve' &&
    (retrievedEvidence.length === 0 || evidenceRefs.length === 0);
  return {
    valid: invalidRefs.length === 0 && !insufficientEvidence,
    invalidRefs,
    insufficientEvidence,
  };
}
