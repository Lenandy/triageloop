import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  LlamaEmbeddingConfigError,
  LlamaGgufEmbeddingProvider,
  resolveEmbeddingModelPath,
} from './llama-embedding-provider';

describe('LlamaGgufEmbeddingProvider configuration', () => {
  it('requires an explicit path or EMBEDDING_MODEL_PATH', () => {
    const previous = process.env.EMBEDDING_MODEL_PATH;
    delete process.env.EMBEDDING_MODEL_PATH;
    try {
      expect(() => resolveEmbeddingModelPath()).toThrow(
        LlamaEmbeddingConfigError,
      );
      expect(() => resolveEmbeddingModelPath()).toThrow(
        'EMBEDDING_MODEL_PATH',
      );
      expect(() => new LlamaGgufEmbeddingProvider()).toThrow(
        LlamaEmbeddingConfigError,
      );
    } finally {
      if (previous === undefined) {
        delete process.env.EMBEDDING_MODEL_PATH;
      } else {
        process.env.EMBEDDING_MODEL_PATH = previous;
      }
    }
  });

  it('rejects a missing GGUF file and validates dimensions', async () => {
    const tempRoot = await mkdtemp(join(tmpdir(), 'triageloop-llama-'));
    try {
      const missingPath = join(tempRoot, 'missing.gguf');
      expect(
        () => new LlamaGgufEmbeddingProvider({ modelPath: missingPath }),
      ).toThrow('GGUF embedding model file not found');

      const existingPath = join(tempRoot, 'dummy.gguf');
      await writeFile(existingPath, 'not-a-real-model', 'utf8');
      expect(
        () =>
          new LlamaGgufEmbeddingProvider({
            modelPath: existingPath,
            dimensions: 0,
          }),
      ).toThrow('positive integer');

      const provider = new LlamaGgufEmbeddingProvider({
        modelPath: existingPath,
      });
      expect(provider.id).toBe('dummy.gguf');
      expect(provider.dimensions).toBe(512);
      await expect(provider.embed([])).resolves.toEqual([]);
      await expect(provider.dispose()).resolves.toBeUndefined();
    } finally {
      await rm(tempRoot, { recursive: true, force: true });
    }
  });

  it('resolves EMBEDDING_MODEL_PATH when no explicit path is passed', async () => {
    const tempRoot = await mkdtemp(join(tmpdir(), 'triageloop-llama-env-'));
    const previous = process.env.EMBEDDING_MODEL_PATH;
    try {
      const modelPath = join(tempRoot, 'env-model.gguf');
      await writeFile(modelPath, 'placeholder', 'utf8');
      process.env.EMBEDDING_MODEL_PATH = modelPath;
      expect(resolveEmbeddingModelPath()).toBe(resolve(modelPath));
      const provider = new LlamaGgufEmbeddingProvider();
      expect(provider.modelPath).toBe(resolve(modelPath));
      expect(provider.id).toBe('env-model.gguf');
    } finally {
      if (previous === undefined) {
        delete process.env.EMBEDDING_MODEL_PATH;
      } else {
        process.env.EMBEDDING_MODEL_PATH = previous;
      }
      await rm(tempRoot, { recursive: true, force: true });
    }
  });
});
