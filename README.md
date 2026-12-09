# LaunchKit backend

A NestJS 12 ESM API for the LaunchKit digital product. It provides validated configuration, health checks, request logging, security headers, rate limiting, development API docs, Stripe Checkout Sessions, signed webhooks, and Prisma/PostgreSQL-backed order fulfillment.

## Requirements and setup

Use Node.js 22 or newer and npm. From this directory:

```bash
npm install
```

Copy `.env.example` to `.env` (or use the included safe local defaults), then start PostgreSQL and run migrations before starting the API (see **Database** below).

Run the API with `npm run start:dev`. It listens on port 3001 by default; Swagger is available at `http://localhost:3001/docs` outside production.

## Environment variables

| Variable                       | Default / required                | Notes                                                                                                                                                          |
| ------------------------------ | --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `NODE_ENV`                     | `development`                     | `development`, `test`, or `production`                                                                                                                         |
| `PORT`                         | `3001`                            | HTTP port, 1-65535                                                                                                                                             |
| `FRONTEND_URL`                 | `http://localhost:3000`           | The sole allowed CORS origin                                                                                                                                   |
| `STRIPE_SECRET_KEY`            | unset                             | Optional outside production; use an `sk_test_...` key locally                                                                                                  |
| `STRIPE_WEBHOOK_SECRET`        | unset                             | Optional outside production; use the `whsec_...` value from Stripe CLI                                                                                         |
| `CLERK_SECRET_KEY`             | unset                             | Optional in development; required in production. Clerk backend API secret key. Never expose it to frontend client code.                                        |
| `CLERK_PUBLISHABLE_KEY`        | unset                             | Optional in development; required in production. Clerk publishable key.                                                                                        |
| `CLERK_WEBHOOK_SIGNING_SECRET` | unset                             | Optional in development; required in production. `whsec_...` signing secret for `POST /webhooks/clerk`.                                                        |
| `ADMIN_EMAILS`                 | unset                             | Comma-separated verified emails that receive `ADMIN` on first provisioning. Normalized case-insensitively.                                                     |
| `LOG_LEVEL`                    | `info`                            | Pino level                                                                                                                                                     |
| `DATABASE_URL`                 | required (except `NODE_ENV=test`) | PostgreSQL connection string. In tests, `DATABASE_URL_TEST` is used when present.                                                                              |
| `DATABASE_URL_TEST`            | unset                             | Optional test database URL. Required to run Prisma integration tests.                                                                                          |
| `DIRECT_URL`                   | unset                             | Optional direct (non-pooled) PostgreSQL URL for Prisma Migrate. Set this when `DATABASE_URL` points to a pooled runtime endpoint (for example Neon `-pooler`). |
| `OBSERVE_APP_KEY`              | unset                             | Optional NestJS Observe application key                                                                                                                        |
| `OBSERVE_APP_SECRET`           | unset                             | Optional NestJS Observe application secret                                                                                                                     |

Production startup requires the Stripe and Clerk variables marked as required above. If deployed behind a reverse proxy, configure Express `trust proxy` for the known proxy hops/IPs in the deployment adapter before relying on client IP rate limits; do not trust arbitrary forwarded headers.

## Database

Orders and processed Stripe events are stored in PostgreSQL via Prisma. The app fails to boot with a clear error if `DATABASE_URL` is missing or not a valid PostgreSQL URL (except in `NODE_ENV=test`, where `DATABASE_URL_TEST` is used when present).

### Option A: Docker (local)

`docker-compose.yml` provides a local Postgres service (named volume, healthcheck). It maps host port `5433` to container `5432` by default to avoid conflicts with an existing local Postgres on `5432` (override with `POSTGRES_PORT`).

```bash
docker compose up -d postgres
```

Use:

```env
DATABASE_URL=postgresql://launchkit:launchkit@localhost:5433/launchkit
```

### Option B: Neon (hosted Postgres)

Create a Neon database and use the pooled connection string for the app runtime:

```env
DATABASE_URL=postgresql://USER:PASSWORD@ep-example-pooler.region.aws.neon.tech/dbname?sslmode=require
```

For Prisma migrations against Neon, also set a direct (non-pooled) connection string:

```env
DIRECT_URL=postgresql://USER:PASSWORD@ep-example.region.aws.neon.tech/dbname?sslmode=require
```

`prisma.config.ts` uses `DIRECT_URL` when present, otherwise it falls back to `DATABASE_URL` (`DATABASE_URL_TEST` in test when set).

### Migrations

Prisma migration files live in `prisma/migrations/`.

```bash
npm run db:generate   # generate Prisma Client
npm run db:migrate    # dev: create/apply migrations (prisma migrate dev)
npm run db:deploy     # production/CI: apply committed migrations (prisma migrate deploy)
npm run db:studio     # inspect data with Prisma Studio
npm run db:reset      # dev only: reset database and reapply migrations
```

Typical local flow:

```bash
docker compose up -d postgres
npm run db:migrate
npm run start:dev
```

