import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

export function findProjectRoot(startDir: string = process.cwd()): string {
  let current = resolve(startDir);
  for (let depth = 0; depth < 8; depth += 1) {
    if (
      existsSync(join(current, 'data', 'sandbox', 'seed')) &&
      existsSync(join(current, 'openspec'))
    ) {
      return current;
    }
    const parent = dirname(current);
    if (parent === current) {
      break;
    }
    current = parent;
  }
  throw new Error(`Could not locate TriageLoop project root from ${startDir}`);
}

export function getDefaultSeedDir(startDir: string = process.cwd()): string {
  return join(findProjectRoot(startDir), 'data', 'sandbox', 'seed');
}

export function getDefaultDocsDir(startDir: string = process.cwd()): string {
  return join(findProjectRoot(startDir), 'data', 'sandbox', 'docs');
}

export function getDefaultRuntimeDir(
  startDir: string = process.cwd(),
): string {
  const configured = process.env.TRIAGELOOP_RUNTIME_DIR;
  if (configured && configured.trim().length > 0) {
    return resolve(configured);
  }
  return join(findProjectRoot(startDir), '.data', 'runtime');
}
