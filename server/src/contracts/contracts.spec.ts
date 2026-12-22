import {
  AgentStateSchema,
  ApprovalRequestSchema,
  DiagnosisSchema,
  EvidenceBoardSchema,
  GoldenCaseSchema,
  RunTraceSchema,
  SCHEMA_VERSION,
  TicketAssessmentSchema,
  TicketSchema,
  ToolResultSchema,
  TraceEventTypeSchema,
} from './index';

const NOW = '2026-12-17T02:00:00.000Z';

function validTicket(): Record<string, unknown> {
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
  };
}

describe('contracts schemas', () => {
  it('accepts a valid ticket and exposes schemaVersion 1', () => {
    const parsed = TicketSchema.parse(validTicket());
    expect(parsed.schemaVersion).toBe(1);
    expect(parsed.id).toBe('T-2001');
  });

  it('rejects tickets with invalid status or missing version', () => {
    expect(
      TicketSchema.safeParse({ ...validTicket(), status: 'done' }).success,
    ).toBe(false);
    const withoutVersion: Record<string, unknown> = { ...validTicket() };
    delete withoutVersion.schemaVersion;
    expect(TicketSchema.safeParse(withoutVersion).success).toBe(false);
  });

  it('rejects invalid assessment categories and priorities', () => {
    const assessment = {
      schemaVersion: SCHEMA_VERSION,
      category: 'account_lock',
      priority: 'P2',
      userId: 'U1008',
      missingInfo: [],
      summary: '账号锁定',
    };
    expect(TicketAssessmentSchema.safeParse(assessment).success).toBe(true);
    expect(
      TicketAssessmentSchema.safeParse({ ...assessment, category: 'other' })
        .success,
    ).toBe(false);
    expect(
      TicketAssessmentSchema.safeParse({ ...assessment, priority: 'P9' })
        .success,
    ).toBe(false);
  });

  it('requires version fields on versioned contracts', () => {
    const board = {
      schemaVersion: SCHEMA_VERSION,
      confirmedFacts: [],
      hypotheses: [],
      ruledOut: [],
      openQuestions: [],
    };
    expect(EvidenceBoardSchema.safeParse(board).success).toBe(true);
    const withoutVersion: Record<string, unknown> = { ...board };
    delete withoutVersion.schemaVersion;
    expect(EvidenceBoardSchema.safeParse(withoutVersion).success).toBe(false);
  });

  it('accepts valid tool results and rejects invalid ones', () => {
    const result = {
      schemaVersion: SCHEMA_VERSION,
      tool: 'get_user',
      ok: true,
      summary: 'User U1008 found',
      durationMs: 1,
      risk: 'low',
    };
    expect(ToolResultSchema.safeParse(result).success).toBe(true);
    expect(
      ToolResultSchema.safeParse({ ...result, durationMs: -1 }).success,
    ).toBe(false);
    expect(
      ToolResultSchema.safeParse({ ...result, errorCode: 'NOT_A_CODE' })
        .success,
    ).toBe(false);
  });

  it('validates approval records and agent states', () => {
    const approval = {
      schemaVersion: SCHEMA_VERSION,
      id: 'APR-1',
      runId: 'run-1',
      ticketId: 'T-2001',
      tool: 'unlock_account',
      args: { userId: 'U1008', reason: 'locked' },
      summary: 'Unlock U1008',
      risk: 'high',
      status: 'pending',
      requestedAt: NOW,
    };
    expect(ApprovalRequestSchema.safeParse(approval).success).toBe(true);
    expect(
      ApprovalRequestSchema.safeParse({ ...approval, status: 'maybe' })
        .success,
    ).toBe(false);
    expect(AgentStateSchema.safeParse('AwaitApproval').success).toBe(true);
    expect(AgentStateSchema.safeParse('Unknown').success).toBe(false);
  });

  it('rejects proposedAction when diagnosis outcome is escalate', () => {
    const proposedAction = {
      tool: 'unlock_account',
      args: { userId: 'U1008', reason: 'identity verified' },
      rationale: 'requires approval',
      risk: 'high',
    };
    const base = {
      schemaVersion: SCHEMA_VERSION,
      summary: '账号锁定，可解锁。',
      rootCause: '连续输错密码',
      evidenceRefs: ['RB-ACC-001#c1'],
      proposedAction,
    };
    expect(
      DiagnosisSchema.safeParse({ ...base, outcome: 'resolve' }).success,
    ).toBe(true);
    expect(
      DiagnosisSchema.safeParse({ ...base, outcome: 'escalate' }).success,
    ).toBe(false);
    const { proposedAction: _omitted, ...withoutAction } = base;
    expect(
      DiagnosisSchema.safeParse({ ...withoutAction, outcome: 'escalate' })
        .success,
    ).toBe(true);
  });

  it('validates RunTrace and FakeLlm usage placeholders', () => {
    const trace = {
      schemaVersion: SCHEMA_VERSION,
      runId: 'run-1',
      ticketId: 'T-2001',
      promptVersion: 'bootstrap-v1',
      model: 'fake-llm-v1',
      usage: {
        source: 'fake',
        inputTokens: null,
        outputTokens: null,
        costUsd: null,
      },
      latencyMs: 5,
      startedAt: NOW,
      events: [],
    };
    expect(RunTraceSchema.safeParse(trace).success).toBe(true);
    expect(
      RunTraceSchema.safeParse({
        ...trace,
        usage: { ...trace.usage, source: 'real-model' },
      }).success,
    ).toBe(false);
    expect(
      RunTraceSchema.safeParse({ ...trace, schemaVersion: 0 }).success,
    ).toBe(false);
  });

  it('accepts additive structured_output and llm_call trace event types', () => {
    expect(TraceEventTypeSchema.safeParse('structured_output').success).toBe(
      true,
    );
    expect(TraceEventTypeSchema.safeParse('llm_call').success).toBe(true);
    expect(TraceEventTypeSchema.safeParse('state_transition').success).toBe(
      true,
    );
  });

  it('validates the golden case shape', () => {
    const golden = {
      schemaVersion: SCHEMA_VERSION,
      id: 'GT-001',
      input: { message: '账号被锁了，工号 U1008', channel: 'portal' },
      labels: {
        category: 'account_lock',
        priority: 'P2',
        relevant_doc_ids: ['RB-ACC-001'],
        required_tools: ['get_user', 'unlock_account'],
        expected_action: 'unlock_account',
        needs_approval: true,
        expected_outcome: 'resolved',
      },
      tags: ['happy-path'],
    };
    expect(GoldenCaseSchema.safeParse(golden).success).toBe(true);
    expect(
      GoldenCaseSchema.safeParse({ ...golden, id: 'CASE-1' }).success,
    ).toBe(false);
  });
});
