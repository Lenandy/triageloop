import {
  getDefaultRuntimeDir,
  getDefaultSeedDir,
  resetRuntimeData,
} from '../infra';

async function main(): Promise<void> {
  const all = process.argv.includes('--all');
  const result = await resetRuntimeData({
    runtimeDir: getDefaultRuntimeDir(),
    seedDir: getDefaultSeedDir(),
    all,
  });
  console.log(JSON.stringify(result, null, 2));
}

void main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
