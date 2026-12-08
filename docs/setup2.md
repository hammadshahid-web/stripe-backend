You are a senior backend engineer. The NestJS foundation in `backend/` is already set up (zod-validated config, helmet, strict CORS, throttler, pino logging, global exception filter, `rawBody: true`, health endpoint, vitest, `PLANS` constant in `src/common/constants/plans.constant.ts`). Now implement the Stripe payment module for a digital product landing page.

Work ONLY inside `backend/`. Do NOT modify `frontend/`. Do NOT commit. First read `AGENTS.md`, the existing `config/`, `common/`, `main.ts` and `app.module.ts`, plus the installed Nest version, and follow the project's existing conventions exactly (ESM imports with `.js` extensions, the single validation approach already chosen, typed config accessor, no direct `process.env` reads, `ObserveInstrument` untouched).

## Goal
- `POST /stripe/checkout` with body `{ planId }` creates a Stripe Checkout Session and returns `{ url }`.
- `POST /stripe/webhook` receives Stripe events, verifies the signature, and fulfills orders from the webhook (never from the success redirect).
- Valid plan ids are exactly `basic`, `pro`, `bundle`. The frontend runs on `FRONTEND_URL` and already has `/success` and `/cancel` pages.

## 1. Install
- `stripe` (latest official SDK). Install nothing else unless clearly necessary, and explain any extra package.
- Check the installed SDK's current API: do not use deprecated methods. Pin the API version through the SDK's recommended mechanism and state which version you pinned.

## 2. Structure (feature module under `src/modules/stripe/`)
```
src/modules/stripe/
├── stripe.module.ts
├── stripe.controller.ts
├── stripe.service.ts            # wraps the Stripe SDK (create session, construct event)
├── stripe.provider.ts           # Stripe client provider, injectable, easy to mock in tests
├── dto/
│   └── create-checkout.dto.ts   # validates planId against the PLANS keys
├── webhook/
│   ├── webhook.controller.ts    # may live in stripe.controller.ts if cleaner, your call
│   └── webhook-handlers.ts      # one handler per event type
└── stripe.constants.ts
src/modules/orders/
├── orders.module.ts
├── orders.service.ts            # fulfillment logic (see section 5)
├── orders.repository.ts         # interface + in-memory implementation (temporary)
└── order.types.ts
```

## 3. Checkout endpoint
- Validate `planId` with the project's validation approach. Reject unknown ids with 400 and a clear message. Use `isPlanId()` from the PLANS constant.
- NEVER accept an amount, price or currency from the client. Read name and `amountInCents` from `PLANS` only.
- Create the session with `mode: 'payment'`, one line item using `price_data` (currency `usd`, `unit_amount` from PLANS, `product_data.name` from PLANS), quantity 1.
- Put `planId` in session `metadata` and in `payment_intent_data.metadata`.
- `success_url`: `${FRONTEND_URL}/success?session_id={CHECKOUT_SESSION_ID}`, `cancel_url`: `${FRONTEND_URL}/cancel`.
- Let Stripe collect the customer email. Enable `billing_address_collection: 'auto'`.
- Send an idempotency key per request when it is safe to do so, and set a reasonable Stripe client timeout and `maxNetworkRetries`.
- Return `{ url }` only (fail with a 502-style error if Stripe returns no url). Do not leak Stripe error internals to the client; log the real error server side and return a generic message.
- Apply a STRICTER rate limit on this route than the global default (for example 10 requests per minute per IP) using the existing throttler setup.
- Add Swagger decorators (the project already has Swagger outside production).

## 4. Webhook endpoint
- Route: `POST /stripe/webhook`, returns 200 quickly with `{ received: true }`.
- Verify the signature using `req.rawBody` and the `stripe-signature` header with `STRIPE_WEBHOOK_SECRET`. On failure return 400 and log a warning (never log the payload or the secret). If the raw body or header is missing, return 400.
- Exclude this route from the global throttler (Stripe may burst) and make sure it is not affected by the DTO validation pipe or CORS assumptions.
- Handle these events with a typed switch and a separate handler function each:
  - `checkout.session.completed`: if `payment_status === 'paid'`, fulfill the order. If it is not paid yet (async payment methods), do nothing and wait for the next event.
  - `checkout.session.async_payment_succeeded`: fulfill the order.
  - `checkout.session.async_payment_failed`: log it and mark the order as failed.
  - `payment_intent.payment_failed`: log it.
  - `charge.refunded`: mark the order as refunded.
