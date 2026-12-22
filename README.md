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
| `STRIPE_CONNECT_WEBHOOK_SECRET`| unset                             | Optional in development; required in production. Signing secret for the separate thin Connect event destination.                                                |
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

The Stripe SDK default API version for checkout and payment webhooks is `2026-11-18.endive`. Accounts v2 Connect calls override this per request to `2026-12-16.endive`. Checkout prices are always read from the backend plan catalog. Orders and processed Stripe events are persisted in PostgreSQL; webhook fulfillment is idempotent and race-safe.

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

Connect a real email/download-delivery provider, implement product publishing and marketplace checkout with destination charges, configure live Stripe keys and production webhook destinations, and add refund/dispute fulfillment operations.

## Seller onboarding with Stripe Connect

`POST /sellers` creates the current user's seller profile and promotes a BUYER to SELLER in one database transaction. ADMIN keeps ADMIN and can also create a seller profile. The backend then creates an Accounts v2 connected account on the first onboarding-link request and returns a single-use Stripe-hosted Account Link. Identity and payout details are entered on Stripe; the app stores only the connected account ID, status booleans, a short disabled-reason code, a due-requirements flag, and the last sync time.

The integration uses the installed Stripe Node SDK **23.2.0**. Checkout and payment-webhook calls retain the default API version **`2026-11-18.endive`**; Accounts v2 Connect calls use the newer per-request API version **`2026-12-16.endive`**. Accounts use the **Express** dashboard. The marketplace requests both merchant `card_payments` and recipient `stripe_balance.stripe_transfers` capabilities because the required seller status exposes both “can accept payments” and “can receive payouts.” The platform is configured as the fees and losses collector. Current checkout remains platform-only; destination charges are a later task. The Connect event destination is thin and has its own signing secret.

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

For deployment, configure a private S3 bucket such as AWS S3. This adapter uses an S3 presigned **POST** with a content-length range policy. Cloudflare R2 supports S3-compatible presigned URLs for PUT/GET, but its current S3 API does not support presigned HTML form POST uploads, so the R2 endpoint shown in `.env.example` is not compatible with this upload flow until a separate presigned-PUT adapter is implemented. In R2, use `https://<account-id>.r2.cloudflarestorage.com`, region `auto`, and an access key scoped to the bucket. In AWS omit `S3_ENDPOINT` and use the bucket region. SeaweedFS is the local development target and also implements this S3 POST flow. Set `S3_BUCKET`, `S3_ACCESS_KEY_ID`, and `S3_SECRET_ACCESS_KEY`; optionally set `S3_PUBLIC_ASSETS_BASE_URL` for public cover images. `MAX_PRODUCT_FILE_MB` defaults to 100 and `MAX_COVER_IMAGE_MB` to 2. Storage settings are optional in development; upload routes return 503 if they are absent and product APIs remain available. Production requires credentials.

Bucket CORS must allow the exact `FRONTEND_URL` origin, `POST` method, and request headers used by the presigned form (at least `content-type`, plus any browser-requested headers reported by preflight). SeaweedFS local service is configured with `http://localhost:3000` as an allowed origin. Keep the bucket private and do not enable public access for product files.

Product status flow: `DRAFT → PENDING_REVIEW → PUBLISHED`; admins can move pending items to `REJECTED`, sellers can resubmit rejected items, and sellers can withdraw pending or published items to draft. Deleting products with orders archives them.

Upload flow: request `POST /products/:id/upload-url`, POST the file directly to the returned storage URL with every returned form field, then call `POST /products/:id/upload-complete`. The API verifies ownership, object size/type and file magic bytes before recording metadata. Product files stay private; download URLs are intentionally not part of this module. Ownership failures return 404. Presigned uploads expire after five minutes and enforce content type and size. Slugs currently use a simple title slug plus random suffix; title search uses case-insensitive contains. Full-text search can be added later.

The S3 adapter uses `@aws-sdk/client-s3`, `@aws-sdk/s3-presigned-post`, and `@aws-sdk/s3-request-presigner` **3.1195.0**. Products use a Prisma-backed `ProductsRepository`; service and controller tests cover ownership, transition checks, upload validation, storage-key hiding, role gates, and public-catalog access. Run `npm test` and `npm run test:e2e` for these checks.
