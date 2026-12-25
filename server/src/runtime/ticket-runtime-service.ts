import { randomUUID } from 'node:crypto';
import {
  SCHEMA_VERSION,
  TicketSchema,
  type ApprovalRequest,
  type RunTrace,
  type Ticket,
  type TicketChannel,
} from '../contracts';
import type {
  ApprovalService,
  ApprovalStore,
  DecideApprovalInput,
} from '../approvals';
import type {
  AgentRunResult,
  TicketAgent,
} from '../agent';
import type { RunStore } from '../runs';
import type { TicketStore } from '../tickets';
import {
  RuntimeConflictError,
  RuntimeNotFoundError,
} from './runtime-errors';
import type {
  RunEventBus,
  RunTraceListener,
} from './run-event-bus';

export interface CreateTicketInput {
  id?: string;
  message: string;
  userId?: string;
  deviceId?: string;
  channel?: TicketChannel;
}

export type DecideApprovalRequest = Omit<
  DecideApprovalInput,
  'approvalId'
>;

export interface TicketRuntimeOperations {
  createTicket(input: CreateTicketInput): Promise<Ticket>;
  listTickets(): Promise<Ticket[]>;
  getTicket(ticketId: string): Promise<Ticket>;
  runTicket(ticketId: string): Promise<AgentRunResult>;
  listRuns(): Promise<RunTrace[]>;
  getRun(runId: string): Promise<RunTrace>;
  listApprovals(): Promise<ApprovalRequest[]>;
  getApproval(approvalId: string): Promise<ApprovalRequest>;
  decideApproval(
    approvalId: string,
    input: DecideApprovalRequest,
  ): Promise<ApprovalRequest>;
  resumeRun(runId: string): Promise<AgentRunResult>;
  subscribeToTicketEvents(
    ticketId: string,
    listener: RunTraceListener,
  ): () => void;
}

export interface TicketRuntimeDependencies {
  tickets: TicketStore;
  approvals: ApprovalStore;
  runs: RunStore;
  agent: TicketAgent;
  approvalService: ApprovalService;
  runEventBus?: RunEventBus;
  now?: () => Date;
  idFactory?: () => string;
}

export class TicketRuntimeService {
  private readonly now: () => Date;
  private readonly idFactory: () => string;

  constructor(private readonly deps: TicketRuntimeDependencies) {
    this.now = deps.now ?? (() => new Date());
    this.idFactory = deps.idFactory ?? (() => randomUUID());
  }

  async createTicket(input: CreateTicketInput): Promise<Ticket> {
    const timestamp = this.now().toISOString();
    const id =
      input.id?.trim() ||
      `T-${this.idFactory().slice(0, 8).toUpperCase()}`;
    if (await this.deps.tickets.get(id)) {
      throw new RuntimeConflictError(`Ticket already exists: ${id}`);
    }
    const ticket = TicketSchema.parse({
      schemaVersion: SCHEMA_VERSION,
      id,
      message: input.message,
      ...(input.userId ? { userId: input.userId } : {}),
      ...(input.deviceId ? { deviceId: input.deviceId } : {}),
      channel: input.channel ?? 'portal',
      status: 'new',
      notes: [],
      createdAt: timestamp,
      updatedAt: timestamp,
    });
    await this.deps.tickets.save(ticket);
    return ticket;
  }

  async listTickets(): Promise<Ticket[]> {
    return this.deps.tickets.list();
  }

  async getTicket(ticketId: string): Promise<Ticket> {
    const ticket = await this.deps.tickets.get(ticketId);
    if (!ticket) {
      throw new RuntimeNotFoundError(`Ticket not found: ${ticketId}`);
    }
    return ticket;
  }

  async runTicket(ticketId: string): Promise<AgentRunResult> {
    await this.getTicket(ticketId);
    return this.deps.agent.runTicket(ticketId);
  }

  async listRuns(): Promise<RunTrace[]> {
    return this.deps.runs.list();
  }

  async getRun(runId: string): Promise<RunTrace> {
    const trace = await this.deps.runs.get(runId);
    if (!trace) {
      throw new RuntimeNotFoundError(`Run not found: ${runId}`);
    }
    return trace;
  }

  async listApprovals(): Promise<ApprovalRequest[]> {
    return this.deps.approvals.list();
  }

  async getApproval(approvalId: string): Promise<ApprovalRequest> {
    const approval = await this.deps.approvals.get(approvalId);
    if (!approval) {
      throw new RuntimeNotFoundError(
        `Approval not found: ${approvalId}`,
      );
    }
    return approval;
  }

  async decideApproval(
    approvalId: string,
    input: DecideApprovalRequest,
  ): Promise<ApprovalRequest> {
    return this.deps.approvalService.decide({
      ...input,
      approvalId,
    });
  }

  async resumeRun(runId: string): Promise<AgentRunResult> {
    return this.deps.agent.resume(runId);
  }

  subscribeToTicketEvents(
    ticketId: string,
    listener: RunTraceListener,
  ): () => void {
    if (!this.deps.runEventBus) {
      return () => undefined;
    }
    return this.deps.runEventBus.subscribeTicket(ticketId, listener);
  }
}
