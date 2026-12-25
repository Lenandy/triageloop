import type { AgentRunResult } from '../agent';
import type { ApprovalRequest, RunTrace, Ticket } from '../contracts';
import type {
  CreateTicketInput,
  DecideApprovalRequest,
  TicketRuntimeOperations,
} from './ticket-runtime-service';
import type { RunTraceListener } from './run-event-bus';

export const TENANT_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

export class InvalidTenantIdError extends Error {
  constructor() {
    super('Invalid tenantId');
    this.name = 'InvalidTenantIdError';
  }
}

export function assertValidTenantId(tenantId: string): string {
  if (!TENANT_ID_PATTERN.test(tenantId)) {
    throw new InvalidTenantIdError();
  }
  return tenantId;
}

export type TenantRuntimeFactory = (
  tenantId: string,
) => Promise<TicketRuntimeOperations>;

export interface TenantRuntimeRegistryOptions {
  defaultTenantId?: string;
  defaultRuntime: TicketRuntimeOperations;
  createRuntime: TenantRuntimeFactory;
}

export class TenantRuntimeRegistry implements TicketRuntimeOperations {
  private readonly defaultTenantId: string;
  private defaultRuntime: TicketRuntimeOperations;
  private readonly createRuntime: TenantRuntimeFactory;
  private readonly runtimes = new Map<
    string,
    Promise<TicketRuntimeOperations>
  >();

  constructor(options: TenantRuntimeRegistryOptions) {
    this.defaultTenantId = assertValidTenantId(
      options.defaultTenantId ?? 'default',
    );
    this.defaultRuntime = options.defaultRuntime;
    this.createRuntime = options.createRuntime;
    this.runtimes.set(
      this.defaultTenantId,
      Promise.resolve(options.defaultRuntime),
    );
  }

  async forTenant(tenantId: string): Promise<TicketRuntimeOperations> {
    const normalized = assertValidTenantId(tenantId);
    const existing = this.runtimes.get(normalized);
    if (existing) {
      return existing;
    }
    const created = this.createRuntime(normalized).catch((error: unknown) => {
      this.runtimes.delete(normalized);
      throw error;
    });
    this.runtimes.set(normalized, created);
    return created;
  }

  async resetTenant(
    tenantId: string,
    reset: (normalizedTenantId: string) => Promise<void>,
  ): Promise<TicketRuntimeOperations> {
    const normalized = assertValidTenantId(tenantId);
    const previous = this.runtimes.get(normalized);
    this.runtimes.delete(normalized);
    try {
      await reset(normalized);
      const created = this.createRuntime(normalized);
      this.runtimes.set(normalized, created);
      const runtime = await created;
      if (normalized === this.defaultTenantId) {
        this.defaultRuntime = runtime;
      }
      return runtime;
    } catch (error) {
      this.runtimes.delete(normalized);
      if (previous) {
        this.runtimes.set(normalized, previous);
      }
      throw error;
    }
  }

  private defaultService(): Promise<TicketRuntimeOperations> {
    return this.forTenant(this.defaultTenantId);
  }

  async createTicket(input: CreateTicketInput): Promise<Ticket> {
    return (await this.defaultService()).createTicket(input);
  }

  async listTickets(): Promise<Ticket[]> {
    return (await this.defaultService()).listTickets();
  }

  async getTicket(ticketId: string): Promise<Ticket> {
    return (await this.defaultService()).getTicket(ticketId);
  }

  async runTicket(ticketId: string): Promise<AgentRunResult> {
    return (await this.defaultService()).runTicket(ticketId);
  }

  async listRuns(): Promise<RunTrace[]> {
    return (await this.defaultService()).listRuns();
  }

  async getRun(runId: string): Promise<RunTrace> {
    return (await this.defaultService()).getRun(runId);
  }

  async listApprovals(): Promise<ApprovalRequest[]> {
    return (await this.defaultService()).listApprovals();
  }

  async getApproval(approvalId: string): Promise<ApprovalRequest> {
    return (await this.defaultService()).getApproval(approvalId);
  }

  async decideApproval(
    approvalId: string,
    input: DecideApprovalRequest,
  ): Promise<ApprovalRequest> {
    return (await this.defaultService()).decideApproval(approvalId, input);
  }

  async resumeRun(runId: string): Promise<AgentRunResult> {
    return (await this.defaultService()).resumeRun(runId);
  }

  subscribeToTicketEvents(
    ticketId: string,
    listener: RunTraceListener,
  ): () => void {
    return this.defaultRuntime.subscribeToTicketEvents(ticketId, listener);
  }
}

export async function resolveTenantRuntime(
  runtime: TicketRuntimeOperations,
  tenantId: string,
): Promise<TicketRuntimeOperations> {
  const candidate = runtime as TicketRuntimeOperations & {
    forTenant?: (tenantId: string) => Promise<TicketRuntimeOperations>;
  };
  if (typeof candidate.forTenant === 'function') {
    return candidate.forTenant(tenantId);
  }
  return runtime;
}
