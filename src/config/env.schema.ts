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
    PORT: z.coerce.number().int().min(1).max(65_535).default(3001),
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
  })
  .superRefine((environment, context) => {
    if (environment.NODE_ENV !== 'test' && !environment.DATABASE_URL) {
      context.addIssue({
        code: 'custom',
        path: ['DATABASE_URL'],
        message: 'is required unless NODE_ENV=test',
      });
    }

    if (environment.NODE_ENV !== 'production') return;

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
