import { join } from 'node:path';
import {
  getDefaultProjectRoot,
  loadAgentsConfig,
  loadEnvFileIfPresent,
} from './config.js';
import { loadHttpConfig } from './http-config.js';
import { createSupervisorHttpServer } from './http-server.js';
import { createTriageLoopRuntime } from './runtime.js';

const USAGE = `Usage: pnpm --dir agents serve

Starts the local TriageLoop Supervisor HTTP SSE server.

Environment (loaded from project root .env if present):
  LLM_BASE_URL, LLM_API_KEY, LLM_MODEL       OpenAI-compatible config (e.g. OpenCode Go)
  LLM_USER_AGENT, LLM_SESSION_ID             optional client identity/session headers
  TRIAGELOOP_API_URL                          core API URL (default http://localhost:3000)
  TRIAGELOOP_API_TOKEN                        optional Bearer token for core API auth
  AGENTS_HTTP_HOST                            default 127.0.0.1
  AGENTS_HTTP_PORT                            default 3100
  AGENTS_HTTP_TOKEN                           optional Bearer token for this HTTP server
  AGENTS_SESSION_TTL_MS                       default 1800000
  AGENTS_MAX_SESSIONS                         default 100
  AGENTS_APPROVAL_TIMEOUT_MS                  default 60000
  AGENTS_HTTP_BODY_LIMIT_BYTES                default 65536
  AGENTS_HTTP_HEARTBEAT_MS                    default 15000
  AGENTS_TRACE_PATH                           default .data/agents/traces.jsonl (local only)`;

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  if (args.includes('--help') || args.includes('-h')) {
    console.log(USAGE);
    return;
  }
  if (args.length > 0) {
    throw new Error(`Unknown argument: ${args[0]}\n${USAGE}`);
  }

  const projectRoot = getDefaultProjectRoot();
  loadEnvFileIfPresent(join(projectRoot, '.env'));
  const agentsConfig = loadAgentsConfig(process.env, projectRoot);
  const httpConfig = loadHttpConfig(process.env);
  const runtime = await createTriageLoopRuntime({ config: agentsConfig });
  const httpServer = createSupervisorHttpServer({
    runtime,
    config: httpConfig,
  });

  let closing = false;
  const shutdown = async (): Promise<void> => {
    if (closing) {
      return;
    }
    closing = true;
    await httpServer.close();
    await runtime.close();
  };

  process.on('SIGINT', () => {
    void shutdown().finally(() => process.exit(0));
  });
  process.on('SIGTERM', () => {
    void shutdown().finally(() => process.exit(0));
  });

  try {
    const address = await httpServer.listen();
    console.log(
      `TriageLoop Supervisor SSE listening on http://${address.host}:${address.port}`,
    );
    console.log(
      'Endpoints: GET /api/agents/health, POST /api/agents/chat/stream, POST /api/agents/approvals/:id',
    );
  } catch (error) {
    await runtime.close();
    throw error;
  }
}

void main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
