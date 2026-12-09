import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { Logger } from 'nestjs-pino';
import { AppModule, ObserveInstrument } from './app.module.js';
import { AppConfigService } from './config/configuration.js';
import { configureApp } from './app.setup.js';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule, {
    instrument: ObserveInstrument,
    bufferLogs: true,
    rawBody: true, // Preserve the untouched webhook body for later Stripe signature verification.
  });

  app.useLogger(app.get(Logger));
  const configuration = app.get(AppConfigService);
  configureApp(app, configuration);
  app.enableShutdownHooks();

  if (configuration.app.nodeEnv !== 'production') {
    const swaggerConfig = new DocumentBuilder()
      .setTitle('LaunchKit API')
      .setDescription('Backend service for the LaunchKit digital product')
      .setVersion('1.0')
      .addBearerAuth()
      .build();
    const document = SwaggerModule.createDocument(app, swaggerConfig);
    SwaggerModule.setup('docs', app, document);
  }

  await app.listen(configuration.app.port);
}

await bootstrap();
