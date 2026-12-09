import { defineConfig } from 'prisma/config';

// Prisma CLI runs outside Nest's ConfigModule; load local values without overriding
// variables that were supplied by the shell or deployment environment.
try {
  process.loadEnvFile('.env');
} catch {
  // A .env file is optional when DATABASE_URL is supplied by the environment.
}

const nodeEnv = process.env.NODE_ENV ?? 'development';
const runtimeDatabaseUrl =
  nodeEnv === 'test'
    ? (process.env.DATABASE_URL_TEST ?? process.env.DATABASE_URL)
    : process.env.DATABASE_URL;
const migrationDatabaseUrl = process.env.DIRECT_URL ?? runtimeDatabaseUrl;

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  datasource: { url: migrationDatabaseUrl },
});
