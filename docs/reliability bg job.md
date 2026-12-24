You are a senior backend engineer. Add a reliability layer to the NestJS project in `backend/`: a background job system, scheduled reconciliation against Stripe, and cleanup jobs. The marketplace (Prisma, Clerk auth, Stripe Connect, products with private storage, destination-charge checkout, orders, secure downloads, email delivery) already exists.

Work ONLY inside `backend/`. Do NOT modify `frontend/`. Do NOT commit. First read `AGENTS.md`, `package.json`, `config/`, `common/`, `modules/*`, and the Prisma schema. Follow existing conventions exactly: ESM with `.js` import extensions, the single validation approach, typed config accessor, zod env validation, `@Roles()` and `@Public()` decorators, pino logging with redaction, vitest, the mockable Stripe provider, `ObserveInstrument` untouched.

## Design decisions
- Keep infrastructure simple: use `pg-boss` (jobs stored in the existing PostgreSQL database) instead of adding Redis, unless you find a blocking incompatibility with the installed versions or the Prisma/Neon connection setup. Read pg-boss's CURRENT docs; it needs a direct (non-pooled) connection, so reuse `DIRECT_URL`. State what you chose and why.
- Every job handler must be IDEMPOTENT and safe to run twice. Jobs use retries with exponential backoff and a dead-letter state. Never log customer emails at info level, and never log tokens.
- Add env vars through the zod schema, typed config and `.env.example`: `JOBS_ENABLED` (default true), `RECONCILIATION_LOOKBACK_DAYS` (default 7), `UPLOAD_ORPHAN_TTL_HOURS` (default 24), `RUN_JOBS_IN_API_PROCESS` (default true; allows a separate worker later).

## 1. Jobs module (`src/modules/jobs/`)
- A `JobsService` wrapper (start and stop with the Nest lifecycle, graceful shutdown with the existing shutdown hooks, health indicator that is included in `GET /health`, easy to mock in tests).
- A registry pattern so each feature module registers its own handlers and schedules.
- A small `npm run worker` entry (a Nest standalone application context without the HTTP server) so jobs can run in a separate process later. Document it.

## 2. Move email delivery into jobs (outbox pattern)
- Replace direct sending inside the webhook handler with: the webhook transaction creates the order and download, then ENQUEUES a `deliver-order` job (enqueue inside the same transaction when pg-boss supports it, otherwise use a small `OutboxJob` table written in the transaction and drained by a job, your call, explain). The webhook returns 200 quickly.
- The `deliver-order` job generates a fresh token, sends the email, and sets `Order.deliveredAt` only after success. Retries up to 8 times with backoff. When retries are exhausted, set `needsReview = true` and log at error level.
- `POST /orders/:id/resend` and `POST /downloads/resend` also enqueue jobs. Keep their generic responses and rate limits.
- All existing behavior and API responses stay the same. All existing tests must pass, updated where delivery became asynchronous.

## 3. Reconciliation jobs (scheduled)
- `reconcile-checkout-sessions` (every 15 minutes): list recent paid Checkout Sessions from Stripe for the lookback window (paginate properly, respect rate limits) and for every marketplace session with no matching order, run the SAME fulfillment code path the webhook uses (never duplicate the logic). Record how many orders were recovered; log recovered orders at warn level.
- `reconcile-pending-orders` (hourly): paid orders that are not delivered after 30 minutes get a `deliver-order` job.
- `sync-sellers` (every 6 hours): for sellers whose onboarding is PENDING or RESTRICTED, or whose `lastSyncedAt` is older than 24 hours, re-fetch the account from Stripe and update status through the existing status derivation. Throttle to avoid hammering Stripe.
- `reconcile-refunds` (daily): compare refunded amounts on recent charges with `Order.refundedAmount` and fix drift through the existing refund update path.
- Every job writes a `JobRunLog`-style summary row or structured log (job name, duration, counts, errors) so operators can see what happened.

## 4. Cleanup jobs
- `cleanup-orphan-uploads` (hourly): delete storage objects under a product's `files/` and `covers/` prefixes that are not referenced by any product and are older than `UPLOAD_ORPHAN_TTL_HOURS`. Be conservative: list with pagination, check references, delete in small batches, dry-run mode by env flag.
- `cleanup-downloads` (daily): delete or archive expired `Download` rows older than 90 days.
- `cleanup-processed-events` (daily): delete `ProcessedEvent` rows older than 60 days.
- `purge-draft-products`: no automatic deletion of user content; do NOT implement.

## 5. Admin operations endpoints (ADMIN only)
- `GET /admin/jobs/status`: queue sizes by state, last run of each scheduled job, failed job count.
- `POST /admin/jobs/:name/run`: trigger a reconciliation job manually (allowlist of names only), rate limited, audit-logged.
- `GET /admin/orders/anomalies`: orders with `needsReview`, paid-but-undelivered, and recovered-by-reconciliation orders.

## 6. Tests (vitest, no real network calls)
- Unit tests for each handler with mocked Stripe and storage: idempotency (run twice, same result), reconciliation recovers a missing paid order exactly once, delivery job retry then success, retry exhaustion sets `needsReview`, orphan cleanup never deletes referenced objects, pagination handling.
- Integration tests against the real test database when `DATABASE_URL_TEST` is set (skipped otherwise).
- E2E: admin endpoints are 403 for non-admins; webhook still returns 200 fast and enqueues delivery.

## 7. Documentation
Update `backend/README.md`: job architecture, schedules table, how to run the worker separately, how to trigger and inspect jobs, failure handling and the dead-letter process, and a short runbook "an order was paid but nothing arrived".

## Final output
Run build, lint, typecheck, unit and e2e tests. Start the app and confirm jobs start, `GET /health` includes the jobs check, and a simulated failed delivery retries. Give me: files changed, package versions, key decisions (pg-boss vs alternatives, outbox approach), deviations, test results, what you could not verify, and recommended next steps. Do NOT commit. Do NOT modify `frontend/`.