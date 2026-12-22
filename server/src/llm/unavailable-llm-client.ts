import type { LlmClient, LlmRequest, LlmResult } from './llm-client';
import { LlmConfigError } from './llm-errors';

export class UnavailableLlmClient implements LlmClient {
  readonly model = 'unconfigured';
  private readonly error: LlmConfigError;

  constructor(error?: LlmConfigError) {
    this.error =
      error ??
      new LlmConfigError(
        'LLM is not configured: set LLM_BASE_URL and LLM_MODEL (and LLM_API_KEY when required)',
      );
  }

  async generate(_request: LlmRequest): Promise<LlmResult> {
    throw this.error;
  }
}
