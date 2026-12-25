import { envSchema, validateEnvironment } from './env.schema.js';

const databaseUrl = 'postgresql://launchkit:launchkit@localhost:5432/launchkit';

describe('environment validation', () => {
  it('fails fast when E2E_MODE is enabled in production', () => {
    expect(() =>
      validateEnvironment({ NODE_ENV: 'production', E2E_MODE: 'true' }),
    ).toThrow(/E2E_MODE.*must be disabled/);
  });

  it('parses a valid development configuration', () => {
    const environment = validateEnvironment({
      NODE_ENV: 'development',
      PORT: '3100',
      FRONTEND_URL: 'https://launchkit.example',
      STRIPE_SECRET_KEY: 'sk_test_example',
      STRIPE_WEBHOOK_SECRET: 'whsec_example',
      STRIPE_CONNECT_WEBHOOK_SECRET: 'whsec_connect_example',
      LOG_LEVEL: 'debug',
      DATABASE_URL: databaseUrl,
      DATABASE_URL_TEST: `${databaseUrl}_test`,
      DIRECT_URL: databaseUrl,
    });

    expect(environment).toMatchObject({
      NODE_ENV: 'development',
      PORT: 3100,
      FRONTEND_URL: 'https://launchkit.example',
      STRIPE_SECRET_KEY: 'sk_test_example',
      STRIPE_WEBHOOK_SECRET: 'whsec_example',
      STRIPE_CONNECT_WEBHOOK_SECRET: 'whsec_connect_example',
      LOG_LEVEL: 'debug',
      DATABASE_URL: databaseUrl,
      DATABASE_URL_TEST: `${databaseUrl}_test`,
      DIRECT_URL: databaseUrl,
    });
  });

  it('allows Stripe credentials to be absent in development and applies safe defaults', () => {
    const environment = envSchema.parse({ DATABASE_URL: databaseUrl });

    expect(environment).toMatchObject({
      NODE_ENV: 'development',
      PORT: 3001,
      FRONTEND_URL: 'http://localhost:3000',
      LOG_LEVEL: 'info',
      DATABASE_URL: databaseUrl,
    });
    expect(environment.STRIPE_SECRET_KEY).toBeUndefined();
    expect(environment.STRIPE_WEBHOOK_SECRET).toBeUndefined();
    expect(environment.STRIPE_CONNECT_WEBHOOK_SECRET).toBeUndefined();
    expect(environment.CLERK_SECRET_KEY).toBeUndefined();
    expect(environment.CLERK_WEBHOOK_SIGNING_SECRET).toBeUndefined();
  });

  it('validates marketplace defaults and requires a sender when Resend is configured', () => {
    expect(
      envSchema.parse({ DATABASE_URL: databaseUrl })
        .ENABLE_LEGACY_PLAN_CHECKOUT,
    ).toBeUndefined();
    expect(
      envSchema.parse({
        DATABASE_URL: databaseUrl,
        ENABLE_LEGACY_PLAN_CHECKOUT: 'false',
      }).ENABLE_LEGACY_PLAN_CHECKOUT,
    ).toBe(false);
    expect(
      envSchema.safeParse({
        DATABASE_URL: databaseUrl,
        RESEND_API_KEY: 're_example',
      }).success,
    ).toBe(false);
    expect(
      envSchema.safeParse({
        DATABASE_URL: databaseUrl,
        RESEND_API_KEY: 're_example',
        EMAIL_FROM: 'orders@example.test',
      }).success,
    ).toBe(true);
  });

  it('requires a valid PostgreSQL DATABASE_URL outside test', () => {
    const missing = envSchema.safeParse({ NODE_ENV: 'development' });
    expect(missing.success).toBe(false);
    if (!missing.success) {
      expect(missing.error.issues.map((issue) => issue.path[0])).toContain(
        'DATABASE_URL',
      );
    }

    const invalid = envSchema.safeParse({
      NODE_ENV: 'development',
      DATABASE_URL: 'mysql://localhost:3306/launchkit',
    });
    expect(invalid.success).toBe(false);
    if (!invalid.success) {
      expect(invalid.error.issues.map((issue) => issue.path[0])).toContain(
        'DATABASE_URL',
      );
    }
  });

  it('allows DATABASE_URL to be absent in test and validates test URLs when set', () => {
    expect(envSchema.safeParse({ NODE_ENV: 'test' }).success).toBe(true);

    const testUrl = envSchema.safeParse({
      NODE_ENV: 'test',
      DATABASE_URL_TEST: 'postgres://localhost:5432/launchkit_test',
    });
    expect(testUrl.success).toBe(true);

    const invalid = envSchema.safeParse({
      NODE_ENV: 'test',
      DATABASE_URL_TEST: 'not-a-url',
      DIRECT_URL: 'mysql://localhost/db',
    });
    expect(invalid.success).toBe(false);
    if (invalid.success) return;
    const paths = invalid.error.issues.map((issue) => issue.path[0]);
    expect(paths).toContain('DATABASE_URL_TEST');
    expect(paths).toContain('DIRECT_URL');
  });

  it('reports invalid URLs, ports, and Stripe key prefixes', () => {
    const result = envSchema.safeParse({
      FRONTEND_URL: 'not-a-url',
      PORT: '70000',
      STRIPE_SECRET_KEY: 'pk_test_example',
      STRIPE_WEBHOOK_SECRET: 'bad-prefix',
      DATABASE_URL: databaseUrl,
    });

    expect(result.success).toBe(false);
    if (result.success) return;
    expect(result.error.issues.map((issue) => issue.path[0])).toContain(
      'FRONTEND_URL',
    );
    expect(result.error.issues.map((issue) => issue.path[0])).toContain('PORT');
    expect(result.error.issues.map((issue) => issue.path[0])).toContain(
      'STRIPE_SECRET_KEY',
    );
    expect(result.error.issues.map((issue) => issue.path[0])).toContain(
      'STRIPE_WEBHOOK_SECRET',
    );
  });

  it('requires Stripe, database, Clerk, and matching credentials in production', () => {
    let message = '';
    try {
      validateEnvironment({ NODE_ENV: 'production' });
    } catch (error: unknown) {
      if (error instanceof Error) message = error.message;
    }

    expect(message).toContain('DATABASE_URL: is required unless NODE_ENV=test');
    expect(message).toContain(
      'STRIPE_SECRET_KEY: is required when NODE_ENV=production',
    );
    expect(message).toContain(
      'STRIPE_WEBHOOK_SECRET: is required when NODE_ENV=production',
    );
    expect(message).toContain(
      'STRIPE_CONNECT_WEBHOOK_SECRET: is required when NODE_ENV=production',
    );
    expect(message).toContain(
      'CLERK_SECRET_KEY: is required when NODE_ENV=production',
    );
    expect(message).toContain(
      'CLERK_PUBLISHABLE_KEY: is required when NODE_ENV=production',
    );
    expect(message).toContain(
      'CLERK_WEBHOOK_SIGNING_SECRET: is required when NODE_ENV=production',
    );
  });
});
