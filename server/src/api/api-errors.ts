import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  HttpException,
  HttpStatus,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ApprovalServiceError } from '../approvals';
import { AgentResumeError } from '../agent';
import { LlmConfigError, LlmProviderError } from '../llm';
import {
  RuntimeConflictError,
  RuntimeNotFoundError,
} from '../runtime';

export async function executeRuntimeCall<T>(
  call: () => Promise<T>,
): Promise<T> {
  try {
    return await call();
  } catch (error) {
    throw toHttpException(error);
  }
}

export function toHttpException(error: unknown): HttpException {
  if (error instanceof HttpException) {
    return error;
  }
  if (error instanceof RuntimeNotFoundError) {
    return new NotFoundException(error.message);
  }
  if (error instanceof RuntimeConflictError) {
    return new ConflictException(error.message);
  }
  if (error instanceof ApprovalServiceError) {
    if (error.code === 'NOT_FOUND') {
      return new NotFoundException(error.message);
    }
    if (error.code === 'ALREADY_DECIDED') {
      return new ConflictException(error.message);
    }
    return new BadRequestException(error.message);
  }
  if (error instanceof AgentResumeError) {
    if (error.code === 'APPROVAL_NOT_FOUND') {
      return new NotFoundException(error.message);
    }
    return new ConflictException(error.message);
  }
  if (error instanceof LlmConfigError) {
    return new ServiceUnavailableException(error.message);
  }
  if (error instanceof LlmProviderError) {
    return new BadGatewayException(error.message);
  }
  return new HttpException(
    'Internal server error',
    HttpStatus.INTERNAL_SERVER_ERROR,
  );
}
