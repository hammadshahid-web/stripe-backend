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

| Variable                          | Default / required                | Notes                                                                                                                                                          |
| --------------------------------- | --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `NODE_ENV`                        | `development`                     | `development`, `test`, or `production`                                                                                                                         |
| `PORT`                            | `3001`                            | HTTP port, 1-65535                                                                                                                                             |
| `FRONTEND_URL`                    | `http://localhost:3000`           | The sole allowed CORS origin                                                                                                                                   |
| `STRIPE_SECRET_KEY`               | unset                             | Optional outside production; use an `sk_test_...` key locally                                                                                                  |
| `STRIPE_WEBHOOK_SECRET`           | unset                             | Optional outside production; use the `whsec_...` value from Stripe CLI                                                                                         |
| `STRIPE_CONNECT_WEBHOOK_SECRET`   | unset                             | Optional in development; required in production. Signing secret for the separate thin Connect event destination.                                               |
| `CLERK_SECRET_KEY`                | unset                             | Optional in development; required in production. Clerk backend API secret key. Never expose it to frontend client code.                                        |
| `CLERK_PUBLISHABLE_KEY`           | unset                             | Optional in development; required in production. Clerk publishable key.                                                                                        |
| `CLERK_WEBHOOK_SIGNING_SECRET`    | unset                             | Optional in development; required in production. `whsec_...` signing secret for `POST /webhooks/clerk`.                                                        |
| `ADMIN_EMAILS`                    | unset                             | Comma-separated verified emails that receive `ADMIN` on first provisioning. Normalized case-insensitively.                                                     |
| `LOG_LEVEL`                       | `info`                            | Pino level                                                                                                                                                     |
| `PLATFORM_FEE_PERCENT`            | `15`                              | Commission percentage, from 0 to 50                                                                                                                            |
| `PLATFORM_FEE_MIN_CENTS`          | `50`                              | Minimum platform commission, capped at product price                                                                                                           |
| `DOWNLOAD_MAX_COUNT`              | `5`                               | Successful token redemptions allowed                                                                                                                           |
| `DOWNLOAD_LINK_TTL_HOURS`         | `168`                             | Download token lifetime                                                                                                                                        |
| `DOWNLOAD_SIGNED_URL_TTL_SECONDS` | `60`                              | Storage URL lifetime, max 900 seconds                                                                                                                          |
| `RESEND_API_KEY`                  | unset                             | Optional in development; required in production. Official Resend SDK key.                                                                                      |
| `EMAIL_FROM`                      | unset                             | Required with `RESEND_API_KEY` and in production; verify the sender domain in Resend.                                                                          |
| `ENABLE_LEGACY_PLAN_CHECKOUT`     | `false`                           | Enable the deprecated `/stripe/checkout` fixed-plan API only for a deliberate local migration test                                                             |
| `DATABASE_URL`                    | required (except `NODE_ENV=test`) | PostgreSQL connection string. In tests, `DATABASE_URL_TEST` is used when present.                                                                              |
| `DATABASE_URL_TEST`               | unset                             | Optional test database URL. Required to run Prisma integration tests.                                                                                          |
| `DIRECT_URL`                      | unset                             | Optional direct (non-pooled) PostgreSQL URL for Prisma Migrate. Set this when `DATABASE_URL` points to a pooled runtime endpoint (for example Neon `-pooler`). |
| `JOBS_ENABLED`                    | `true`                            | Start the PostgreSQL-backed pg-boss job service. Requires `DIRECT_URL`.                                                                                        |
| `RECONCILIATION_LOOKBACK_DAYS`    | `7`                               | Lookback window for checkout and refund reconciliation.                                                                                                        |
| `UPLOAD_ORPHAN_TTL_HOURS`         | `24`                              | Minimum age before an unreferenced upload becomes a cleanup candidate.                                                                                         |
| `RUN_JOBS_IN_API_PROCESS`         | `true`                            | Run queue workers/schedules inside API; set false when using a separate `npm run worker` process.                                                              |
| `CLEANUP_ORPHAN_UPLOADS_DRY_RUN`  | `true`                            | Report orphan upload candidates without deleting them until set false.                                                                                         |
| `OBSERVE_APP_KEY`                 | unset                             | Optional NestJS Observe application key                                                                                                                        |
| `OBSERVE_APP_SECRET`              | unset                             | Optional NestJS Observe application secret                                                                                                                     |

