import {
  Agent,
  OpenAIProvider,
  Runner,
  type AgentInputItem,
  type AgentOutputType,
  type Model,
  type ModelProvider,
  type RunResult,
  type RunState,
  type RunStreamEvent,
  type RunToolApprovalItem,
  type Session,
  type StreamedRunResult,
} from '@openai/agents';
import { TriageLoopApiClient, type FetchLike } from './api.js';
import {
  createTriageLoopAgents,
  type CreateTriageLoopAgentsOptions,
} from './agents.js';
import {
  loadAgentsConfig,
  type AgentsConfig,
} from './config.js';
import {
  configureLocalTracing,
  type LocalTraceProcessor,
} from './tracing.js';
import {
  createTriageLoopMcpServer,
  READ_ONLY_MCP_TOOL_NAMES,
} from './tools.js';

export interface CreateTriageLoopRuntimeOptions {
  config?: AgentsConfig;
  env?: NodeJS.ProcessEnv;
  apiClient?: TriageLoopApiClient;
  fetchImpl?: FetchLike;
  model?: Model;
  mcpServer?: ReturnType<typeof createTriageLoopMcpServer> | null;
  connectMcp?: boolean;
  enableTracing?: boolean;
  traceFilePath?: string | null;
}

export interface TriageLoopRuntime {
  config: AgentsConfig;
  agents: ReturnType<typeof createTriageLoopAgents>;
  runner: Runner;
  mcpServer?: ReturnType<typeof createTriageLoopMcpServer>;
  traceProcessor?: LocalTraceProcessor;
  session?: Session;
  close(): Promise<void>;
}

async function createOpenAIProviderWithHeaders(
  config: AgentsConfig,
): Promise<OpenAIProvider> {
  const originalFetch = globalThis.fetch;
  const wrappedFetch: typeof fetch = (input, init) => {
    const headers = new Headers(
      input instanceof Request ? input.headers : undefined,
    );
    if (init?.headers) {
      new Headers(init.headers).forEach((value, key) => {
        headers.set(key, value);
      });
    }
    headers.set('User-Agent', config.userAgent);
    headers.set('x-opencode-session', config.sessionId);
    return originalFetch(input, { ...init, headers });
  };
  globalThis.fetch = wrappedFetch;
  try {
    const provider = new OpenAIProvider({
      apiKey: config.apiKey,
      baseURL: config.baseUrl,
      useResponses: false,
    });
    // OpenAIProvider 在首次 getModel 时才创建 OpenAI client 并捕获当前 fetch；
    // 预先实例化模型以固化请求头包装，然后恢复全局 fetch 避免影响其它客户端。
    await provider.getModel(config.model);
    return provider;
  } finally {
    globalThis.fetch = originalFetch;
  }
}

export async function createTriageLoopRuntime(
  options: CreateTriageLoopRuntimeOptions = {},
): Promise<TriageLoopRuntime> {
  const config = options.config ?? loadAgentsConfig(options.env);
  const apiClient =
    options.apiClient ??
    new TriageLoopApiClient({
      baseUrl: config.apiBaseUrl,
      fetchImpl: options.fetchImpl,
      ...(config.apiToken ? { apiToken: config.apiToken } : {}),
    });

  let mcpServer: ReturnType<typeof createTriageLoopMcpServer> | undefined;
  if (options.mcpServer === null) {
    mcpServer = undefined;
  } else if (options.mcpServer) {
    mcpServer = options.mcpServer;
  } else if (options.connectMcp !== false) {
    mcpServer = createTriageLoopMcpServer({
      projectRoot: config.projectRoot,
      serverDir: config.serverDir,
    });
    await mcpServer.connect();
  }

  const tracingEnabled = options.enableTracing !== false;
  const traceProcessor = tracingEnabled
    ? configureLocalTracing({
        traceFilePath:
          options.traceFilePath === undefined
            ? config.traceFilePath
            : options.traceFilePath,
      })
    : undefined;

  const injectedModel = options.model;
  const provider = injectedModel
    ? undefined
    : await createOpenAIProviderWithHeaders(config);
  const modelProvider: ModelProvider = injectedModel
    ? { getModel: () => injectedModel }
    : (provider as OpenAIProvider);

  const runner = new Runner({
    modelProvider,
    workflowName: 'triageloop-sdk-supervisor',
    tracingDisabled: !tracingEnabled,
    traceIncludeSensitiveData: false,
  });

  const agents = createTriageLoopAgents({
    apiClient,
    mcpServer,
    model: injectedModel ?? config.model,
  } satisfies CreateTriageLoopAgentsOptions);

  return {
    config,
    agents,
    runner,
    ...(mcpServer ? { mcpServer } : {}),
    ...(traceProcessor ? { traceProcessor } : {}),
    close: async () => {
      if (mcpServer) {
        await mcpServer.close();
      }
      if (provider) {
        await provider.close();
      }
      if (traceProcessor) {
        await traceProcessor.forceFlush();
      }
    },
  };
}

