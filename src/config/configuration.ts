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
  clerk: {
    secretKey?: string;
    publishableKey?: string;
    webhookSigningSecret?: string;
    adminEmails: string[];
  };
  database: {
    url?: string;
    testUrl?: string;
    directUrl?: string;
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

function parseAdminEmails(value: string | undefined): string[] {
  if (!value) return [];
  return value
    .split(',')
    .map((email) => email.trim().toLowerCase())
    .filter((email) => email.length > 0);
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
    clerk: {
      secretKey: environment.CLERK_SECRET_KEY,
      publishableKey: environment.CLERK_PUBLISHABLE_KEY,
      webhookSigningSecret: environment.CLERK_WEBHOOK_SIGNING_SECRET,
      adminEmails: parseAdminEmails(environment.ADMIN_EMAILS),
    },
    database: {
      url:
        environment.NODE_ENV === 'test'
          ? (environment.DATABASE_URL_TEST ?? environment.DATABASE_URL)
          : environment.DATABASE_URL,
      testUrl: environment.DATABASE_URL_TEST,
      directUrl: environment.DIRECT_URL,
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
      CLERK_SECRET_KEY: configService.get('CLERK_SECRET_KEY', { infer: true }),
      CLERK_PUBLISHABLE_KEY: configService.get('CLERK_PUBLISHABLE_KEY', {
        infer: true,
      }),
      CLERK_WEBHOOK_SIGNING_SECRET: configService.get(
        'CLERK_WEBHOOK_SIGNING_SECRET',
        { infer: true },
      ),
      ADMIN_EMAILS: configService.get('ADMIN_EMAILS', { infer: true }),
      DATABASE_URL: configService.get('DATABASE_URL', { infer: true }),
      DATABASE_URL_TEST: configService.get('DATABASE_URL_TEST', {
        infer: true,
      }),
      DIRECT_URL: configService.get('DIRECT_URL', { infer: true }),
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

  get database(): AppConfiguration['database'] {
    return this.values.database;
  }

  get throttle(): AppConfiguration['throttle'] {
    return this.values.throttle;
  }

  get logging(): AppConfiguration['logging'] {
    return this.values.logging;
  }
}
