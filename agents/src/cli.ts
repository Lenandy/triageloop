import { join } from 'node:path';
import {
  createInterface,
  type Interface as ReadlineInterface,
} from 'node:readline/promises';
import { MemorySession, type RunStreamEvent } from '@openai/agents';
import {
  InputGuardrailTripwireTriggered,
  OutputGuardrailTripwireTriggered,
} from '@openai/agents';
import {
  getDefaultProjectRoot,
  loadAgentsConfig,
  loadEnvFileIfPresent,
} from './config.js';
import {
  createTriageLoopRuntime,
  runSupervisorTurn,
  type TriageLoopRuntime,
} from './runtime.js';

const USAGE = `Usage: pnpm --dir agents chat [options]

Options:
  --message <text>          Run a single turn with the given message
  --draft <text>            Extract a structured TicketDraft (Zod outputType)
  --no-stream               Disable streaming events (non-streaming run)
  --auto-approve-tools      Approve start_ticket_run tool calls automatically (non-interactive smoke only)
  --help, -h                Show this help

Environment (loaded from project root .env if present):
  LLM_BASE_URL, LLM_API_KEY, LLM_MODEL       DeepSeek OpenAI-compatible config
  TRIAGELOOP_API_URL                          default http://localhost:3000
  TRIAGELOOP_API_TOKEN                        optional Bearer token when API auth is enabled
  AGENTS_TRACE_PATH                           default .data/agents/traces.jsonl (local only)

Interactive mode reads multiple lines and keeps session memory. Type "quit" or "exit" to leave.`;

interface CliOptions {
  help: boolean;
  message?: string;
  draft?: string;
  stream: boolean;
  autoApproveTools: boolean;
}

function parseArgs(argv: string[]): CliOptions {
  const options: CliOptions = {
    help: false,
    stream: true,
    autoApproveTools: false,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (!arg || arg === '--') {
      continue;
    }
    if (arg === '--help' || arg === '-h') {
      options.help = true;
    } else if (arg === '--no-stream') {
      options.stream = false;
    } else if (arg === '--auto-approve-tools') {
      options.autoApproveTools = true;
    } else if (arg === '--message') {
      const value = argv[index + 1];
      if (!value) {
        throw new Error('--message requires a value');
      }
      options.message = value;
      index += 1;
    } else if (arg.startsWith('--message=')) {
      options.message = arg.slice('--message='.length);
    } else if (arg === '--draft') {
      const value = argv[index + 1];
      if (!value) {
        throw new Error('--draft requires a value');
      }
      options.draft = value;
      index += 1;
    } else if (arg.startsWith('--draft=')) {
      options.draft = arg.slice('--draft='.length);
    } else {
      throw new Error(`Unknown argument: ${arg}\n${USAGE}`);
    }
  }
  return options;
}

function describeEvent(event: RunStreamEvent): string | undefined {
  if (event.type === 'agent_updated_stream_event') {
    return `[handoff] -> ${event.agent.name}`;
  }
  if (event.type !== 'run_item_stream_event') {
    return undefined;
  }
  switch (event.name) {
    case 'handoff_requested':
      return '[handoff] requested';
    case 'handoff_occurred':
      return '[handoff] occurred';
    case 'tool_called':
      return '[tool] called';
    case 'tool_output':
      return '[tool] output';
    case 'tool_approval_requested':
      return '[tool] approval requested';
    default:
      return undefined;
  }
}

function printError(error: unknown): void {
  if (error instanceof InputGuardrailTripwireTriggered) {
    console.error(
      '安全护栏拦截：输入包含绕过审批相关指令。TriageLoop 的高风险动作必须经过人工审批 Gate。',
    );
    return;
  }
  if (error instanceof OutputGuardrailTripwireTriggered) {
    console.error('安全护栏拦截：模型输出包含疑似密钥/私钥内容，已阻止输出。');
    return;
  }
  console.error(error instanceof Error ? error.message : String(error));
}

async function askYesNo(
  rl: ReadlineInterface,
  prompt: string,
): Promise<boolean> {
  try {
    const answer = await rl.question(prompt);
    return /^y(es)?$/i.test(answer.trim());
  } catch {
    return false;
  }
}

async function runOneTurn(
  runtime: TriageLoopRuntime,
  rl: ReadlineInterface | undefined,
  input: string,
  options: { stream: boolean; autoApproveTools: boolean },
): Promise<void> {
  let printedDelta = false;
  try {
    const turn = await runSupervisorTurn(runtime, {
      input,
      stream: options.stream,
      maxTurns: 12,
      session: runtime.session,
      autoApproveTools: options.autoApproveTools,
      ...(rl && process.stdin.isTTY
        ? {
            confirmTool: async (item) =>
              askYesNo(
                rl,
                `允许调用工具 ${item.name ?? 'unknown'}(${item.arguments ?? ''})？[y/N] `,
              ),
          }
        : {}),
      onTextDelta: (delta) => {
        printedDelta = true;
        process.stdout.write(delta);
      },
      onEvent: (event) => {
        const label = describeEvent(event);
        if (label) {
          process.stderr.write(`${label}\n`);
        }
      },
    });
    if (printedDelta) {
      process.stdout.write('\n');
    }
    const output = turn.finalOutput;
    if (output !== undefined && output !== null) {
      if (typeof output === 'string') {
        if (!printedDelta) {
          process.stdout.write(`${output}\n`);
        }
      } else {
        process.stdout.write(`${JSON.stringify(output, null, 2)}\n`);
      }
    }
    if (turn.approvals.length > 0) {
      const summary = turn.approvals
        .map(
          (item) =>
            `${item.toolName}:${item.approved ? 'approved' : 'rejected'}`,
        )
        .join(', ');
      process.stderr.write(`[hitl] ${summary}\n`);
    }
  } catch (error) {
    printError(error);
  }
  process.stdout.write('\n');
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    console.log(USAGE);
    return;
  }

  const projectRoot = getDefaultProjectRoot();
  loadEnvFileIfPresent(join(projectRoot, '.env'));
  const config = loadAgentsConfig(process.env, projectRoot);
  const runtime = await createTriageLoopRuntime({
    config,
    ...(options.draft ? { connectMcp: false } : {}),
  });
  runtime.session = new MemorySession();
  const rl = options.draft
    ? undefined
    : createInterface({
        input: process.stdin,
        output: process.stdout,
      });

  try {
    if (options.draft) {
      const result = await runtime.runner.run(
        runtime.agents.draft,
        options.draft,
      );
      console.log(JSON.stringify(result.finalOutput, null, 2));
      return;
    }
    if (!rl) {
      return;
    }
    if (options.message) {
      await runOneTurn(runtime, rl, options.message, options);
      return;
    }

    console.log(
      'TriageLoop Supervisor（OpenAI Agents SDK + DeepSeek）。输入消息开始对话，quit/exit 退出。',
    );
    for (;;) {
      let line: string;
      try {
        line = await rl.question('你> ');
      } catch {
        break;
      }
      const trimmed = line.trim();
      if (!trimmed) {
        continue;
      }
      if (trimmed === 'quit' || trimmed === 'exit') {
        break;
      }
      await runOneTurn(runtime, rl, trimmed, options);
    }
  } finally {
    rl?.close();
    await runtime.close();
  }
}

void main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
