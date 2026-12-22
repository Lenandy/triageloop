export type AgentResumeErrorCode =
  | 'RUN_NOT_PAUSED'
  | 'APPROVAL_NOT_FOUND'
  | 'APPROVAL_PENDING';

export class AgentResumeError extends Error {
  constructor(
    readonly code: AgentResumeErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'AgentResumeError';
  }
}
