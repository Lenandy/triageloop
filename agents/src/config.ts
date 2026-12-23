import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const DEFAULT_LLM_USER_AGENT = 'triageloop/1.0';

export interface AgentsConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
  userAgent: string;
  sessionId: string;
  apiBaseUrl: string;
  apiToken?: string;
  projectRoot: string;
  serverDir: string;
  traceFilePath: string;
}

export function getDefaultProjectRoot(): string {
  return fileURLToPath(new URL('../../', import.meta.url));
}

export function loadEnvFileIfPresent(envPath: string): void {
  if (!existsSync(envPath)) {
    return;
  }
  process.loadEnvFile(envPath);
}

export function loadAgentsConfig(
  env: NodeJS.ProcessEnv = process.env,
  projectRoot: string = getDefaultProjectRoot(),
): AgentsConfig {
  const baseUrl = env.LLM_BASE_URL?.trim();
  if (!baseUrl) {
    throw new Error(
      'LLM_BASE_URL is required. Create a local .env in the project root (see README) or export LLM_BASE_URL.',
    );
  }
  const apiKey = env.LLM_API_KEY?.trim();
  if (!apiKey) {
    throw new Error(
      'LLM_API_KEY is required. Create a local .env in the project root or export LLM_API_KEY.',
    );
  }
  const model = env.LLM_MODEL?.trim();
  if (!model) {
    throw new Error(
      'LLM_MODEL is required. Create a local .env in the project root or export LLM_MODEL.',
    );
  }
  const apiBaseUrl = (
    env.TRIAGELOOP_API_URL?.trim() || 'http://localhost:3000'
  ).replace(/\/+$/, '');
  const traceFilePath =
    env.AGENTS_TRACE_PATH?.trim() ||
    join(projectRoot, '.data', 'agents', 'traces.jsonl');
  const apiToken = env.TRIAGELOOP_API_TOKEN?.trim();
  const userAgent = readHeaderEnv(
    env,
    'LLM_USER_AGENT',
    DEFAULT_LLM_USER_AGENT,
  );
  const sessionId = readHeaderEnv(
    env,
    'LLM_SESSION_ID',
    `ses_triageloop_${randomUUID()}`,
  );

  return {
    baseUrl,
    apiKey,
    model,
    userAgent,
    sessionId,
    apiBaseUrl,
    ...(apiToken ? { apiToken } : {}),
    projectRoot,
    serverDir: join(projectRoot, 'server'),
    traceFilePath,
  };
}

function readHeaderEnv(
  env: NodeJS.ProcessEnv,
  name: string,
  fallback: string,
): string {
  const value = env[name]?.trim();
  if (!value) {
    return fallback;
  }
  if (/[\r\n]/.test(value)) {
    throw new Error(`${name} must not contain line breaks`);
  }
  return value;
}
