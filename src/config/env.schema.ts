import { z } from 'zod';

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
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),
    OBSERVE_APP_KEY: z.string().trim().min(1).optional(),
    OBSERVE_APP_SECRET: z.string().trim().min(1).optional(),
  })
  .superRefine((environment, context) => {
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