- Unknown events are acknowledged with 200 and logged at debug level.
- IDEMPOTENCY: Stripe retries and can deliver duplicates. Fulfillment must run at most once per Stripe event id AND per checkout session id. Use the repository to record processed event ids and check before handling. Handlers must be safe to run twice.
- If a handler throws, return 500 so Stripe retries, and log the error with the event id and type. Do not swallow errors.

## 5. Orders and fulfillment (temporary storage, clean boundaries)
There is no database yet. Implement an `OrdersRepository` INTERFACE with an in-memory implementation behind a DI token, so a real database (Postgres + Prisma or TypeORM) can replace it later without touching the services.
- Order fields: `id` (checkout session id), `planId`, `customerEmail`, `amountTotal`, `currency`, `status` (`paid | failed | refunded`), `paymentIntentId`, `createdAt`.
- `OrdersService.fulfill(session)` stores the order and then calls a `DeliveryService` stub that only LOGS "would send download email to <email> for plan <planId>" (no real email provider yet). Keep this stub clearly marked as a placeholder with a TODO.
- Add a clear comment at the top of the in-memory repository: data is lost on restart, replace before production.
- Do NOT expose any endpoint that lists orders.

## 6. Success page support
Add `GET /stripe/session/:sessionId` that retrieves the Checkout Session from Stripe and returns ONLY non-sensitive display data: `{ status, paymentStatus, planId, customerEmail }` (mask nothing sensitive that the customer did not already enter, never return the client secret or payment details). Validate the id format (it must start with `cs_`). Apply a moderate rate limit. This will be used by the frontend success page later.

## 7. Config and env
- Use the existing typed config accessor for `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `FRONTEND_URL`. They are optional in development and required in production per the existing env schema. If a Stripe route is called while the key is missing in development, return a clear 503 ("Stripe is not configured") instead of crashing, and log a warning once at startup.
- Update `.env.example` with comments on where to find each value.

## 8. Tests (vitest, no real network calls)
Mock the Stripe client through its provider. Add:
- Unit: checkout service builds the session from PLANS (correct amount, metadata, urls) and rejects unknown plan ids.
- Unit: webhook handler fulfills once for a paid `checkout.session.completed`, does nothing for unpaid, and ignores a duplicate event id.
- E2E: `POST /stripe/checkout` returns 400 for a missing or invalid `planId` and `{ url }` for a valid one (mocked Stripe).
- E2E: `POST /stripe/webhook` returns 400 for a bad signature and 200 for a valid signed payload. Generate the test signature with the Stripe SDK's test helper for signing payloads, so signature verification is actually exercised.
- E2E: the checkout route is rate limited after the configured number of requests.
- Make sure ALL earlier tests still pass.

## 9. Documentation
Add a "Stripe" section to `backend/README.md` covering: required env vars, the endpoints with example requests and responses, and a step by step local testing guide using the Stripe CLI:
1. `stripe login`
2. `stripe listen --forward-to localhost:3000/stripe/webhook` (copy the printed `whsec_...` into `STRIPE_WEBHOOK_SECRET`, restart the backend)
3. Test card `4242 4242 4242 4242`, any future expiry, any CVC and ZIP
4. `stripe trigger checkout.session.completed` and how to read the logs to confirm fulfillment happened exactly once
5. A note on 3D Secure test card `4000 0025 0000 3155` and the declined card `4000 0000 0000 0002`

## 10. Quality gates and final output
- TypeScript strict, no `any`, no unused code, no secrets in logs (check redaction covers `stripe-signature`).
- `npm run build`, `npm run lint`, `npm run typecheck`, `npm test`, `npm run test:e2e` must all pass.
- Start the dev server and confirm `GET /health` still works and `POST /stripe/checkout` with `{ "planId": "pro" }` behaves correctly (a real URL if a valid test key is present, otherwise the clear 503).
- When done, give me:
  1. The list of files created or changed.
  2. The Stripe SDK version and the API version you pinned.
  3. Any deviation from this spec and why.
  4. Results of build, lint, typecheck and tests.
  5. What remains before production (database, real email delivery, live keys, live webhook endpoint, refund and dispute handling).
- Do NOT commit. Do NOT modify `frontend/`.