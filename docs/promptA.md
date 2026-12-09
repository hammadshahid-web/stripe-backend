You are a senior backend engineer. Add a real database layer to the existing NestJS project in `backend/`, and migrate the temporary in-memory orders and processed-events storage to PostgreSQL using Prisma.

Work ONLY inside `backend/`. Do NOT modify `frontend/`. Do NOT commit. First read `AGENTS.md`, `package.json`, `tsconfig.json`, the `config/`, `common/` and `modules/` folders, and the installed Nest version. Follow the project's existing conventions exactly: ESM with `.js` import extensions, the single validation approach already chosen, the typed config accessor (no direct `process.env` reads outside config), `ObserveInstrument` untouched, vitest for tests, pino logging.

Prisma changes between major versions (generator, client output path, driver adapters, `prisma.config.ts`, ESM support). Install the latest stable Prisma, read its CURRENT official docs for NestJS and ESM setup, and follow those instead of older tutorials. State the Prisma version and the generator you used.

## Goal
Replace the in-memory `OrdersRepository` with a Prisma implementation WITHOUT changing the existing public behavior or API of the Stripe module (checkout, webhook, session endpoint). The repository interface and DI token already exist: swap the implementation behind them. Add the schema for the future marketplace now, but implement repositories only for orders and processed events in this task.

## 1. Dependencies
- `prisma` (dev) and `@prisma/client`, plus any driver adapter package the current Prisma version requires for PostgreSQL. Explain every package you add.
- Do not add any other ORM or database library.

## 2. Local database
- Add `docker-compose.yml` at the `backend/` root with a Postgres service (current stable version, named volume, healthcheck, port 5432, credentials from env with safe dev defaults). Docker is OPTIONAL: the app must work with any Postgres connection string (for example a hosted Neon database).
- Env variables: `DATABASE_URL` (required in every environment except `NODE_ENV=test`, where `DATABASE_URL_TEST` is used if present). Add an optional `DIRECT_URL` for migrations when a pooled connection is used for runtime (document when it is needed). Add all of them to the zod env schema, to `.env.example` (with comments and a Neon and a Docker example), and keep `.env` git-ignored. Do not overwrite existing keys in `.env`.
- The app must fail to boot with a clear error if `DATABASE_URL` is missing or not a valid postgres URL.

## 3. Prisma schema
Create the schema with these models. Use `cuid()` or `uuid()` ids consistently, `createdAt`/`updatedAt` on every model, `@@map` to snake_case table names, `@map` for snake_case columns, and proper indexes and unique constraints. Money is stored as integer minor units (cents), never floats.

- `User`: id, `clerkId` (unique, nullable for now), `email` (unique), `name?`, `role` enum (`BUYER`, `SELLER`, `ADMIN`, default `BUYER`).
- `Seller`: id, `userId` (unique, relation to User), `displayName`, `stripeAccountId?` (unique), `onboardingStatus` enum (`NOT_STARTED`, `PENDING`, `COMPLETE`, `RESTRICTED`), `chargesEnabled` bool, `payoutsEnabled` bool.
- `Product`: id, `sellerId`, `title`, `slug` (unique), `description`, `priceInCents`, `currency` (default usd), `fileKey?`, `status` enum (`DRAFT`, `PENDING_REVIEW`, `PUBLISHED`, `REJECTED`).
- `Order`: id, `checkoutSessionId` (unique), `paymentIntentId?`, `planId?` (used by the CURRENT plan-based checkout), `productId?` and `sellerId?` (nullable, for the future marketplace), `customerEmail`, `amountTotal`, `platformFee?`, `sellerAmount?`, `currency`, `status` enum (`PAID`, `FAILED`, `REFUNDED`), `deliveredAt?`.
- `ProcessedEvent`: `stripeEventId` as primary key or unique, `type`, `processedAt`.
- `Download`: id, `orderId`, `token` (unique), `expiresAt`, `downloadCount` (default 0), `maxDownloads`.

Add a short comment above each future-use model: "Not used yet. Implemented in a later task."

## 4. Prisma integration in Nest
- `src/database/prisma.module.ts` (global) and `src/database/prisma.service.ts`: connects on module init, disconnects on shutdown (works with the existing `enableShutdownHooks()`), and exposes the client. Make it easy to mock in tests.
- Add a Prisma health indicator and include it in the existing `GET /health` (a cheap `SELECT 1`). If the database is down, `/health` must return a failing status. Keep the response small.
- Use a single PrismaClient instance. Avoid creating clients elsewhere.

## 5. Migrate orders and processed events
- Implement `PrismaOrdersRepository` behind the existing interface and DI token. Keep the in-memory implementation ONLY for unit tests (move it under a test-support folder, clearly named).
- Idempotency must be ATOMIC and race-safe. Do NOT do check-then-insert. Record the Stripe event id by inserting into `ProcessedEvent` and treating a unique-constraint violation as "already processed". Fulfillment must create the order with an upsert keyed on `checkoutSessionId`.
- Run "record the event + create or update the order" in ONE database transaction so a crash cannot leave one without the other.
- Delivery (the existing email stub) must be idempotent too: guard it with `Order.deliveredAt` so retries never deliver twice, and set `deliveredAt` only after delivery succeeds.
- Keep the existing behavior: handler errors return 500 so Stripe retries, duplicates return 200 without re-fulfilling.
- Never log customer emails at info level (log order id and event id instead).

## 6. Migrations and scripts
- Create the initial migration with Prisma Migrate. Commit-ready migration files under `prisma/migrations`.
- Add scripts: `db:generate`, `db:migrate` (dev), `db:deploy` (production, `migrate deploy`), `db:studio`, `db:reset` (dev only, clearly named), and make `build` run `prisma generate` if needed. Make sure `npm run build` works from a clean install.
- Add `prisma/seed.ts` that is SAFE to run repeatedly and creates nothing sensitive (for example, nothing in production). Only add it if it has real value; otherwise skip and say so.

## 7. Tests (vitest)
- Update all existing tests so they pass.
- Unit tests for the order fulfillment service using the in-memory test repository.
- Integration tests for `PrismaOrdersRepository` against a REAL Postgres test database, enabled only when `DATABASE_URL_TEST` is set (otherwise skipped with a clear message). They must cover: create order, duplicate event id is rejected atomically, concurrent duplicate events produce exactly one order (use `Promise.all`), refund updates status, `deliveredAt` guard.
- The e2e tests must keep passing (mock the repository or use the test database, your choice, but be consistent and explain).

## 8. Documentation
Update `backend/README.md`: database setup (Neon option and Docker option), env variables, migration workflow (dev vs production), schema overview, and how to run integration tests.

## 9. Quality gates and final output
- TypeScript strict, no `any`, lint (oxlint) and prettier clean.
- `npm run build`, `npm run lint`, `npm run typecheck`, `npm test`, `npm run test:e2e` pass. Start the dev server against a real database and confirm `GET /health` shows the database check, then run the Stripe test flow guidance from the README to confirm an order row is created exactly once.
- When done, give me: the file list, Prisma version and generator choice, any deviation from this spec and why, test results, and recommended next steps.
- Do NOT commit. Do NOT modify `frontend/`.