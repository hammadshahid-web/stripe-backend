import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { createObserveModule } from '@nestjs/observe';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { LoggerModule } from 'nestjs-pino';
import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { AppController } from './app.controller.js';
import { AppService } from './app.service.js';
import { validateEnvironment, type Environment } from './config/env.schema.js';
import { AppConfigModule } from './config/app-config.module.js';
import { HealthModule } from './health/health.module.js';
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter.js';
import { StripeModule } from './modules/stripe/stripe.module.js';
import { PrismaModule } from './database/prisma.module.js';
import { AuthModule } from './modules/auth/auth.module.js';
import { UsersModule } from './modules/users/users.module.js';
import { SellersModule } from './modules/sellers/sellers.module.js';
import { ProductsModule } from './modules/products/products.module.js';
import { StorageModule } from './modules/storage/storage.module.js';
import { DownloadsModule } from './modules/downloads/downloads.module.js';
import { JobsModule } from './modules/jobs/jobs.module.js';
import { ReliabilityModule } from './modules/jobs/reliability.module.js';
import { AuditModule } from './modules/audit/audit.module.js';
import { LOG_REDACTION_PATHS } from './common/logging/redaction.js';

export const { ObserveModule, ObserveInstrument } = createObserveModule();

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      validate: validateEnvironment,
      cache: true,
    }),
    AppConfigModule,
    AuditModule,
    // Distributed tracing, auto-correlated logs, request/job metrics, error
    // telemetry, alarms, and more — out of the box. Sign up at https://observe.nestjs.com,
    // then run `npx @nestjs/observe link` to write your key pair into .env.
    ObserveModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService<Environment, true>) => {
        const appKey = config.get('OBSERVE_APP_KEY', { infer: true });
        const appSecret = config.get('OBSERVE_APP_SECRET', { infer: true });
        return {
          enabled:
            config.get('NODE_ENV', { infer: true }) === 'production' &&
            Boolean(appKey && appSecret),
          ...(appKey && appSecret ? { appKey, appSecret } : {}),
          serviceId: 'backend',
          http: { ignore: ['/health'] },
        };
      },
    }),
    LoggerModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService<Environment, true>) => {
        const nodeEnv = config.get('NODE_ENV', { infer: true });
        return {
          pinoHttp: {
            level: config.get('LOG_LEVEL', { infer: true }),
            genReqId: (request: IncomingMessage, response: ServerResponse) => {
              const incomingId = request.headers['x-request-id'];
              const requestId =
                typeof incomingId === 'string' &&
                /^[A-Za-z0-9._:-]{1,128}$/.test(incomingId)
                  ? incomingId
                  : randomUUID();
              response.setHeader('x-request-id', requestId);
              return requestId;
            },
            serializers: {
              req: (request: IncomingMessage) => ({
                id: (request as IncomingMessage & { id?: string | number }).id,
                method: request.method,
                url: request.url?.split('?')[0],
              }),
              res: (response: ServerResponse) => ({
                statusCode: response.statusCode,
              }),
            },
            customSuccessMessage: (
              request: IncomingMessage,
              response: ServerResponse,
            ) =>
              `${response.statusCode < 400 ? 'SUCCESS' : 'REJECT'} ${request.method} ${request.url?.split('?')[0] ?? '/'} ${response.statusCode}`,
            customErrorMessage: (
              request: IncomingMessage,
              response: ServerResponse,
            ) =>
              `REJECT ${request.method} ${request.url?.split('?')[0] ?? '/'} ${response.statusCode}`,
            customErrorObject: (
              request: IncomingMessage,
              response: ServerResponse,
            ) => ({
              req: {
                id: (request as IncomingMessage & { id?: string | number }).id,
                method: request.method,
                url: request.url?.split('?')[0],
              },
              res: { statusCode: response.statusCode },
            }),
            transport:
              nodeEnv === 'production'
                ? undefined
                : {
                    target: 'pino-pretty',
                    options: { colorize: true, singleLine: true },
                  },
            redact: {
              paths: [...LOG_REDACTION_PATHS],
              censor: '[REDACTED]',
            },
            autoLogging: {
              ignore: (request: { url?: string }) =>
                request.url?.split('?')[0] === '/health',
            },
          },
        };
      },
    }),
    ThrottlerModule.forRoot({ throttlers: [{ ttl: 60_000, limit: 60 }] }),
    PrismaModule,
    JobsModule,
    HealthModule,
    StripeModule,
    UsersModule,
    SellersModule,
    StorageModule,
    ProductsModule,
    DownloadsModule,
    ReliabilityModule,
    AuthModule,
  ],
  controllers: [AppController],
  providers: [
    AppService,
    AllExceptionsFilter,
    { provide: APP_GUARD, useClass: ThrottlerGuard },
  ],
})
export class AppModule {}
