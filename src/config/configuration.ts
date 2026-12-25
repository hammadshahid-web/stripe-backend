import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Environment } from './env.schema.js';

export interface AppConfiguration {
  app: {
    nodeEnv: Environment['NODE_ENV'];
    e2eMode: Environment['E2E_MODE'];
    port: number;
    trustProxy: Environment['TRUST_PROXY'];
    requestTimeoutMs: number;
  };
  cors: {
    frontendUrl: string;
  };
  stripe: {
    secretKey?: string;
    webhookSecret?: string;
    connectWebhookSecret?: string;
    webhookToleranceSeconds: number;
  };
  marketplace: {
    platformFeePercent: number;
    platformFeeMinCents: number;
    downloadMaxCount: number;
    downloadLinkTtlHours: number;
    downloadSignedUrlTtlSeconds: number;
    resendApiKey?: string;
    emailFrom?: string;
    enableLegacyPlanCheckout: boolean;
  };
  jobs: {
    enabled: boolean;
    reconciliationLookbackDays: number;
    uploadOrphanTtlHours: number;
    runInApiProcess: boolean;
    orphanUploadsDryRun: boolean;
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
  storage: {
    endpoint?: string;
    region?: string;
    bucket?: string;
    accessKeyId?: string;
    secretAccessKey?: string;
    publicAssetsBaseUrl?: string;
    maxProductFileMb: number;
    maxCoverImageMb: number;
  };
  clamav: {
    enabled: boolean;
    host: string;
    port: number;
    failClosed: boolean;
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
    app: {
      nodeEnv: environment.NODE_ENV,
      e2eMode: environment.E2E_MODE,
      port: environment.PORT,
      trustProxy: environment.TRUST_PROXY,
      requestTimeoutMs: environment.REQUEST_TIMEOUT_MS,
    },
    cors: { frontendUrl: environment.FRONTEND_URL },
    stripe: {
      secretKey: environment.STRIPE_SECRET_KEY,
      webhookSecret: environment.STRIPE_WEBHOOK_SECRET,
      connectWebhookSecret: environment.STRIPE_CONNECT_WEBHOOK_SECRET,
      webhookToleranceSeconds: environment.STRIPE_WEBHOOK_TOLERANCE_SECONDS,
    },
    marketplace: {
      platformFeePercent: environment.PLATFORM_FEE_PERCENT,
      platformFeeMinCents: environment.PLATFORM_FEE_MIN_CENTS,
      downloadMaxCount: environment.DOWNLOAD_MAX_COUNT,
      downloadLinkTtlHours: environment.DOWNLOAD_LINK_TTL_HOURS,
      downloadSignedUrlTtlSeconds: environment.DOWNLOAD_SIGNED_URL_TTL_SECONDS,
      resendApiKey: environment.RESEND_API_KEY,
      emailFrom: environment.EMAIL_FROM,
      enableLegacyPlanCheckout:
        environment.ENABLE_LEGACY_PLAN_CHECKOUT ?? false,
    },
    jobs: {
      enabled: environment.JOBS_ENABLED,
      reconciliationLookbackDays: environment.RECONCILIATION_LOOKBACK_DAYS,
      uploadOrphanTtlHours: environment.UPLOAD_ORPHAN_TTL_HOURS,
      runInApiProcess: environment.RUN_JOBS_IN_API_PROCESS,
      orphanUploadsDryRun: environment.CLEANUP_ORPHAN_UPLOADS_DRY_RUN,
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
    storage: {
      endpoint: environment.S3_ENDPOINT,
      region: environment.S3_REGION,
      bucket: environment.S3_BUCKET,
      accessKeyId: environment.S3_ACCESS_KEY_ID,
      secretAccessKey: environment.S3_SECRET_ACCESS_KEY,
      publicAssetsBaseUrl: environment.S3_PUBLIC_ASSETS_BASE_URL,
      maxProductFileMb: environment.MAX_PRODUCT_FILE_MB,
      maxCoverImageMb: environment.MAX_COVER_IMAGE_MB,
    },
    clamav: {
      enabled: environment.CLAMAV_ENABLED,
      host: environment.CLAMAV_HOST,
      port: environment.CLAMAV_PORT,
      failClosed: environment.CLAMAV_FAIL_CLOSED,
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
      E2E_MODE: configService.getOrThrow('E2E_MODE', { infer: true }),
      PORT: configService.getOrThrow('PORT', { infer: true }),
      TRUST_PROXY: configService.getOrThrow('TRUST_PROXY', { infer: true }),
      REQUEST_TIMEOUT_MS: configService.getOrThrow('REQUEST_TIMEOUT_MS', {
        infer: true,
      }),
      FRONTEND_URL: configService.getOrThrow('FRONTEND_URL', { infer: true }),
      STRIPE_SECRET_KEY: configService.get('STRIPE_SECRET_KEY', {
        infer: true,
      }),
      STRIPE_WEBHOOK_SECRET: configService.get('STRIPE_WEBHOOK_SECRET', {
        infer: true,
      }),
      STRIPE_CONNECT_WEBHOOK_SECRET: configService.get(
        'STRIPE_CONNECT_WEBHOOK_SECRET',
        { infer: true },
      ),
      STRIPE_WEBHOOK_TOLERANCE_SECONDS: configService.getOrThrow(
        'STRIPE_WEBHOOK_TOLERANCE_SECONDS',
        { infer: true },
      ),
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
      S3_ENDPOINT: configService.get('S3_ENDPOINT', { infer: true }),
      S3_REGION: configService.get('S3_REGION', { infer: true }),
      S3_BUCKET: configService.get('S3_BUCKET', { infer: true }),
      S3_ACCESS_KEY_ID: configService.get('S3_ACCESS_KEY_ID', { infer: true }),
      S3_SECRET_ACCESS_KEY: configService.get('S3_SECRET_ACCESS_KEY', {
        infer: true,
      }),
      S3_PUBLIC_ASSETS_BASE_URL: configService.get(
        'S3_PUBLIC_ASSETS_BASE_URL',
        { infer: true },
      ),
      MAX_PRODUCT_FILE_MB: configService.getOrThrow('MAX_PRODUCT_FILE_MB', {
        infer: true,
      }),
      MAX_COVER_IMAGE_MB: configService.getOrThrow('MAX_COVER_IMAGE_MB', {
        infer: true,
      }),
      PLATFORM_FEE_PERCENT: configService.getOrThrow('PLATFORM_FEE_PERCENT', {
        infer: true,
      }),
      PLATFORM_FEE_MIN_CENTS: configService.getOrThrow(
        'PLATFORM_FEE_MIN_CENTS',
        { infer: true },
      ),
      DOWNLOAD_MAX_COUNT: configService.getOrThrow('DOWNLOAD_MAX_COUNT', {
        infer: true,
      }),
      DOWNLOAD_LINK_TTL_HOURS: configService.getOrThrow(
        'DOWNLOAD_LINK_TTL_HOURS',
        { infer: true },
      ),
      DOWNLOAD_SIGNED_URL_TTL_SECONDS: configService.getOrThrow(
        'DOWNLOAD_SIGNED_URL_TTL_SECONDS',
        { infer: true },
      ),
      RESEND_API_KEY: configService.get('RESEND_API_KEY', { infer: true }),
      EMAIL_FROM: configService.get('EMAIL_FROM', { infer: true }),
      ENABLE_LEGACY_PLAN_CHECKOUT: configService.get(
        'ENABLE_LEGACY_PLAN_CHECKOUT',
        { infer: true },
      ),
      JOBS_ENABLED: configService.getOrThrow('JOBS_ENABLED', { infer: true }),
      RECONCILIATION_LOOKBACK_DAYS: configService.getOrThrow(
        'RECONCILIATION_LOOKBACK_DAYS',
        { infer: true },
      ),
      UPLOAD_ORPHAN_TTL_HOURS: configService.getOrThrow(
        'UPLOAD_ORPHAN_TTL_HOURS',
        { infer: true },
      ),
      RUN_JOBS_IN_API_PROCESS: configService.getOrThrow(
        'RUN_JOBS_IN_API_PROCESS',
        { infer: true },
      ),
      CLEANUP_ORPHAN_UPLOADS_DRY_RUN: configService.getOrThrow(
        'CLEANUP_ORPHAN_UPLOADS_DRY_RUN',
        { infer: true },
      ),
      CLAMAV_ENABLED: configService.getOrThrow('CLAMAV_ENABLED', {
        infer: true,
      }),
      CLAMAV_HOST: configService.getOrThrow('CLAMAV_HOST', { infer: true }),
      CLAMAV_PORT: configService.getOrThrow('CLAMAV_PORT', { infer: true }),
      CLAMAV_FAIL_CLOSED: configService.getOrThrow('CLAMAV_FAIL_CLOSED', {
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
  get marketplace(): AppConfiguration['marketplace'] {
    return this.values.marketplace;
  }
  get jobs(): AppConfiguration['jobs'] {
    return this.values.jobs;
  }

  get clerk(): AppConfiguration['clerk'] {
    return this.values.clerk;
  }

  get database(): AppConfiguration['database'] {
    return this.values.database;
  }
  get storage(): AppConfiguration['storage'] {
    return this.values.storage;
  }
  get clamav(): AppConfiguration['clamav'] {
    return this.values.clamav;
  }

  get throttle(): AppConfiguration['throttle'] {
    return this.values.throttle;
  }

  get logging(): AppConfiguration['logging'] {
    return this.values.logging;
  }
}