type SupervisorAgent = Agent<unknown, AgentOutputType>;
type SupervisorState = RunState<unknown, SupervisorAgent>;
type SupervisorResult =
  | RunResult<unknown, SupervisorAgent>
  | StreamedRunResult<unknown, SupervisorAgent>;

export interface ToolApprovalRecord {
  callId?: string;
  toolName: string;
  arguments?: string;
  approved: boolean;
}

export interface SupervisorTurnOptions {
  agent?: Agent<unknown, AgentOutputType>;
  input: string | AgentInputItem[];
  session?: Session;
  stream?: boolean;
  maxTurns?: number;
  autoApproveTools?: boolean;
  confirmTool?: (
    item: RunToolApprovalItem,
  ) => boolean | Promise<boolean>;
  onTextDelta?: (delta: string) => void;
  onEvent?: (event: RunStreamEvent) => void;
}

export interface SupervisorTurnResult {
  result: SupervisorResult;
  finalOutput: unknown;
  approvals: ToolApprovalRecord[];
}

function extractTextDelta(event: RunStreamEvent): string | undefined {
  if (event.type !== 'raw_model_stream_event') {
    return undefined;
  }
  const data = event.data as unknown;
  if (typeof data !== 'object' || data === null) {
    return undefined;
  }
  const record = data as { type?: unknown; delta?: unknown };
  if (
    typeof record.delta === 'string' &&
    (record.type === 'output_text_delta' ||
      record.type === 'response.output_text.delta')
  ) {
    return record.delta;
  }
  return undefined;
}

async function consumeStream(
  streamed: StreamedRunResult<unknown, SupervisorAgent>,
  options: SupervisorTurnOptions,
): Promise<void> {
  for await (const event of streamed) {
    options.onEvent?.(event);
    const delta = extractTextDelta(event);
    if (delta) {
      options.onTextDelta?.(delta);
    }
  }
  await streamed.completed;
}

export async function runSupervisorTurn(
  runtime: TriageLoopRuntime,
  options: SupervisorTurnOptions,
): Promise<SupervisorTurnResult> {
  const agent = (options.agent ??
    runtime.agents.concierge) as unknown as SupervisorAgent;
  const approvals: ToolApprovalRecord[] = [];
  let pendingState: SupervisorState | undefined;

  for (let round = 0; round < 5; round += 1) {
    const runInput = pendingState ?? options.input;
    const sharedOptions = {
      ...(options.session ? { session: options.session } : {}),
      ...(options.maxTurns !== undefined
        ? { maxTurns: options.maxTurns }
        : {}),
    };
    let result: SupervisorResult;
    if (options.stream) {
      const streamed = await runtime.runner.run(agent, runInput, {
        ...sharedOptions,
        stream: true,
      });
      await consumeStream(streamed, options);
      result = streamed as unknown as SupervisorResult;
    } else {
      result = (await runtime.runner.run(
        agent,
        runInput,
        sharedOptions,
      )) as unknown as SupervisorResult;
    }

    if (result.interruptions.length === 0) {
      return {
        result,
        finalOutput: result.finalOutput,
        approvals,
      };
    }

    for (const item of result.interruptions) {
      const approved = options.confirmTool
        ? await options.confirmTool(item)
        : options.autoApproveTools === true;
      if (approved) {
        result.state.approve(item);
      } else {
        result.state.reject(item, {
          message: '用户拒绝了该工具调用。',
        });
      }
      approvals.push({
        ...(item.rawItem.id ? { callId: item.rawItem.id } : {}),
        toolName: item.name ?? 'unknown',
        ...(item.arguments ? { arguments: item.arguments } : {}),
        approved,
      });
    }
    pendingState = result.state as unknown as SupervisorState;
  }

  throw new Error('工具审批中断次数超过上限（5 次）');
}

export { READ_ONLY_MCP_TOOL_NAMES };
