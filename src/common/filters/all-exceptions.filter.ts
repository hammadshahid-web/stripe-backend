import {
  Catch,
  HttpException,
  ServiceUnavailableException,
  type ArgumentsHost,
  type ExceptionFilter,
} from '@nestjs/common';
import type { Request, Response } from 'express';

interface ErrorResponseBody {
  statusCode: number;
  message: string | string[];
  error: string;
  path: string;
  timestamp: string;
  code?: string;
}

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const request = http.getRequest<Request>();
    const response = http.getResponse<Response>();
    const path = request.path || request.url.split('?')[0] || '/';

    let statusCode = 500;
    let message: string | string[] = 'Internal server error';
    let error = 'Internal Server Error';
    let code: string | undefined;

    if (exception instanceof HttpException) {
      statusCode = exception.getStatus();
      const exceptionResponse = exception.getResponse();
      if (typeof exceptionResponse === 'string') {
        message = exceptionResponse;
        error = exception.name;
      } else if (
        typeof exceptionResponse === 'object' &&
        exceptionResponse !== null
      ) {
        const body = exceptionResponse as Record<string, unknown>;
        if (typeof body.message === 'string' || Array.isArray(body.message)) {
          message = body.message as string | string[];
        }
        if (typeof body.error === 'string') error = body.error;
        if (typeof body.code === 'string') code = body.code;
      }
    }

    if (statusCode >= 500) {
      if (
        exception instanceof ServiceUnavailableException &&
        exception.message === 'Stripe is not configured.'
      ) {
        message = exception.message;
        error = 'Service Unavailable';
      } else {
        message = 'Internal server error';
        error = 'Internal Server Error';
      }
    }

    const body: ErrorResponseBody = {
      statusCode,
      message,
      error,
      path,
      timestamp: new Date().toISOString(),
      ...(code ? { code } : {}),
    };

    response.status(statusCode).json(body);
  }
}
