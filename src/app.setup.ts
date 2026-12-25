import { ValidationPipe, type INestApplication } from '@nestjs/common';
import express, { type ErrorRequestHandler, type Request } from 'express';
import helmet from 'helmet';
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter.js';
import { AppConfigService } from './config/configuration.js';

export function configureApp(
  app: INestApplication,
  configuration: AppConfigService,
): void {
  const adapter = app.getHttpAdapter().getInstance();
  adapter.disable('x-powered-by');
  adapter.set('trust proxy', configuration.app.trustProxy);
  const captureRawBody = (
    request: Request & { rawBody?: Buffer },
    _response: unknown,
    body: Buffer,
  ) => {
    request.rawBody = Buffer.from(body);
  };
  // Webhook signature verification needs the original bytes. Keep these limits
  // larger than normal JSON, but bounded to prevent untrusted oversized bodies.
  app.use(
    ['/stripe/webhook', '/stripe/webhook/connect', '/webhooks/clerk'],
    express.json({ limit: '1mb', verify: captureRawBody }),
  );
  app.use(express.json({ limit: '256kb', verify: captureRawBody }));
  app.use(express.urlencoded({ extended: true, limit: '256kb' }));
  const bodyParserErrorHandler: ErrorRequestHandler = (
    error,
    _request,
    response,
    next,
  ) => {
    if (!error) return next();
    const status =
      typeof error === 'object' &&
      error !== null &&
      'status' in error &&
      typeof error.status === 'number'
        ? error.status
        : 400;
    response.status(status).json({
      statusCode: status,
      message:
        status === 413 ? 'Request body is too large.' : 'Invalid request body.',
      error: status === 413 ? 'Payload Too Large' : 'Bad Request',
    });
  };
  app.use(bodyParserErrorHandler);
  app.getHttpServer().requestTimeout = configuration.app.requestTimeoutMs;
  app.use(helmet());
  app.enableCors({
    origin: (
      origin: string | undefined,
      callback: (error: Error | null, allowed?: boolean | string) => void,
    ) =>
      callback(
        null,
        origin === configuration.cors.frontendUrl ? origin : false,
      ),
    methods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: [
      'Content-Type',
      'Authorization',
      'Stripe-Signature',
      'Idempotency-Key',
      'X-Request-Id',
    ],
    exposedHeaders: ['X-Request-Id'],
  });
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );
  app.useGlobalFilters(app.get(AllExceptionsFilter));
}