Production startup requires the Stripe, Clerk, and email variables marked as required above. If deployed behind a reverse proxy, configure Express `trust proxy` for the known proxy hops/IPs in the deployment adapter before relying on client IP rate limits; do not trust arbitrary forwarded headers.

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

The Stripe Node SDK is `23.2.0`. Payment calls use API version `2026-11-18.endive`; Accounts v2 Connect calls override this per request to `2026-12-16.endive`. Marketplace prices are always read from the database. Orders and processed Stripe events are persisted in PostgreSQL; webhook fulfillment is idempotent and race-safe.

### Endpoints

- `POST /checkout` - accepts only `{ "productId": "..." }`; optional Clerk bearer auth links signed-in buyers to the order. Guest checkout remains supported. Returns `{ "url": "https://checkout.stripe.com/..." }`. Limit: 10 requests per minute per IP.
- `POST /stripe/checkout` - deprecated legacy plan checkout. Disabled by default in all environments; set `ENABLE_LEGACY_PLAN_CHECKOUT=true` only for a deliberate local migration test.
- `POST /stripe/webhook` - Stripe-only endpoint requiring the raw request body and a valid `stripe-signature`; returns `{ "received": true }` after handling or acknowledging an event.
- `GET /stripe/session/:sessionId` - legacy sessions retain `{ "status", "paymentStatus", "planId", "customerEmail" }`; marketplace sessions add `orderStatus` and `productTitle` and mask the email. No token or download URL is returned.
- `POST /downloads/redeem` - accepts `{ "token": "..." }`; atomically consumes one use and returns a short-lived signed attachment URL.
- `POST /downloads/resend` - accepts `{ "email": "buyer@example.com" }`; always returns a generic response to reduce email enumeration.
- `POST /orders/:id/resend` - authenticated order owner can request a fresh download link.
- `GET /health` - includes app memory and a cheap database check (`SELECT 1`); returns a failing status when the database is unavailable.

### Local test flow

