import {
  Catch,
  type ArgumentsHost,
  type ExceptionFilter,
} from '@nestjs/common';
import type { Response } from 'express';
import { toHttpException } from './api-errors';

@Catch()
export class ApiExceptionFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost): void {
    const response = host.switchToHttp().getResponse<Response>();
    const httpException = toHttpException(exception);
    const status = httpException.getStatus();
    const body = httpException.getResponse();
    if (response.headersSent) {
      response.end();
      return;
    }
    if (typeof body === 'string') {
      response.status(status).json({ statusCode: status, message: body });
      return;
    }
    response.status(status).json(body);
  }
}
