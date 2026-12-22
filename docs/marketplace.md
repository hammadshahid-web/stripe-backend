You are a senior backend engineer. Turn the existing guest checkout into a marketplace checkout in `backend/`: buyers purchase a seller's PUBLISHED product, the platform collects the payment (destination charge), keeps a commission as an application fee, the seller receives the rest, and the buyer gets a secure, limited download of the private file.

Work ONLY inside `backend/`. Do NOT modify `frontend/` in this task. Do NOT commit. First read `AGENTS.md`, `package.json`, `config/`, `common/`, `modules/auth`, `modules/stripe`, `modules/sellers`, `modules/products`, `modules/storage`, `modules/orders`, and the Prisma schema. Follow the existing conventions exactly: ESM with `.js` import extensions, the single validation approach already chosen, typed config accessor (no direct `process.env`), zod env validation, `@Public()` and `@Roles()` decorators, pino logging with redaction, vitest, the existing Stripe client provider (mockable), the atomic `ProcessedEvent` idempotency mechanism, and `ObserveInstrument` untouched.

IMPORTANT: Read the CURRENT Stripe docs for the installed `stripe` SDK before coding: Checkout with destination charges (application fee and transfer destination inside the payment intent data), how refunds interact with destination charges, and which Connect options are required for the chosen connected account setup (Accounts v2). Follow the docs over memory. The platform is the merchant of record in this marketplace, so do NOT set `on_behalf_of` unless the docs require it for this setup; tell me what you chose and why.

## Business rules
- Only PUBLISHED products can be bought. The seller must exist and have `chargesEnabled = true`.
- Price comes from the DATABASE only. Never accept an amount, price, currency, fee or seller id from the client.
- Commission: `PLATFORM_FEE_PERCENT` (default 15) with `PLATFORM_FEE_MIN_CENTS` (default 50), rounded to whole cents, and never more than the price. Seller amount is price minus fee.
- Fulfillment happens ONLY from verified webhooks, never from the success redirect.
- Guests can buy (email collected by Stripe Checkout). If the buyer is signed in, link the order to their user.

## 1. Config and env
Add to the zod schema, typed config and `.env.example` (with comments): `PLATFORM_FEE_PERCENT` (0-50), `PLATFORM_FEE_MIN_CENTS`, `DOWNLOAD_MAX_COUNT` (default 5), `DOWNLOAD_LINK_TTL_HOURS` (default 168), `DOWNLOAD_SIGNED_URL_TTL_SECONDS` (default 60), `RESEND_API_KEY` (optional in development, REQUIRED in production), `EMAIL_FROM` (REQUIRED when `RESEND_API_KEY` is set), `ENABLE_LEGACY_PLAN_CHECKOUT` (default true in development, false in production).

## 2. Prisma migration
Extend the schema (new migration, minimal and justified):
- `Order`: add `buyerUserId?` (relation to User), `productTitle` and `priceInCents` snapshots (copied at purchase time so later edits never change history), `platformFee` and `sellerAmount` (make them required for marketplace orders), `transferId?`, `refundedAmount` (default 0), `needsReview` (bool, default false, set when an anomaly is detected), and extend `OrderStatus` with `PARTIALLY_REFUNDED` and `DISPUTED`. Keep legacy plan-based orders valid (`planId` stays nullable and product fields stay nullable for those rows).
- `Download`: store a HASH of the token (`tokenHash`, SHA-256, unique) instead of the raw token. Keep `expiresAt`, `downloadCount`, `maxDownloads`. Add an index on `orderId`.
Indexes for `(buyerUserId)`, `(sellerId, createdAt)`, `(customerEmail)`.

## 3. Optional authentication
Add an `@OptionalAuth()` mechanism (decorator plus guard behavior): on a public route, if a valid Clerk bearer token is present, populate the current user; if it is missing or invalid, continue as a guest without error. Never throw from it. Use it on checkout only.

