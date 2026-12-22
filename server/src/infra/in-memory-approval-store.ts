import { ApprovalRequestSchema, type ApprovalRequest } from '../contracts';
import type { ApprovalStore } from '../approvals';

export class InMemoryApprovalStore implements ApprovalStore {
  private approvals: Map<string, ApprovalRequest>;

  constructor(initialApprovals: ApprovalRequest[] = []) {
    this.approvals = this.buildMap(initialApprovals);
  }

  async get(approvalId: string): Promise<ApprovalRequest | undefined> {
    const approval = this.approvals.get(approvalId);
    return approval ? ApprovalRequestSchema.parse(approval) : undefined;
  }

  async save(request: ApprovalRequest): Promise<void> {
    const parsed = ApprovalRequestSchema.parse(request);
    this.approvals.set(parsed.id, parsed);
  }

  async list(): Promise<ApprovalRequest[]> {
    return [...this.approvals.values()].map((item) =>
      ApprovalRequestSchema.parse(item),
    );
  }

  async listByRun(runId: string): Promise<ApprovalRequest[]> {
    return [...this.approvals.values()]
      .filter((item) => item.runId === runId)
      .map((item) => ApprovalRequestSchema.parse(item));
  }

  async reset(): Promise<void> {
    this.approvals = new Map();
  }

  private buildMap(
    approvals: ApprovalRequest[],
  ): Map<string, ApprovalRequest> {
    const map = new Map<string, ApprovalRequest>();
    for (const approval of approvals) {
      const parsed = ApprovalRequestSchema.parse(approval);
      map.set(parsed.id, parsed);
    }
    return map;
  }
}
