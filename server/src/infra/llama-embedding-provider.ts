import { existsSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import type { EmbeddingProvider } from '../rag';

const DEFAULT_DIMENSIONS = 512;

interface LlamaEmbeddingVectorLike {
  vector: ArrayLike<number>;
}

interface LlamaEmbeddingContextLike {
  getEmbeddingFor(text: string): Promise<LlamaEmbeddingVectorLike>;
  dispose(): Promise<void>;
}

interface LlamaModelLike {
  createEmbeddingContext(): Promise<LlamaEmbeddingContextLike>;
  dispose(): Promise<void>;
}

interface LlamaInstanceLike {
  loadModel(options: { modelPath: string }): Promise<LlamaModelLike>;
  dispose(): Promise<void>;
}

interface NodeLlamaCppModule {
  getLlama: () => Promise<LlamaInstanceLike>;
}

interface LoadedLlamaResources {
  llama: LlamaInstanceLike;
  model: LlamaModelLike;
  context: LlamaEmbeddingContextLike;
}

export class LlamaEmbeddingConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LlamaEmbeddingConfigError';
  }
}

export interface LlamaGgufEmbeddingProviderOptions {
  modelPath?: string;
  dimensions?: number;
  id?: string;
}

export function resolveEmbeddingModelPath(explicitPath?: string): string {
  const raw =
    explicitPath?.trim() || process.env.EMBEDDING_MODEL_PATH?.trim();
  if (!raw) {
    throw new LlamaEmbeddingConfigError(
      'GGUF embedding model path is required: pass modelPath or set EMBEDDING_MODEL_PATH',
    );
  }
  const resolvedPath = resolve(raw);
  if (!existsSync(resolvedPath)) {
    throw new LlamaEmbeddingConfigError(
      `GGUF embedding model file not found: ${resolvedPath}`,
    );
  }
  return resolvedPath;
}

export class LlamaGgufEmbeddingProvider implements EmbeddingProvider {
  readonly id: string;
  readonly dimensions: number;
  readonly modelPath: string;
  private resources?: Promise<LoadedLlamaResources>;

  constructor(options: LlamaGgufEmbeddingProviderOptions = {}) {
    this.modelPath = resolveEmbeddingModelPath(options.modelPath);
    this.dimensions = options.dimensions ?? DEFAULT_DIMENSIONS;
    if (!Number.isInteger(this.dimensions) || this.dimensions < 1) {
      throw new Error('Embedding dimensions must be a positive integer');
    }
    this.id = options.id ?? basename(this.modelPath);
  }

  async embed(texts: string[]): Promise<number[][]> {
    if (texts.length === 0) {
      return [];
    }
    const resources = await this.getResources();
    const vectors: number[][] = [];
    for (const text of texts) {
      const result = await resources.context.getEmbeddingFor(text);
      const vector = Array.from(result.vector, (value) => Number(value));
      if (vector.length !== this.dimensions) {
        throw new Error(
          `Embedding dimension mismatch for model "${this.id}": expected ${this.dimensions}, got ${vector.length}`,
        );
      }
      if (vector.some((value) => !Number.isFinite(value))) {
        throw new Error(
          `Embedding model "${this.id}" returned non-finite values`,
        );
      }
      vectors.push(vector);
    }
    return vectors;
  }

  async dispose(): Promise<void> {
    const pending = this.resources;
    this.resources = undefined;
    if (!pending) {
      return;
    }
    const resources = await pending.catch(() => undefined);
    if (!resources) {
      return;
    }
    await resources.context.dispose().catch(() => undefined);
    await resources.model.dispose().catch(() => undefined);
    await resources.llama.dispose().catch(() => undefined);
  }

  private async getResources(): Promise<LoadedLlamaResources> {
    if (!this.resources) {
      this.resources = this.loadResources().catch((error: unknown) => {
        this.resources = undefined;
        throw error;
      });
    }
    return this.resources;
  }

  private async loadResources(): Promise<LoadedLlamaResources> {
    let llamaModule: NodeLlamaCppModule;
    try {
      llamaModule = (await import(
        'node-llama-cpp'
      )) as unknown as NodeLlamaCppModule;
    } catch (error) {
      throw new Error(
        `Failed to load node-llama-cpp: ${errorMessage(error)}`,
      );
    }

    let llama: LlamaInstanceLike;
    try {
      llama = await llamaModule.getLlama();
    } catch (error) {
      throw new Error(
        `Failed to initialize llama runtime: ${errorMessage(error)}`,
      );
    }

    let model: LlamaModelLike;
    try {
      model = await llama.loadModel({ modelPath: this.modelPath });
    } catch (error) {
      await llama.dispose().catch(() => undefined);
      throw new Error(
        `Failed to load GGUF embedding model "${this.id}": ${errorMessage(error)}`,
      );
    }

    try {
      const context = await model.createEmbeddingContext();
      return { llama, model, context };
    } catch (error) {
      await model.dispose().catch(() => undefined);
      await llama.dispose().catch(() => undefined);
      throw new Error(
        `Failed to create GGUF embedding context for "${this.id}": ${errorMessage(error)}`,
      );
    }
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
