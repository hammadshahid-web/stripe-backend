import { envSchema, validateEnvironment } from './env.schema.js';

describe('environment validation', () => {
  it('parses a valid development configuration', () => {
    const environment = validateEnvironment({
      NODE_ENV: 'development',
      PORT: '3100',
      FRONTEND_URL: 'https://launchkit.example',
      STRIPE_SECRET_KEY: 'sk_test_example',
      STRIPE_WEBHOOK_SECRET: 'whsec_example',
      LOG_LEVEL: 'debug',
    });

    expect(environment).toMatchObject({
      NODE_ENV: 'development',
      PORT: 3100,
      FRONTEND_URL: 'https://launchkit.example',
      STRIPE_SECRET_KEY: 'sk_test_example',
      STRIPE_WEBHOOK_SECRET: 'whsec_example',
      LOG_LEVEL: 'debug',
    });
  });

  it('allows Stripe credentials to be absent in development and applies safe defaults', () => {
    const environment = envSchema.parse({});

    expect(environment).toMatchObject({
      NODE_ENV: 'development',
      PORT: 3001,
      FRONTEND_URL: 'http://localhost:3000',
      LOG_LEVEL: 'info',
    });
    expect(environment.STRIPE_SECRET_KEY).toBeUndefined();
    expect(environment.STRIPE_WEBHOOK_SECRET).toBeUndefined();
  });

  it('reports invalid URLs, ports, and Stripe key prefixes', () => {
    const result = envSchema.safeParse({
      FRONTEND_URL: 'not-a-url',
      PORT: '70000',
      STRIPE_SECRET_KEY: 'pk_test_example',
      STRIPE_WEBHOOK_SECRET: 'bad-prefix',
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

  it('requires both Stripe credentials in production and names each missing variable', () => {
    let message = '';
    try {
      validateEnvironment({ NODE_ENV: 'production' });
    } catch (error: unknown) {
      if (error instanceof Error) message = error.message;
    }

    expect(message).toContain(
      'STRIPE_SECRET_KEY: is required when NODE_ENV=production',
    );
    expect(message).toContain(
      'STRIPE_WEBHOOK_SECRET: is required when NODE_ENV=production',
    );
  });
});