For production/CI, use committed migrations only:

```bash
npm run db:deploy
npm run build
npm run start:prod
```

`npm run build` runs `prisma generate` before `nest build`, so a clean install can build after dependencies are installed.

### Schema overview

- `User` - Clerk-linked identity record (`clerkId` nullable/unique, profile `email`, `name`, `role`, timestamps). `clerkId` is cleared and email anonymized when Clerk deletes the user; database-backed roles are preserved independently of Clerk.
- `Seller` - seller profile linked to `User`, with Stripe Connect/onboarding fields. Future-use marketplace model.
- `Product` - sellable product linked to `Seller`, with price in integer cents and status. Future-use marketplace model.
- `Order` - persisted checkout order (`checkoutSessionId` unique, `planId` for current checkout, nullable `productId`/`sellerId` for future marketplace, amount in integer cents, `status`, `deliveredAt`).
- `ProcessedEvent` - Stripe webhook idempotency record (`stripeEventId` primary key, `type`, `processedAt`).
- `Download` - download token record for future secure delivery. Future-use model.

Money is stored as integer minor units (cents). IDs are CUIDs and table/column names are snake_case via Prisma mappings.

## Authentication

Authentication and authorization use **Clerk `@clerk/backend` 3.36.2** as the identity-provider SDK. `@clerk/backend` verifies Clerk session tokens itself; no frontend role or profile data is trusted. Its `@clerk/backend/webhooks` `verifyWebhook()` helper verifies raw Clerk/Svix webhook payloads using Standard Webhooks; Clerk ships the verification dependency, so no separate `svix` package is required.

Protected routes require `Authorization: Bearer <Clerk session token>`. `ClerkAuthGuard` verifies the token, restricts authorized parties to `FRONTEND_URL`, loads (or creates) our local `User`, and `RolesGuard` checks the database role. `@Public()` exposes only explicitly public routes. `GET /`, `GET /health`, Stripe checkout/webhook/session routes, Clerk webhooks, and development Swagger docs remain public. Guest Stripe checkout is unchanged.

### Clerk dashboard setup