1. Install and authenticate the [Stripe CLI](https://docs.stripe.com/stripe-cli): `stripe login`.
2. Start Postgres and apply migrations, then start the backend (`npm run start:dev`). In another terminal run `stripe listen --forward-to localhost:3001/stripe/webhook`. Copy the printed `whsec_...` secret into `backend/.env` as `STRIPE_WEBHOOK_SECRET`, then restart the backend.
3. Create and publish a product from a seller whose connected account has `chargesEnabled=true`. Open its storefront and call `POST /checkout` with the product ID only. In Stripe Checkout, use test card `4242 4242 4242 4242`, any future expiry, any CVC, and any ZIP/postal code.
4. Complete checkout to send a verified paid session event to the listener. Fulfillment comes from webhooks, never the success redirect. `stripe trigger checkout.session.completed` can check CLI connectivity but a real Checkout purchase is needed to exercise marketplace metadata.
5. Confirm one paid order and one download row in Prisma Studio. Use the email link to POST the token to `/downloads/redeem`; the response is a short-lived signed URL. Repeat the redeem calls to verify the configured limit, and try after a full refund to verify revocation.
6. For additional cases, use 3D Secure card `4000 0025 0000 3155` and declined card `4000 0000 0000 0002`.

### Marketplace payment and delivery

```text
buyer -> POST /checkout {productId}
     -> backend checks published product, seller readiness, ownership and database price
     -> Stripe Checkout destination charge (platform application fee + transfer destination)
     -> verified checkout.session.completed / async_payment_succeeded webhook
     -> one transaction records ProcessedEvent, immutable purchase snapshot, and hashed download token
     -> Resend email (or development DEBUG fallback) sends a frontend link
     -> buyer POSTs token to /downloads/redeem -> one atomic counter increment -> short-lived private signed GET
```

The platform fee is `min(price, max(PLATFORM_FEE_MIN_CENTS, round(price × PLATFORM_FEE_PERCENT / 100)))`; seller amount is price minus fee. For a $20.00 product with defaults of 15% and 50 cents, the platform keeps $3.00 and the destination account receives $17.00 before Stripe processing fees. Fees are capped at the full price.

`/stripe/webhook` handles `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`, `checkout.session.expired`, `payment_intent.payment_failed`, `charge.refunded`, `charge.dispute.created`, and `charge.dispute.closed`, plus the existing Connect snapshot account update. Stripe signature verification is required. Full refunds revoke the link; partial refunds and disputes make downloads unavailable. The webhook transaction now creates the order/download and enqueues delivery atomically; the worker owns email retries. The database stores only SHA-256 token hashes.

When issuing a platform refund for a destination charge, set Stripe's `reverse_transfer=true` and `refund_application_fee=true` so the seller transfer is reversed and the platform fee is returned proportionally. The payment webhook records Stripe's refund result; this backend does not expose a refund-initiation API.

Download redemption is POST-only so link scanners do not use a customer's allowance. The token is 32 cryptographically random bytes encoded as base64url; a database conditional update checks expiry, paid/non-disputed state and the download count atomically. Only then is a 60-second presigned GET issued with attachment disposition and a sanitized file name. Raw download tokens are not stored or logged. `DOWNLOAD_MAX_COUNT`, `DOWNLOAD_LINK_TTL_HOURS`, and `DOWNLOAD_SIGNED_URL_TTL_SECONDS` tune these defaults.

Email uses the official `resend` SDK. Set `RESEND_API_KEY` and `EMAIL_FROM` after verifying the sender domain in Resend. Without a key, development logs only the subject and link at DEBUG level; production requires a key and sender and never uses the fallback. Resend-by-email is IP throttled and additionally limited to three requests per email per hour; responses do not disclose whether an address has an order.

For local payment webhooks, run the snapshot listener:

```powershell
stripe listen --events "checkout.session.completed,checkout.session.async_payment_succeeded,checkout.session.async_payment_failed,checkout.session.expired,payment_intent.payment_failed,charge.refunded,charge.dispute.created,charge.dispute.closed" --forward-to http://localhost:3001/stripe/webhook
```

Copy this listener's `whsec_...` to `STRIPE_WEBHOOK_SECRET`. For Connect, run a separate thin listener and copy its secret to `STRIPE_CONNECT_WEBHOOK_SECRET`:

```powershell
stripe listen --events "v2.core.account.updated,v2.core.account[requirements].updated,v2.core.account[configuration.merchant].capability_status_updated,v2.core.account[configuration.recipient].capability_status_updated,v2.core.account.closed" --forward-to http://localhost:3001/stripe/webhook/connect
```

The listener destinations must stay separate because Stripe does not mix snapshot and thin events for one destination. Test cards: `4242 4242 4242 4242` succeeds; `4000 0000 0000 0002` is declined; `4000 0025 0000 3155` requires 3DS. Use any future expiry, CVC and postal code.

## Scripts

- `npm run start:dev` - watch mode
- `npm run build` - generate Prisma Client and compile the application
- `npm run start:prod` - run `dist/main.js`
- `npm run worker` - run the same Nest job handlers in a standalone process (run `npm run build` first)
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
- `src/modules/stripe/` - Marketplace and legacy Checkout Sessions, fee calculation, webhook verification/handlers, and display-safe session lookup.
- `src/modules/orders/` - legacy order repository and atomic marketplace webhook fulfillment.
- `src/modules/downloads/` - token redemption, atomic limits, private signed downloads, and link resend.
- `src/modules/jobs/` - pg-boss lifecycle, handler registry, schedules, reconciliation/cleanup jobs, admin status and manual trigger endpoints.
- `src/modules/email/` - Resend integration and the development-only email fallback.
- `src/app.module.ts`, `src/main.ts` - root module and HTTP bootstrap.
- `prisma/` - Prisma schema and migrations.
- `test/` - end-to-end HTTP tests and test support.

Run all tests with `npm test` and `npm run test:e2e`.

## Background jobs and reliability

The queue uses **pg-boss 12.x** in PostgreSQL, not Redis. Jobs share the existing database and use a separate `pgboss` schema. Set `DIRECT_URL` to a direct, non-pooler PostgreSQL connection; pg-boss needs a stable PostgreSQL session. `JOBS_ENABLED=true` is the default. `RUN_JOBS_IN_API_PROCESS=true` runs workers/schedules in the API process; set it to `false` and run `npm run worker` in a separate process to split web traffic from job execution. At least one worker process must remain running for scheduled work.

Order fulfillment uses pg-boss's Prisma transaction adapter: the verified Stripe webhook commits its order, download record, and `deliver-order` job together. Email delivery is outside the webhook request. Jobs are at-least-once, handlers use database idempotency/claims, and retries use exponential backoff. Delivery gets eight retries. Exhaustion marks the order `needsReview`, writes an error log, and sends the job to its dead-letter queue; inspect the order and provider configuration before redriving it.

| Job                           | Schedule           | Purpose                                                                               |
| ----------------------------- | ------------------ | ------------------------------------------------------------------------------------- |
| `deliver-order`               | On enqueue         | Create a fresh private download token and send buyer email; retry up to eight times   |
| `reconcile-checkout-sessions` | Every 15 minutes   | Find paid Stripe Checkout sessions without an order and run normal fulfillment        |
| `reconcile-pending-orders`    | Hourly             | Re-enqueue paid orders undelivered for at least 30 minutes                            |
| `sync-sellers`                | Every 6 hours      | Refresh pending/restricted or stale Stripe Connect accounts, with a per-account delay |
| `reconcile-refunds`           | Daily at 02:00 UTC | Compare recent Stripe charges with stored refund totals                               |
| `cleanup-orphan-uploads`      | Hourly             | List old unreferenced `files/` and `covers/` storage objects                          |
| `cleanup-downloads`           | Daily at 03:00 UTC | Delete download records expired for over 90 days                                      |
| `cleanup-processed-events`    | Daily at 03:30 UTC | Delete Stripe processed-event records older than 60 days                              |

`CLEANUP_ORPHAN_UPLOADS_DRY_RUN=true` is the conservative default: the job lists and counts candidates but deletes none. Set it to `false` only after reviewing candidate counts. `UPLOAD_ORPHAN_TTL_HOURS` defaults to 24. Draft product deletion is intentionally not scheduled.

Admins can inspect `GET /admin/jobs/status` for queue counts, dead-letter totals and latest run summaries. `POST /admin/jobs/:name/run` manually queues only allowlisted reconciliation jobs; it is admin-only, rate limited and audit logged. `GET /admin/orders/anomalies` lists review-held orders, paid-undelivered orders and orders recovered by reconciliation. Each handler records a `JobRunLog` summary with duration, outcome, counts and a safe error type; it never writes customer emails or download tokens to logs.

### Runbook: an order was paid but nothing arrived

1. Check `GET /admin/orders/anomalies` for the order and `needsReview` reason/state. Confirm `GET /admin/jobs/status` says the queue is connected and inspect the delivery queue/dead-letter counts and latest `deliver-order` run.
2. Confirm Stripe `checkout.session.completed` reached `/stripe/webhook` with HTTP 200, or wait for the 15-minute session reconciliation. If needed, manually trigger `reconcile-checkout-sessions` as admin.
3. Check `RESEND_API_KEY` and `EMAIL_FROM`, buyer email on the order, product file metadata, and storage availability. If an order is paid and undelivered, the hourly reconciliation requeues it after 30 minutes.
4. For a dead-letter delivery, resolve the underlying issue, request a fresh link through the buyer-owned resend endpoint or the generic email resend endpoint, then check the buyer inbox/spam. Do not copy or log the raw token. Clear an order review flag only after reviewing the product/order data.

Before first use, apply the new Prisma migration with `npm run db:deploy` (or `npm run db:migrate` for local development), then build and restart the API/worker. pg-boss creates and migrates its own `pgboss` schema on first start, so the `DIRECT_URL` database role needs schema creation privileges.

## Suggested next steps

Configure production Stripe, storage, Clerk, and Resend credentials; connect and verify the platform's production webhook destinations; add a frontend download landing page that POSTs tokens to `/downloads/redeem`.

## Seller onboarding with Stripe Connect

`POST /sellers` creates the current user's seller profile and promotes a BUYER to SELLER in one database transaction. ADMIN keeps ADMIN and can also create a seller profile. The backend then creates an Accounts v2 connected account on the first onboarding-link request and returns a single-use Stripe-hosted Account Link. Identity and payout details are entered on Stripe; the app stores only the connected account ID, status booleans, a short disabled-reason code, a due-requirements flag, and the last sync time.

The integration uses the installed Stripe Node SDK **23.2.0**. Checkout and payment-webhook calls retain the default API version **`2026-11-18.endive`**; Accounts v2 Connect calls use the newer per-request API version **`2026-12-16.endive`**. Accounts use the **Express** dashboard. The marketplace requests both merchant `card_payments` and recipient `stripe_balance.stripe_transfers` capabilities because the seller must accept card payments and receive transfers. The platform is configured as the fees and losses collector. Marketplace Checkout uses destination charges and an application fee. The Connect event destination is thin and has its own signing secret.

### Routes

- `POST /sellers` with `{ "displayName": "My Studio" }` creates or returns the seller profile.
- `GET /sellers/me` returns the current seller's onboarding status and capabilities; BUYERs receive `403` until they become sellers.
- `POST /sellers/me/onboarding-link` accepts `{ "country": "US" }` (two-letter seller country) and creates/returns a Stripe-hosted onboarding URL. Stripe account creation includes `identity.country`, uses a seller-derived idempotency key, and saves the account ID behind the database unique constraint.
- `POST /sellers/me/sync` fetches the latest Account v2 state from Stripe and is limited to 10 requests per minute.
- `POST /sellers/me/dashboard-link` returns an Account Link for the Express dashboard.
- `POST /stripe/webhook/connect` receives thin Connect events. Existing `/stripe/webhook` continues to process payment snapshots and also syncs `account.updated` snapshots for Accounts v2.

`COMPLETE` requires active merchant `card_payments`, active recipient `stripe_balance.stripe_transfers`, and no currently due requirements. Pending, restricted, closed, malformed, and past-due states are handled by the status derivation function. The browser never supplies an onboarding status.

### Stripe Dashboard and local setup

1. Enable Connect for the platform in Stripe Workbench and confirm the platform can create connected Accounts v2.
2. Create a second event destination for this endpoint, choose **Thin** payloads, and subscribe to `v2.core.account.updated`, `v2.core.account[requirements].updated`, `v2.core.account[configuration.merchant].capability_status_updated`, `v2.core.account[configuration.recipient].capability_status_updated`, and `v2.core.account.closed`.
3. Copy that destination's `whsec_...` secret into backend `.env` as `STRIPE_CONNECT_WEBHOOK_SECRET`, then restart Nest.
4. With Stripe CLI **1.56.1** (thin forwarding is supported by CLI 1.51.0+), log in and forward the thin events:

```powershell
stripe login
stripe listen --forward-thin-to localhost:3001/stripe/webhook/connect --thin-events "v2.core.account.updated,v2.core.account[requirements].updated,v2.core.account[configuration.merchant].capability_status_updated,v2.core.account[configuration.recipient].capability_status_updated,v2.core.account.closed"
```

Use the `whsec_...` printed by this listener for local testing. The CLI listener secret is separate from the secret for the existing snapshot payment webhook.

5. Sign in to the frontend with a test Clerk user and open `/dashboard/seller`. Submit a display name if needed, enter the seller's two-letter ISO country code (for example `US`), and start onboarding. Finish Stripe's hosted test flow. The app syncs once on return and polls up to four times at two-second intervals.
6. Use Stripe's Connect test-data instructions for any verification and payout details requested by the hosted flow. Then inspect `GET /sellers/me` or the seller dashboard for `COMPLETE` and both capability checks.

The onboarding lifecycle is `NOT_STARTED` → `PENDING` → `COMPLETE`; Stripe can move an account to `RESTRICTED` later if requirements become past due or a capability is restricted. The webhook re-fetches the latest account before updating the database and uses the existing `ProcessedEvent` table for retry-safe idempotency.

# Product uploads and review

Local development includes SeaweedFS in Docker Compose (S3 endpoint on `http://localhost:8333`, persistent data volume, and localhost frontend CORS). Start it with `docker compose up -d seaweedfs`; the configured development bucket and credentials are in `.env.example`. SeaweedFS official quick start documents the one-node S3 endpoint and container use: https://github.com/seaweedfs/seaweedfs#docker.

For deployment, configure a private S3 bucket such as AWS S3. This adapter uses an S3 presigned **POST** with a content-length range policy. Cloudflare R2 supports S3-compatible presigned URLs for PUT/GET, but its current S3 API does not support presigned HTML form POST uploads, so the R2 endpoint shown in `.env.example` is not compatible with this upload flow until a separate presigned-PUT adapter is implemented. In R2, use `https://<account-id>.r2.cloudflarestorage.com`, region `auto`, and an access key scoped to the bucket. In AWS omit `S3_ENDPOINT` and use the bucket region. SeaweedFS is the local development target and also implements this S3 POST flow. Set `S3_BUCKET`, `S3_ACCESS_KEY_ID`, and `S3_SECRET_ACCESS_KEY`. `S3_PUBLIC_ASSETS_BASE_URL` is the browser-reachable base for covers; local SeaweedFS uses `http://localhost:8333/launchkit-products`. The frontend `NEXT_PUBLIC_ASSETS_BASE_URL` must match. Cover uploads get an object-level public-read ACL; product files do not. Do not enable anonymous access for the whole bucket. `MAX_PRODUCT_FILE_MB` defaults to 100 and `MAX_COVER_IMAGE_MB` to 2. Storage settings are optional in development; upload routes return 503 if they are absent and product APIs remain available. Production requires credentials.

Bucket CORS must allow the exact `FRONTEND_URL` origin, `POST` method, and request headers used by the presigned form (at least `content-type`, plus any browser-requested headers reported by preflight). SeaweedFS local service is configured with `http://localhost:3000` as an allowed origin. Keep the bucket private and do not enable public access for product files.

Product status flow: `DRAFT → PENDING_REVIEW → PUBLISHED`; admins can move pending items to `REJECTED`, sellers can resubmit rejected items, and sellers can withdraw pending or published items to draft. Deleting products with orders archives them.

Upload flow: request `POST /products/:id/upload-url`, POST the file directly to the returned storage URL with every returned form field, then call `POST /products/:id/upload-complete`. The API verifies ownership, object size/type and content magic bytes before recording metadata. Cover uploads receive a signed public-read ACL only for their `covers/` object key; product files remain private. Marketplace downloads issue short-lived attachment URLs only after token redemption. Ownership failures return 404. Presigned uploads expire after five minutes and enforce content type and size. Slugs currently use a simple title slug plus random suffix; title search uses case-insensitive contains. Full-text search can be added later.

The S3 adapter uses `@aws-sdk/client-s3`, `@aws-sdk/s3-presigned-post`, and `@aws-sdk/s3-request-presigner` **3.1195.0**. Products use a Prisma-backed `ProductsRepository`; service and controller tests cover ownership, transition checks, upload validation, storage-key hiding, role gates, and public-catalog access. Run `npm test` and `npm run test:e2e` for these checks.
