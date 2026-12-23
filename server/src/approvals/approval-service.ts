import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import {
  ApprovalRequestSchema,
  JsonObjectSchema,
  SCHEMA_VERSION,
  type ApprovalRequest,
  type JsonObject,
  type ToolRisk,
} from '../contracts';
import type { ApprovalStore } from './approval-store';
import { InMemoryKeyedLock, type KeyedLock } from '../concurrency';

export type ApprovalServiceErrorCode =
  | 'NOT_FOUND'
  | 'ALREADY_DECIDED'
  | 'INVALID_INPUT';

export class ApprovalServiceError extends Error {
  constructor(
    readonly code: ApprovalServiceErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'ApprovalServiceError';
  }
}

const DecideApprovalInputSchema = z.object({
  approvalId: z.string().min(1),
  decision: z.enum(['approved', 'rejected']),
  decidedBy: z.string().min(1),
  reason: z.string().min(1).optional(),
  modifiedArgs: JsonObjectSchema.optional(),
});

export type DecideApprovalInput = z.infer<typeof DecideApprovalInputSchema>;

export interface CreateApprovalInput {
  runId: string;
  ticketId: string;
  tool: string;
  args: JsonObject;
  summary: string;
  risk: ToolRisk;
}

export interface ApprovalServiceOptions {
  store: ApprovalStore;
  now?: () => Date;
  idFactory?: () => string;
  lock?: KeyedLock;
}

export class ApprovalService {
  private readonly store: ApprovalStore;
  private readonly now: () => Date;
  private readonly idFactory: () => string;
  private readonly lock: KeyedLock;

  constructor(options: ApprovalServiceOptions) {
    this.store = options.store;
    this.now = options.now ?? (() => new Date());
    this.idFactory = options.idFactory ?? (() => `APR-${randomUUID()}`);
    this.lock = options.lock ?? new InMemoryKeyedLock();
  }

  async createRequest(input: CreateApprovalInput): Promise<ApprovalRequest> {
    const request = ApprovalRequestSchema.parse({
      schemaVersion: SCHEMA_VERSION,
      id: this.idFactory(),
      runId: input.runId,
      ticketId: input.ticketId,
      tool: input.tool,
      args: input.args,
      summary: input.summary,
      risk: input.risk,
      status: 'pending',
      requestedAt: this.now().toISOString(),
    });
    await this.store.save(request);
    return request;
  }

  async get(approvalId: string): Promise<ApprovalRequest | undefined> {
    return this.store.get(approvalId);
  }

  async listByRun(runId: string): Promise<ApprovalRequest[]> {
    return this.store.listByRun(runId);
  }

  async decide(rawInput: DecideApprovalInput): Promise<ApprovalRequest> {
    const parsed = DecideApprovalInputSchema.safeParse(rawInput);
    if (!parsed.success) {
      const issues = parsed.error.issues
        .map((issue) =>
          issue.path.length > 0
            ? `${issue.path.join('.')}: ${issue.message}`
            : issue.message,
        )
        .join('; ');
      throw new ApprovalServiceError(
        'INVALID_INPUT',
        `Invalid approval decision input: ${issues}`,
      );
    }

    return this.lock.runExclusive(
      `approval:${parsed.data.approvalId}`,
      async () => {
        const existing = await this.store.get(parsed.data.approvalId);
        if (!existing) {
          throw new ApprovalServiceError(
            'NOT_FOUND',
            `Approval request not found: ${parsed.data.approvalId}`,
          );
        }
        if (existing.status !== 'pending') {
          throw new ApprovalServiceError(
            'ALREADY_DECIDED',
            `Approval request ${existing.id} has already been decided (${existing.status})`,
          );
        }

        const modifiedArgs = parsed.data.modifiedArgs;
        if (
          parsed.data.decision === 'rejected' &&
          modifiedArgs !== undefined
        ) {
          throw new ApprovalServiceError(
            'INVALID_INPUT',
            'modifiedArgs is only allowed when approving an approval request',
          );
        }

        const argsWereModified =
          parsed.data.decision === 'approved' &&
          modifiedArgs !== undefined &&
          !isDeepStrictEqual(modifiedArgs, existing.args);
        const decided = ApprovalRequestSchema.parse({
          ...existing,
          args: argsWereModified ? modifiedArgs : existing.args,
          ...(argsWereModified
            ? {
                originalArgs: existing.originalArgs ?? existing.args,
                modified: true,
              }
            : {
                ...(existing.originalArgs !== undefined
                  ? { originalArgs: existing.originalArgs }
                  : {}),
                ...(existing.modified !== undefined
                  ? { modified: existing.modified }
                  : {}),
              }),
          status: parsed.data.decision,
          decidedBy: parsed.data.decidedBy,
          ...(parsed.data.reason ? { reason: parsed.data.reason } : {}),
          decidedAt: this.now().toISOString(),
        });
        await this.store.save(decided);
        return decided;
      },
    );
  }
}
