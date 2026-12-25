import {
  findProjectRoot,
  getDefaultDocsDir,
  getDefaultRuntimeDir,
  getDefaultSeedDir,
  resolveRuntimeStoreKind,
  type RuntimeStoreKind,
} from '../infra';

export const RUNTIME_SETTINGS = 'TRIAGELOOP_RUNTIME_SETTINGS';

export interface RuntimeSettings {
  env: NodeJS.ProcessEnv;
  projectRoot: string;
  runtimeDir: string;
  seedDir: string;
  docsDir: string;
  storageKind: RuntimeStoreKind;
}

export function createRuntimeSettings(
  env: NodeJS.ProcessEnv = process.env,
): RuntimeSettings {
  return {
    env,
    projectRoot: findProjectRoot(),
    runtimeDir: getDefaultRuntimeDir(),
    seedDir: getDefaultSeedDir(),
    docsDir: getDefaultDocsDir(),
    storageKind: resolveRuntimeStoreKind(env),
  };
}
