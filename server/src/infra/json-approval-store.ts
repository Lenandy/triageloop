import { join } from 'node:path';
import {
  ApprovalFileSchema,
  ApprovalRequestSchema,
  SCHEMA_VERSION,
  type ApprovalRequest,
} from '../contracts';
import type { ApprovalStore } from '../approvals';
import {
  readOptionalJsonFile,
  writeJsonFileAtomic,
} from './json-file';

export interface JsonApprovalStoreOptions {
  runtimeDir: string;
}

export class JsonApprovalStore implements ApprovalStore {
  private readonly filePath: string;

  constructor(options: JsonApprovalStoreOptions) {
    this.filePath = join(options.runtimeDir, 'approvals.json');
  }

  async get(approvalId: string): Promise<ApprovalRequest | undefined> {
    const file = await this.loadFile();
    return file.approvals.find((item) => item.id === approvalId);
  }

  async save(request: ApprovalRequest): Promise<void> {
    const parsed = ApprovalRequestSchema.parse(request);
    const file = await this.loadFile();
    const index = file.approvals.findIndex((item) => item.id === parsed.id);
    if (index >= 0) {
      file.approvals[index] = parsed;
    } else {
      file.approvals.push(parsed);
    }
    await this.writeFile(file.approvals);
  }

  async list(): Promise<ApprovalRequest[]> {
    const file = await this.loadFile();
    return structuredClone(file.approvals);
  }

  async listByRun(runId: string): Promise<ApprovalRequest[]> {
    const approvals = await this.list();
    return approvals.filter((item) => item.runId === runId);
  }

  async reset(): Promise<void> {
    await this.writeFile([]);
  }

  private async loadFile(): Promise<{
    schemaVersion: 1;
    approvals: ApprovalRequest[];
  }> {
    const raw = await readOptionalJsonFile(this.filePath);
    if (raw === undefined) {
      return { schemaVersion: SCHEMA_VERSION, approvals: [] };
    }
    return ApprovalFileSchema.parse(raw);
  }

  private async writeFile(approvals: ApprovalRequest[]): Promise<void> {
    await writeJsonFileAtomic(
      this.filePath,
      ApprovalFileSchema.parse({
        schemaVersion: SCHEMA_VERSION,
        approvals,
      }),
    );
  }
}
