import type { ApprovalRequest } from '../contracts';

export interface ApprovalStore {
  get(approvalId: string): Promise<ApprovalRequest | undefined>;
  save(request: ApprovalRequest): Promise<void>;
  list(): Promise<ApprovalRequest[]>;
  listByRun(runId: string): Promise<ApprovalRequest[]>;
  reset(): Promise<void>;
}
