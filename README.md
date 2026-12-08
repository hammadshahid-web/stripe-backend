# LaunchKit backend

A NestJS 12 ESM API for the LaunchKit digital product. It provides validated configuration, health checks, request logging, security headers, rate limiting, development API docs, Stripe Checkout Sessions, signed webhooks, and temporary in-memory order fulfillment.

## Requirements and setup

Use Node.js 22 or newer and npm. From this directory:

```bash
npm install
```

Copy `.env.example` to `.env` (or use the included safe local defaults), then run `npm run start:dev`. The API listens on port 3001 by default; Swagger is available at `http://localhost:3001/docs` outside production.

| Variable | Default | Notes |
| --- | --- | --- |
| `NODE_ENV` | `development` | `development`, `test`, or `production` |
| `PORT` | `3001` | HTTP port, 1–65535 |
| `FRONTEND_URL` | `http://localhost:3000` | The sole allowed CORS origin |
| `STRIPE_SECRET_KEY` | unset | Optional outside production; use an `sk_test_...` key locally |
| `STRIPE_WEBHOOK_SECRET` | unset | Optional outside production; use the `whsec_...` value from Stripe CLI |
| `LOG_LEVEL` | `info` | Pino level |
| `OBSERVE_APP_KEY` | unset | Optional NestJS Observe application key |
| `OBSERVE_APP_SECRET` | unset | Optional NestJS Observe application secret |

Production startup requires both Stripe variables. If deployed behind a reverse proxy, configure Express `trust proxy` for the known proxy hops/IPs in the deployment adapter before relying on client IP rate limits; do not trust arbitrary forwarded headers.

## Stripe

The Stripe SDK is pinned to API version `2026-11-18.endive`. Checkout prices are always read from the backend plan catalog. Orders and webhook idempotency records are currently in memory and disappear when the server restarts; replace that repository with durable storage before production.

### Endpoints

- `POST /stripe/checkout` — accepts `{ "planId": "basic" | "pro" | "bundle" }`; returns `{ "url": "https://checkout.stripe.com/..." }`. Limit: 10 requests per minute per IP.
- `POST /stripe/webhook` — Stripe-only endpoint requiring the raw request body and a valid `stripe-signature`; returns `{ "received": true }` after handling or acknowledging an event.
- `GET /stripe/session/:sessionId` — accepts a Checkout Session ID beginning with `cs_`; returns only `{ "status", "paymentStatus", "planId", "customerEmail" }`.

### Local test flow

1. Install and authenticate the [Stripe CLI](https://docs.stripe.com/stripe-cli): `stripe login`.
2. Start the backend, then in another terminal run `stripe listen --forward-to localhost:3001/stripe/webhook`. Copy the printed `whsec_...` secret into `backend/.env` as `STRIPE_WEBHOOK_SECRET`, then restart the backend.
3. Start the frontend and create a Checkout Session using a plan button. In Stripe Checkout, use test card `4242 4242 4242 4242`, any future expiry, any CVC, and any ZIP/postal code.
4. Complete checkout to send a real paid session event to the listener and verify fulfillment. `stripe trigger checkout.session.completed` can verify CLI webhook delivery. When a paid session is fulfilled, the log says `Order fulfilled exactly once`; when Stripe retries or resends the same event ID, the log says `Duplicate Stripe event skipped` and delivery is not called again.
5. For additional cases, use 3D Secure card `4000 0025 0000 3155` and declined card `4000 0000 0000 0002`.

## Scripts

- `npm run start:dev` — watch mode
- `npm run build` — compile the application
- `npm run start:prod` — run `dist/main.js`
- `npm run lint` / `npm run format` / `npm run typecheck` — code quality checks
- `npm test` — Vitest unit tests
- `npm run test:e2e` — Vitest HTTP integration tests

## Source layout

- `src/config/` — Zod environment validation and typed configuration access.
- `src/common/` — shared exception filter, constants, and extension points.
- `src/health/` — Terminus-backed `GET /health` endpoint.
- `src/modules/stripe/` — Checkout Session, webhook verification/handlers, and display-safe session lookup.
- `src/modules/orders/` — order service, delivery placeholder, and swappable in-memory repository.
- `src/app.module.ts`, `src/main.ts` — root module and HTTP bootstrap.
- `test/` — end-to-end HTTP tests.

Run all tests with `npm test` and `npm run test:e2e`.

## Suggested next steps

Replace in-memory order storage with a database, connect a real email/download-delivery provider, configure live keys and a production webhook endpoint, and add refund/dispute fulfillment. Consider Docker and CI after deployment requirements are defined.