## 4. Checkout (`POST /checkout`, `@Public()` + optional auth)
- Body `{ productId }` validated with the project's approach.
- Load the product and seller. Return 404 for unknown or non-PUBLISHED products, 409 if the seller cannot accept payments, 400 if the signed-in user is the seller of this product (you cannot buy your own product).
- Compute the fee with ONE pure function `computePlatformFee(priceInCents, config)` returning `{ platformFee, sellerAmount }`.
- Create a Checkout Session: `mode: 'payment'`, one line item with `price_data` (currency from the product, `unit_amount` from the DB, `product_data.name` from the DB), quantity 1 (digital product, no quantity selector), `payment_intent_data` with `application_fee_amount` and the transfer destination (the seller's connected account id) per the current docs, `metadata` (and the same metadata on the payment intent) containing `productId`, `sellerId`, `priceInCents`, `platformFee`, `buyerUserId` if signed in. `customer_email` prefilled only for signed-in buyers. `expires_at` about 30 minutes. `success_url` `${FRONTEND_URL}/success?session_id={CHECKOUT_SESSION_ID}`, `cancel_url` `${FRONTEND_URL}/products/${slug}`.
- Return `{ url }`. Generic client errors, real errors logged. Strict rate limit (reuse the existing checkout limit).
- Keep the legacy `POST /stripe/checkout` (`planId`) working ONLY when `ENABLE_LEGACY_PLAN_CHECKOUT` is true; otherwise it returns 404. Mark it deprecated in Swagger and in a code comment.

## 5. Webhook fulfillment (extend the existing snapshot webhook handlers)
Handle `checkout.session.completed` (and `checkout.session.async_payment_succeeded`) for marketplace sessions (those with `productId` metadata); legacy plan sessions keep their old behavior. Paid sessions only.
In ONE database transaction, together with the atomic `ProcessedEvent` insert:
- Upsert the order keyed on `checkoutSessionId` with the snapshot fields from the DATABASE product and the session metadata.
- Defensive checks: confirm `session.amount_total` equals the expected price and that the metadata fee matches the recomputed fee. On any mismatch still record the order, set `needsReview = true`, and log an error (do not silently fail a real payment).
- Create the `Download` row (hashed token, expiry, max downloads) as part of the transaction.
After the transaction commits, run delivery (section 7). Delivery must be idempotent through `Order.deliveredAt`. Because only the HASH of the token is stored, a retry after a failed email must generate a NEW token (replace the hash) and resend; this is safe because nobody holds the old link until delivery succeeds. If delivery throws, return 500 so Stripe retries.
Also handle: `checkout.session.expired` (log only), `charge.refunded` (set `REFUNDED` or `PARTIALLY_REFUNDED` from the refunded amount, update `refundedAmount`, and when FULLY refunded revoke downloads by setting the link expiry to now; make it idempotent and order-safe if it arrives before the order exists by retrying through a 500 rather than dropping it).

## 6. Secure downloads (`src/modules/downloads/`)
- Raw tokens: 32 random bytes, base64url. Never store or log the raw token. Compare by hash.
- `POST /downloads/redeem` (`@Public()`, body `{ token }`, strict rate limit): look up by hash and enforce, ATOMICALLY and race-safe (a single conditional `updateMany`, not read-then-write): link not expired, `downloadCount < maxDownloads`, order status `PAID` (not refunded, disputed, or needing manual review). On success return `{ url, fileName }` where `url` is a short-lived presigned GET to the private object with `ResponseContentDisposition: attachment` and a sanitized file name (extend the storage service for this). Return distinct but safe error codes for invalid, expired, limit reached, and unavailable (refunded or disputed). This is a POST on purpose: email security scanners pre-fetch GET links and would burn the download count.
- `POST /downloads/resend` (`@Public()`, body `{ email }`, very strict rate limit per IP and per email): ALWAYS respond 200 with the same generic message to avoid email enumeration. If PAID orders exist for that email, generate fresh tokens and email the links. Never reveal whether the email exists.
- `POST /orders/:id/resend` for the signed-in buyer who owns the order (generates a fresh link and emails it).
- If an order's product has no file (should not happen), mark `needsReview` and log an error.

## 7. Email (`src/modules/email/`)
- An `EmailService` interface with a Resend implementation (official SDK; explain the package) and a development fallback that, when `RESEND_API_KEY` is absent, logs the email (subject and the download link at DEBUG level only, never in production) instead of sending.
- Templates as small typed functions returning HTML and plain text: purchase receipt with the product title, amount, order id, and the download link with expiry and download-limit information. Escape ALL dynamic values to prevent HTML injection. Keep styling simple and robust.
- `DeliveryService` replaces the old stub: generates the token, builds the link `${FRONTEND_URL}/download/${token}`, sends the email, then sets `deliveredAt`.
- Never log full email addresses at info level.

## 8. Session endpoint update
Update `GET /stripe/session/:sessionId` to return for marketplace sessions `{ status, paymentStatus, orderStatus, productTitle, customerEmail masked (for example j***@example.com) }`. Never return download links or tokens. Legacy sessions keep their previous shape. Add the new field without breaking old callers.

## 9. Tests (vitest, no real network calls)
- Unit: `computePlatformFee` (rounding, minimum fee, fee never above price, boundary prices), token generation and hashing, email template escaping, download eligibility rules.
- Unit or integration: checkout builds the exact Stripe session (price from DB, fee, destination, metadata) and rejects: unknown product, unpublished product, seller not ready, own product, tampered body fields ignored.
- Integration with the real test database when `DATABASE_URL_TEST` is set: fulfillment creates exactly ONE order and ONE download for duplicate and concurrent events; amount mismatch sets `needsReview`; delivery retry generates a new token and sends once successfully; concurrent redeem calls never exceed `maxDownloads` (use `Promise.all` with more attempts than the limit); refunded and disputed orders cannot redeem; expired links fail; `charge.refunded` partial and full.
- E2E: `POST /checkout` (guest and signed in), redeem and resend endpoints including the generic resend response, rate limits, webhook signature failures.
- All earlier tests must still pass.

## 10. Documentation
Update `backend/README.md`: the marketplace payment flow diagram (text), fee configuration with a worked example, the webhook events handled, the download security design (hashed tokens, POST redeem, signed URLs, atomic limits), the email setup (Resend, domain verification, development fallback), a Stripe CLI test guide (snapshot webhook plus the thin-event forwarding from the previous task), and test card numbers.

## 11. Quality gates and final output
- TypeScript strict, no `any`, lint and prettier clean. Run build, lint, typecheck, unit and e2e tests. Start the dev server and, as far as possible without real credentials, verify checkout creation and the redeem flow; state clearly what you could not verify.
- Give me: files created or changed, SDK versions, the exact Connect parameters you used and why, any deviation from this spec, test results, and recommended next steps.
- Do NOT commit. Do NOT modify `frontend/`.