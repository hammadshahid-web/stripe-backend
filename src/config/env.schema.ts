import { z } from 'zod';

function isPostgresUrl(value: string): boolean {
  try {
    const protocol = new URL(value).protocol;
    return protocol === 'postgres:' || protocol === 'postgresql:';
  } catch {
    return false;
  }
}

const postgresUrlSchema = z
  .string()
  .trim()
  .min(1)
  .refine(isPostgresUrl, 'must be a valid PostgreSQL connection URL');

export const envSchema = z
  .object({
    NODE_ENV: z
      .enum(['development', 'production', 'test'])
      .default('development'),
    E2E_MODE: z
      .enum(['true', 'false'])
      .default('false')
      .transform((v) => v === 'true'),
    PORT: z.coerce.number().int().min(1).max(65_535).default(3001),
    TRUST_PROXY: z
      .string()
      .trim()
      .default('false')
      .transform((value) => {
        if (value === 'true') return true as const;
        if (value === 'false' || value === '') return false as const;
        if (/^\d+$/.test(value)) return Number(value);
        return value
          .split(',')
          .map((item) => item.trim())
          .filter(Boolean);
      }),
    REQUEST_TIMEOUT_MS: z.coerce
      .number()
      .int()
      .min(10_000)
      .max(600_000)
      .default(120_000),
    STRIPE_WEBHOOK_TOLERANCE_SECONDS: z.coerce
      .number()
      .int()
      .min(30)
      .max(900)
      .default(300),
    FRONTEND_URL: z.string().url().default('http://localhost:3000'),
    STRIPE_SECRET_KEY: z.string().trim().min(1).startsWith('sk_').optional(),
    STRIPE_WEBHOOK_SECRET: z
      .string()
      .trim()
      .min(1)
      .startsWith('whsec_')
      .optional(),
    STRIPE_CONNECT_WEBHOOK_SECRET: z
      .string()
      .trim()
      .min(1)
      .startsWith('whsec_')
      .optional(),
    CLERK_SECRET_KEY: z.string().trim().min(1).optional(),
    CLERK_PUBLISHABLE_KEY: z.string().trim().min(1).optional(),
    CLERK_WEBHOOK_SIGNING_SECRET: z
      .string()
      .trim()
      .min(1)
      .startsWith('whsec_')
      .optional(),
    ADMIN_EMAILS: z.string().trim().optional(),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),
    OBSERVE_APP_KEY: z.string().trim().min(1).optional(),
    OBSERVE_APP_SECRET: z.string().trim().min(1).optional(),
    DATABASE_URL: postgresUrlSchema.optional(),
    DATABASE_URL_TEST: postgresUrlSchema.optional(),
    DIRECT_URL: postgresUrlSchema.optional(),
    S3_ENDPOINT: z.string().url().optional(),
    S3_REGION: z.string().trim().min(1).optional(),
    S3_BUCKET: z.string().trim().min(1).optional(),
    S3_ACCESS_KEY_ID: z.string().trim().min(1).optional(),
    S3_SECRET_ACCESS_KEY: z.string().trim().min(1).optional(),
    S3_PUBLIC_ASSETS_BASE_URL: z.string().url().optional(),
    MAX_PRODUCT_FILE_MB: z.coerce.number().int().positive().default(100),
    MAX_COVER_IMAGE_MB: z.coerce.number().int().positive().default(2),
    PLATFORM_FEE_PERCENT: z.coerce.number().min(0).max(50).default(15),
    PLATFORM_FEE_MIN_CENTS: z.coerce.number().int().nonnegative().default(50),
    DOWNLOAD_MAX_COUNT: z.coerce.number().int().positive().default(5),
    DOWNLOAD_LINK_TTL_HOURS: z.coerce.number().int().positive().default(168),
    DOWNLOAD_SIGNED_URL_TTL_SECONDS: z.coerce
      .number()
      .int()
      .min(1)
      .max(900)
      .default(60),
    RESEND_API_KEY: z.string().trim().min(1).startsWith('re_').optional(),
    EMAIL_FROM: z.string().trim().email().optional(),
    ENABLE_LEGACY_PLAN_CHECKOUT: z
      .enum(['true', 'false'])
      .optional()
      .transform((value) =>
        value === undefined ? undefined : value === 'true',
      ),
    JOBS_ENABLED: z
      .enum(['true', 'false'])
      .default('true')
      .transform((v) => v === 'true'),
    RECONCILIATION_LOOKBACK_DAYS: z.coerce
      .number()
      .int()
      .min(1)
      .max(90)
      .default(7),
    UPLOAD_ORPHAN_TTL_HOURS: z.coerce
      .number()
      .int()
      .min(1)
      .max(8760)
      .default(24),
    RUN_JOBS_IN_API_PROCESS: z
      .enum(['true', 'false'])
      .default('true')
      .transform((v) => v === 'true'),
    CLEANUP_ORPHAN_UPLOADS_DRY_RUN: z
      .enum(['true', 'false'])
      .default('true')
      .transform((v) => v === 'true'),
    CLAMAV_ENABLED: z
      .enum(['true', 'false'])
      .default('false')
      .transform((v) => v === 'true'),
    CLAMAV_HOST: z.string().trim().min(1).default('127.0.0.1'),
    CLAMAV_PORT: z.coerce.number().int().min(1).max(65_535).default(3310),
    CLAMAV_FAIL_CLOSED: z
      .enum(['true', 'false'])
      .default('true')
      .transform((v) => v === 'true'),
  })
  .superRefine((environment, context) => {
    if (environment.E2E_MODE && environment.NODE_ENV === 'production') {
      context.addIssue({
        code: 'custom',
        path: ['E2E_MODE'],
        message: 'must be disabled when NODE_ENV=production',
      });
    }
    if (environment.RESEND_API_KEY && !environment.EMAIL_FROM) {
      context.addIssue({
        code: 'custom',
        path: ['EMAIL_FROM'],
        message: 'is required when RESEND_API_KEY is set',
      });
    }
    if (environment.NODE_ENV !== 'test' && !environment.DATABASE_URL) {
      context.addIssue({
        code: 'custom',
        path: ['DATABASE_URL'],
        message: 'is required unless NODE_ENV=test',
      });
    }

    if (environment.NODE_ENV !== 'production') return;

    if (!environment.RESEND_API_KEY) {
      context.addIssue({
        code: 'custom',
        path: ['RESEND_API_KEY'],
        message: 'is required in production',
      });
    }
    if (!environment.EMAIL_FROM) {
      context.addIssue({
        code: 'custom',
        path: ['EMAIL_FROM'],
        message: 'is required in production',
      });
    }

    if (!environment.STRIPE_SECRET_KEY) {
      context.addIssue({
        code: 'custom',
        path: ['STRIPE_SECRET_KEY'],
        message: 'is required when NODE_ENV=production',
      });
    }
    if (!environment.STRIPE_WEBHOOK_SECRET) {
      context.addIssue({
        code: 'custom',
        path: ['STRIPE_WEBHOOK_SECRET'],
        message: 'is required when NODE_ENV=production',
      });
    }
    if (!environment.STRIPE_CONNECT_WEBHOOK_SECRET) {
      context.addIssue({
        code: 'custom',
        path: ['STRIPE_CONNECT_WEBHOOK_SECRET'],
        message: 'is required when NODE_ENV=production',
      });
    }
    if (!environment.CLERK_SECRET_KEY) {
      context.addIssue({
        code: 'custom',
        path: ['CLERK_SECRET_KEY'],
        message: 'is required when NODE_ENV=production',
      });
    }
    if (!environment.CLERK_PUBLISHABLE_KEY) {
      context.addIssue({
        code: 'custom',
        path: ['CLERK_PUBLISHABLE_KEY'],
        message: 'is required when NODE_ENV=production',
      });
    }
    if (!environment.CLERK_WEBHOOK_SIGNING_SECRET) {
      context.addIssue({
        code: 'custom',
        path: ['CLERK_WEBHOOK_SIGNING_SECRET'],
        message: 'is required when NODE_ENV=production',
      });
    }
    for (const key of [
      'S3_REGION',
      'S3_BUCKET',
      'S3_ACCESS_KEY_ID',
      'S3_SECRET_ACCESS_KEY',
    ] as const) {
      if (!environment[key])
        context.addIssue({
          code: 'custom',
          path: [key],
          message: 'is required in production',
        });
    }
  });

export type Environment = z.infer<typeof envSchema>;

export function validateEnvironment(
  environment: Record<string, unknown>,
): Environment {
  const result = envSchema.safeParse(environment);
  if (!result.success) {
    const details = result.error.issues
      .map(
        (issue) => `${issue.path.join('.') || 'environment'}: ${issue.message}`,
      )
      .join('\n - ');
    throw new Error(`Invalid environment configuration:\n - ${details}`);
  }

  return result.data;
}
