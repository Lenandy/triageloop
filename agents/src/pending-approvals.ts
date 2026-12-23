import { randomUUID } from 'node:crypto';

export type ApprovalDecision = 'approve' | 'reject';

export interface PendingApproval {
  id: string;
  sessionId: string;
  toolName: string;
  arguments: string;
  decision: Promise<boolean>;
  cancel: () => void;
}

export interface RequestApprovalInput {
  sessionId: string;
  toolName: string;
  arguments?: string;
  timeoutMs: number;
}

interface PendingEntry {
  resolve: (decision: ApprovalDecision) => void;
  cancel: () => void;
}

export class ApprovalRegistry {
  private readonly pending = new Map<string, PendingEntry>();

  request(input: RequestApprovalInput): PendingApproval {
    const id = `apr-${randomUUID()}`;
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let resolveDecision!: (approved: boolean) => void;
    const decision = new Promise<boolean>((resolve) => {
      resolveDecision = resolve;
    });

    const finish = (approved: boolean): void => {
      if (settled) {
        return;
      }
      settled = true;
      if (timer) {
        clearTimeout(timer);
      }
      this.pending.delete(id);
      resolveDecision(approved);
    };

    timer = setTimeout(() => finish(false), input.timeoutMs);
    timer.unref?.();
    this.pending.set(id, {
      resolve: (value) => finish(value === 'approve'),
      cancel: () => finish(false),
    });

    return {
      id,
      sessionId: input.sessionId,
      toolName: input.toolName,
      arguments: input.arguments ?? '',
      decision,
      cancel: () => finish(false),
    };
  }

  decide(
    approvalId: string,
    decision: ApprovalDecision,
  ): 'resolved' | 'not_found' {
    const entry = this.pending.get(approvalId);
    if (!entry) {
      return 'not_found';
    }
    entry.resolve(decision);
    return 'resolved';
  }

  cancelAll(): void {
    for (const entry of [...this.pending.values()]) {
      entry.cancel();
    }
  }
}
