import {
  SCHEMA_VERSION,
  type RetrievedEvidence,
} from '../contracts';
import {
  formatEvidenceRef,
  validateDiagnosisCitations,
} from './citation-validator';

const EVIDENCE: RetrievedEvidence[] = [
  {
    schemaVersion: SCHEMA_VERSION,
    docId: 'RB-ACC-001',
    chunkId: 'c1',
    title: '账号锁定排查与解锁 Runbook',
    docType: 'runbook',
    snippet: '账号被锁...',
    score: 0.72,
  },
  {
    schemaVersion: SCHEMA_VERSION,
    docId: 'POL-ACC-001',
    chunkId: 'c2',
    title: '账号解锁身份核验与审批政策',
    docType: 'policy',
    snippet: '审批要求...',
    score: 0.3,
  },
];

describe('diagnosis citation validation', () => {
  it('accepts references to retrieved doc and chunk pairs', () => {
    const ref = formatEvidenceRef(EVIDENCE[0]);
    expect(ref).toBe('RB-ACC-001#c1');
    const result = validateDiagnosisCitations([ref], EVIDENCE, 'resolve');
    expect(result).toEqual({
      valid: true,
      invalidRefs: [],
      insufficientEvidence: false,
    });
  });

  it('rejects references that are not in the current retrieval results', () => {
    const result = validateDiagnosisCitations(
      ['RB-ACC-001#c1', 'RB-NOT-FOUND#c1', 'RB-ACC-001#c99'],
      EVIDENCE,
      'resolve',
    );
    expect(result.valid).toBe(false);
    expect(result.invalidRefs).toEqual([
      'RB-NOT-FOUND#c1',
      'RB-ACC-001#c99',
    ]);
  });

  it('rejects doc-only references that omit the chunkId', () => {
    const result = validateDiagnosisCitations(
      ['RB-ACC-001'],
      EVIDENCE,
      'resolve',
    );
    expect(result.valid).toBe(false);
    expect(result.invalidRefs).toEqual(['RB-ACC-001']);
  });

  it('treats resolve without retrieved evidence or refs as insufficient evidence', () => {
    expect(validateDiagnosisCitations([], [], 'resolve')).toMatchObject({
      valid: false,
      insufficientEvidence: true,
    });
    expect(
      validateDiagnosisCitations([], EVIDENCE, 'resolve'),
    ).toMatchObject({
      valid: false,
      insufficientEvidence: true,
    });
  });

  it('allows escalation with empty refs but still rejects fabricated refs', () => {
    expect(validateDiagnosisCitations([], [], 'escalate')).toEqual({
      valid: true,
      invalidRefs: [],
      insufficientEvidence: false,
    });
    expect(
      validateDiagnosisCitations(['FAKE-DOC#c1'], [], 'escalate'),
    ).toMatchObject({
      valid: false,
      invalidRefs: ['FAKE-DOC#c1'],
    });
  });
});
