import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';

export class JsonFileError extends Error {
  constructor(
    message: string,
    readonly filePath: string,
    cause?: unknown,
  ) {
    super(message);
    this.name = 'JsonFileError';
    if (cause !== undefined) {
      this.cause = cause;
    }
  }
}

export async function readOptionalJsonFile(
  filePath: string,
): Promise<unknown> {
  let text: string;
  try {
    text = await readFile(filePath, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return undefined;
    }
    throw new JsonFileError(`Failed to read JSON file: ${filePath}`, filePath, error);
  }

  if (text.trim().length === 0) {
    throw new JsonFileError(`JSON file is empty: ${filePath}`, filePath);
  }

  try {
    return JSON.parse(text) as unknown;
  } catch (error) {
    throw new JsonFileError(`Invalid JSON in file: ${filePath}`, filePath, error);
  }
}

export async function readJsonFile(filePath: string): Promise<unknown> {
  const value = await readOptionalJsonFile(filePath);
  if (value === undefined) {
    throw new JsonFileError(`JSON file not found: ${filePath}`, filePath);
  }
  return value;
}

export async function writeJsonFileAtomic(
  filePath: string,
  value: unknown,
): Promise<void> {
  const directory = dirname(filePath);
  await mkdir(directory, { recursive: true });
  const tempPath = join(
    directory,
    `.${basename(filePath)}.${process.pid}.${randomUUID()}.tmp`,
  );
  const payload = `${JSON.stringify(value, null, 2)}\n`;

  try {
    await writeFile(tempPath, payload, 'utf8');
    await rename(tempPath, filePath);
  } catch (error) {
    await rm(tempPath, { force: true }).catch(() => undefined);
    throw new JsonFileError(
      `Failed to write JSON file: ${filePath}`,
      filePath,
      error,
    );
  }
}
