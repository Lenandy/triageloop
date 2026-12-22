import {
  TicketChannelSchema,
  type ApprovalRequest,
  type JsonObject,
  type TicketChannel,
} from '../contracts';
import type { AgentRunResult } from '../agent';
import type {
  CreateTicketInput,
  TicketRuntimeService,
} from './ticket-runtime-service';

export interface TicketCliOptions {
  ticketId?: string;
  createTicket?: CreateTicketInput;
  decision: 'approved' | 'rejected';
  decidedBy: string;
  reason?: string;
  modifiedArgs?: JsonObject;
  json: boolean;
}

export interface TicketCliDependencies {
  createRuntime: () => Promise<TicketRuntimeService>;
  stdout?: (line: string) => void;
}

export interface TicketCliResult {
  exitCode: number;
  ticketId: string;
  result: AgentRunResult;
  approval: ApprovalRequest | null;
}

export const TICKET_CLI_USAGE = [
  'Usage: pnpm --dir server run:ticket -- (--ticket <id> | --message <text>) [options]',
  'Options: --user <id> --device <id> --channel portal|email|chat|phone',
  '         --decision approve|reject (default: reject) --decided-by <name> --reason <text>',
  '         --modified-args <json-object> --json',
].join('\n');

const USAGE = TICKET_CLI_USAGE;

export function parseTicketCliArgs(argv: string[]): TicketCliOptions {
  let ticketId: string | undefined;
  let message: string | undefined;
  let userId: string | undefined;
  let deviceId: string | undefined;
  let channel: TicketChannel | undefined;
  let decision: 'approved' | 'rejected' = 'rejected';
  let decidedBy = 'cli-operator';
  let reason: string | undefined;
  let modifiedArgs: JsonObject | undefined;
  let json = false;

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--') {
      continue;
    }
    const nextValue = (flag: string): string => {
      const value = argv[index + 1];
      if (!value) {
        throw new Error(`${flag} requires a value\n${USAGE}`);
      }
      index += 1;
      return value;
    };
    if (arg === '--ticket') {
      ticketId = nextValue(arg);
    } else if (arg === '--message') {
      message = nextValue(arg);
    } else if (arg === '--user') {
      userId = nextValue(arg);
    } else if (arg === '--device') {
      deviceId = nextValue(arg);
    } else if (arg === '--channel') {
      const parsedChannel = TicketChannelSchema.safeParse(nextValue(arg));
      if (!parsedChannel.success) {
        throw new Error(`Invalid channel value\n${USAGE}`);
      }
      channel = parsedChannel.data;
    } else if (arg === '--decision') {
      const value = nextValue(arg);
      if (value === 'approve' || value === 'approved') {
        decision = 'approved';
      } else if (value === 'reject' || value === 'rejected') {
        decision = 'rejected';
      } else {
        throw new Error(`Invalid --decision value\n${USAGE}`);
      }
    } else if (arg === '--decided-by') {
      decidedBy = nextValue(arg);
    } else if (arg === '--reason') {
      reason = nextValue(arg);
    } else if (arg === '--modified-args') {
      let parsedArgs: unknown;
      try {
        parsedArgs = JSON.parse(nextValue(arg)) as unknown;
      } catch {
        throw new Error(`--modified-args must be valid JSON\n${USAGE}`);
      }
      if (
        parsedArgs === null ||
        typeof parsedArgs !== 'object' ||
        Array.isArray(parsedArgs)
      ) {
        throw new Error(
          `--modified-args must be a JSON object\n${USAGE}`,
        );
      }
      modifiedArgs = parsedArgs as JsonObject;
    } else if (arg === '--json') {
      json = true;
    } else {
      throw new Error(`Unknown argument: ${arg}\n${USAGE}`);
    }
  }

  if ((ticketId && message) || (!ticketId && !message)) {
    throw new Error(
      `Provide exactly one of --ticket or --message\n${USAGE}`,
    );
  }

  return {
    ticketId,
    createTicket: message
      ? {
          message,
          ...(userId ? { userId } : {}),
          ...(deviceId ? { deviceId } : {}),
          ...(channel ? { channel } : {}),
        }
      : undefined,
    decision,
    decidedBy,
    reason,
    modifiedArgs,
    json,
  };
}

export async function runTicketCli(
  argv: string[],
  deps: TicketCliDependencies,
): Promise<TicketCliResult> {
  const options = parseTicketCliArgs(argv);
  const write = deps.stdout ?? ((line: string) => console.log(line));
  const runtime = await deps.createRuntime();

  let ticketId = options.ticketId;
  if (!ticketId && options.createTicket) {
    const ticket = await runtime.createTicket(options.createTicket);
    ticketId = ticket.id;
  }
  if (!ticketId) {
    throw new Error('Ticket id could not be resolved');
  }

  let result = await runtime.runTicket(ticketId);
  let approval: ApprovalRequest | null = null;
  if (result.outcome === 'awaiting_approval') {
    if (!result.pendingApprovalId) {
      throw new Error('Run is awaiting approval without an approval id');
    }
    approval = await runtime.decideApproval(result.pendingApprovalId, {
      decision: options.decision,
      decidedBy: options.decidedBy,
      ...(options.reason ? { reason: options.reason } : {}),
      ...(options.modifiedArgs !== undefined
        ? { modifiedArgs: options.modifiedArgs }
        : {}),
    });
    result = await runtime.resumeRun(result.runId);
  }

  if (options.json) {
    write(
      JSON.stringify(
        {
          ticketId,
          runId: result.runId,
          state: result.state,
          outcome: result.outcome,
          approval,
          trace: result.trace,
        },
        null,
        2,
      ),
    );
  } else {
    write(
      `ticket=${ticketId} run=${result.runId} state=${result.state} outcome=${result.outcome}`,
    );
    if (approval) {
      write(
        `approval=${approval.status} decidedBy=${approval.decidedBy ?? 'unknown'}`,
      );
    }
    write(`traceEvents=${result.trace.events.length}`);
  }

  return {
    exitCode: 0,
    ticketId,
    result,
    approval,
  };
}
