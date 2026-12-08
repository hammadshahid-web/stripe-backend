import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Environment } from './env.schema.js';

export interface AppConfiguration {
  app: {
    nodeEnv: Environment['NODE_ENV'];
    port: number;
  };
  cors: {
    frontendUrl: string;
  };
  stripe: {
    secretKey?: string;
    webhookSecret?: string;
  };
  throttle: {
    ttl: number;
    limit: number;
  };
  logging: {
    level: Environment['LOG_LEVEL'];
    pretty: boolean;
  };
}

export function createConfiguration(
  environment: Environment,
): AppConfiguration {
  return {
    app: { nodeEnv: environment.NODE_ENV, port: environment.PORT },
    cors: { frontendUrl: environment.FRONTEND_URL },
    stripe: {
      secretKey: environment.STRIPE_SECRET_KEY,
      webhookSecret: environment.STRIPE_WEBHOOK_SECRET,
    },
    throttle: { ttl: 60_000, limit: 60 },
    logging: {
      level: environment.LOG_LEVEL,
      pretty: environment.NODE_ENV !== 'production',
    },
  };
}

@Injectable()
export class AppConfigService {
  readonly values: AppConfiguration;

  constructor(configService: ConfigService<Environment, true>) {
    this.values = createConfiguration({
      NODE_ENV: configService.getOrThrow('NODE_ENV', { infer: true }),
      PORT: configService.getOrThrow('PORT', { infer: true }),
      FRONTEND_URL: configService.getOrThrow('FRONTEND_URL', { infer: true }),
      STRIPE_SECRET_KEY: configService.get('STRIPE_SECRET_KEY', {
        infer: true,
      }),
      STRIPE_WEBHOOK_SECRET: configService.get('STRIPE_WEBHOOK_SECRET', {
        infer: true,
      }),
      LOG_LEVEL: configService.getOrThrow('LOG_LEVEL', { infer: true }),
      OBSERVE_APP_KEY: configService.get('OBSERVE_APP_KEY', { infer: true }),
      OBSERVE_APP_SECRET: configService.get('OBSERVE_APP_SECRET', {
        infer: true,
      }),
    });
  }

  get app(): AppConfiguration['app'] {
    return this.values.app;
  }

  get cors(): AppConfiguration['cors'] {
    return this.values.cors;
  }

  get stripe(): AppConfiguration['stripe'] {
    return this.values.stripe;
  }

  get throttle(): AppConfiguration['throttle'] {
    return this.values.throttle;
  }

  get logging(): AppConfiguration['logging'] {
    return this.values.logging;
  }
}
