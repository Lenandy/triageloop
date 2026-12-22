export class LlmConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LlmConfigError';
  }
}

export class LlmProviderError extends Error {
  constructor(message: string, cause?: unknown) {
    super(message);
    this.name = 'LlmProviderError';
    if (cause !== undefined) {
      this.cause = cause;
    }
  }
}
