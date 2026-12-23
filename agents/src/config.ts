import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export interface AgentsConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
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

  return {
    baseUrl,
    apiKey,
    model,
    apiBaseUrl,
    ...(apiToken ? { apiToken } : {}),
    projectRoot,
    serverDir: join(projectRoot, 'server'),
    traceFilePath,
  };
}