1. Create a Clerk application in the [Clerk dashboard](https://dashboard.clerk.com/).
2. Copy the application's publishable key and secret key. Set `CLERK_PUBLISHABLE_KEY` and `CLERK_SECRET_KEY` (`NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` and `CLERK_SECRET_KEY` in `frontend/`, using the same application keys). `CLERK_SECRET_KEY` is server-only.
3. Enable the sign-in methods you want (for example email/password, email verification codes, OAuth providers, or magic links).
4. Set `FRONTEND_URL` to the exact frontend origin, including scheme and port. The frontend uses `NEXT_PUBLIC_API_URL` to call this backend.
5. Create a webhook endpoint at `<backend-public-url>/webhooks/clerk`. Subscribe to `user.created`, `user.updated`, and `user.deleted`. Copy its `whsec_...` signing secret to `CLERK_WEBHOOK_SIGNING_SECRET`.
6. For local webhook testing, expose `http://localhost:3001` through a tunnel (Clerk's recommended tunnel tools or `cloudflared`, `ngrok`, etc.), point the webhook at `<tunnel-url>/webhooks/clerk`, and restart/reconfigure as needed.

### Roles

Our PostgreSQL `User.role` is the source of truth: `BUYER`, `SELLER`, or `ADMIN`. Clerk stores identity, not application roles. New users start as `BUYER`. A verified email in `ADMIN_EMAILS` (comma separated) receives `ADMIN` on first provisioning. `ADMIN_EMAILS=admin@example.com,owner@example.com` is an example. Email matching is case-insensitive. `ADMIN_EMAILS` does not retroactively change an existing user's role, and Clerk webhooks never overwrite roles.

`ADMIN` satisfies `@Roles('SELLER', 'ADMIN')` requirements and ADMIN-only routes; `ADMIN` can stand in wherever `SELLER` is required unless a route explicitly says otherwise. Roles are returned by `GET /users/me`. `PATCH /users/:id/role` is ADMIN-only, validates `BUYER`, `SELLER`, or `ADMIN`, audit-logs changes, and prevents an admin from removing their own `ADMIN` role.

Clerk `user.created` / `user.updated` events sync only email and name; existing roles are preserved. `user.deleted` anonymizes the local account instead of deleting it because orders and future relations may reference it: Clerk identity (`clerkId`) is removed, email becomes an anonymous tombstone, name is cleared, and role/data are retained.

During development, promote a local user with `npm run db:studio`, or from `psql`:

```sql
UPDATE users SET role = 'SELLER' WHERE email = 'you@example.com';
UPDATE users SET role = 'ADMIN' WHERE email = 'admin@example.com';
```

An existing ADMIN can also call `PATCH /users/:id/role` with `{ "role": "SELLER" }` or `{ "role": "ADMIN" }`. Sign back out/in if a frontend token session is stale; backend authorization always reads the current cached database role (short TTL), while profile fields and roles are never taken from Clerk claims. First provisioning checks Clerk's verified primary email.

### Testing protected routes

Obtain a session token in a signed-in frontend and send it without logging it:

```js
const token = await window.Clerk.session.getToken();
```

```bash
curl -i \
  -H "Authorization: Bearer $TOKEN" \
  http://localhost:3001/users/me
```

Without a token, `GET /users/me` returns `401`. With a valid token it returns `200`. Wrong roles return `403`. Public routes, including guest checkout, do not require a token.

## Stripe

The Stripe SDK is pinned to API version `2026-11-18.endive`. Checkout prices are always read from the backend plan catalog. Orders and processed Stripe events are persisted in PostgreSQL; webhook fulfillment is idempotent and race-safe.

### Endpoints

- `POST /stripe/checkout` - accepts `{ "planId": "basic" | "pro" | "bundle" }`; returns `{ "url": "https://checkout.stripe.com/..." }`. Limit: 10 requests per minute per IP.
- `POST /stripe/webhook` - Stripe-only endpoint requiring the raw request body and a valid `stripe-signature`; returns `{ "received": true }` after handling or acknowledging an event.
- `GET /stripe/session/:sessionId` - accepts a Checkout Session ID beginning with `cs_`; returns only `{ "status", "paymentStatus", "planId", "customerEmail" }`.
- `GET /health` - includes app memory and a cheap database check (`SELECT 1`); returns a failing status when the database is unavailable.

### Local test flow

1. Install and authenticate the [Stripe CLI](https://docs.stripe.com/stripe-cli): `stripe login`.
2. Start Postgres and apply migrations, then start the backend (`npm run start:dev`). In another terminal run `stripe listen --forward-to localhost:3001/stripe/webhook`. Copy the printed `whsec_...` secret into `backend/.env` as `STRIPE_WEBHOOK_SECRET`, then restart the backend.
3. Start the frontend and create a Checkout Session using a plan button. In Stripe Checkout, use test card `4242 4242 4242 4242`, any future expiry, any CVC, and any ZIP/postal code.
4. Complete checkout to send a real paid session event to the listener and verify fulfillment. `stripe trigger checkout.session.completed` can verify CLI webhook delivery. When a paid session is fulfilled, the log says `Order fulfilled exactly once`; when Stripe retries or resends the same event ID, the log says `Duplicate fulfillment skipped` / `Duplicate Stripe event skipped` and delivery is not repeated.
5. Confirm the database contains exactly one order row for the Checkout Session (for example with `npm run db:studio` or `docker compose exec postgres psql -U launchkit -d launchkit -c "select checkout_session_id, status, delivered_at from orders;"`).
6. For additional cases, use 3D Secure card `4000 0025 0000 3155` and declined card `4000 0000 0000 0002`.

## Scripts

- `npm run start:dev` - watch mode
- `npm run build` - generate Prisma Client and compile the application
- `npm run start:prod` - run `dist/main.js`
- `npm run lint` / `npm run format` / `npm run typecheck` - code quality checks
- `npm test` - Vitest unit/integration tests (`*.spec.ts`; Prisma integration tests skip unless `DATABASE_URL_TEST` is set)
- `npm run test:e2e` - Vitest HTTP integration tests
- `npm run db:generate` / `db:migrate` / `db:deploy` / `db:studio` / `db:reset` - Prisma database workflow

## Tests

Unit and repository tests run without a database:

```bash
npm test
npm run test:e2e
```

Prisma integration tests run only when `DATABASE_URL_TEST` is set:

```bash
# example using the Docker Postgres service
docker compose exec postgres psql -U launchkit -d postgres -c "CREATE DATABASE launchkit_test;"
$env:DATABASE_URL_TEST="postgresql://launchkit:launchkit@localhost:5433/launchkit_test" # PowerShell
npm test
```

The integration suite applies migrations to `DATABASE_URL_TEST` and covers order creation, atomic duplicate-event rejection, concurrent duplicate fulfillment (one order), refund status updates, and the `deliveredAt` delivery guard.

## Source layout

- `src/config/` - Zod environment validation and typed configuration access.
- `src/common/` - shared exception filter, constants, and extension points.
- `src/database/` - Prisma module/service and database health indicator.
- `src/health/` - Terminus-backed `GET /health` endpoint.
- `src/modules/stripe/` - Checkout Session, webhook verification/handlers, and display-safe session lookup.
- `src/modules/orders/` - order service, delivery placeholder, Prisma repository, and repository contract.
- `src/app.module.ts`, `src/main.ts` - root module and HTTP bootstrap.
- `prisma/` - Prisma schema and migrations.
- `test/` - end-to-end HTTP tests and test support.

Run all tests with `npm test` and `npm run test:e2e`.

## Suggested next steps

Connect a real email/download-delivery provider, add authentication, implement marketplace seller/product flows on top of the existing schema, configure live Stripe keys and a production webhook endpoint, and add refund/dispute fulfillment operations.
