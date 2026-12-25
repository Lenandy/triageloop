import {
  BadRequestException,
  type ArgumentsHost,
} from '@nestjs/common';
import {
  RuntimeConflictError,
  RuntimeNotFoundError,
} from '../runtime';
import { ApiExceptionFilter } from './api-exception.filter';

interface MockResponse {
  headersSent: boolean;
  status: jest.Mock;
  json: jest.Mock;
  end: jest.Mock;
}

function createResponse(): MockResponse {
  const response: MockResponse = {
    headersSent: false,
    status: jest.fn(),
    json: jest.fn(),
    end: jest.fn(),
  };
  response.status.mockReturnValue(response);
  return response;
}

function hostFor(response: MockResponse): ArgumentsHost {
  return {
    switchToHttp: () => ({
      getResponse: () => response,
    }),
  } as unknown as ArgumentsHost;
}

describe('ApiExceptionFilter', () => {
  const filter = new ApiExceptionFilter();

  it('maps domain errors to their existing HTTP status codes', () => {
    const notFound = createResponse();
    filter.catch(
      new RuntimeNotFoundError('Ticket not found'),
      hostFor(notFound),
    );
    expect(notFound.status).toHaveBeenCalledWith(404);
    expect(notFound.json).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'Ticket not found' }),
    );

    const conflict = createResponse();
    filter.catch(new RuntimeConflictError('already running'), hostFor(conflict));
    expect(conflict.status).toHaveBeenCalledWith(409);
    expect(conflict.json).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'already running' }),
    );
  });

  it('preserves Nest HTTP exceptions and hides unknown error details', () => {
    const badRequest = createResponse();
    filter.catch(new BadRequestException('bad body'), hostFor(badRequest));
    expect(badRequest.status).toHaveBeenCalledWith(400);
    expect(badRequest.json).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'bad body' }),
    );

    const unknown = createResponse();
    filter.catch(new Error('secret internal detail'), hostFor(unknown));
    expect(unknown.status).toHaveBeenCalledWith(500);
    expect(unknown.json).toHaveBeenCalledWith({
      statusCode: 500,
      message: 'Internal server error',
    });
  });

  it('does not write a JSON body after headers were sent', () => {
    const response = createResponse();
    response.headersSent = true;
    filter.catch(new RuntimeNotFoundError('late'), hostFor(response));
    expect(response.status).not.toHaveBeenCalled();
    expect(response.json).not.toHaveBeenCalled();
    expect(response.end).toHaveBeenCalled();
  });
});
