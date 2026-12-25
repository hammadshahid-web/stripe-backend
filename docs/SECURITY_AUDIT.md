# Security and Privacy Audit

Audit scope: backend and frontend at the current working tree. Re-audit after dependency updates or changes to payment, auth, storage, or deployment configuration.

## Findings and status

| ID | Severity | Location | Finding / evidence | Status |
| --- | --- | --- | --- | --- |
| S-01 | High | `backend/src/modules/auth/guards/clerk-auth.guard.ts`, all controller modules | Authenticated routes use Clerk token verification and role metadata; role guard denies missing identity. Object ownership is checked for seller products/orders and buyer orders. Public Stripe session status is capability-based by Checkout Session ID. | Fixed/verified in code review; session ID remains sensitive and should not be logged or shared. |
| S-02 | High | `backend/src/modules/products/products.service.ts`, `orders-operations.service.ts`, `downloads.service.ts` | IDOR checks bind product operations to seller ID, seller order queries to seller ID, buyer order reads/resends to buyer ID, and download redemption to a hash-only token lookup. | Fixed/verified in code review. |
| S-03 | High | `backend/src/app.setup.ts`, route DTOs | Global `ValidationPipe` uses `whitelist`, `forbidNonWhitelisted`, and transform. DTOs constrain products, uploads, refunds, reports and suspensions. | Fixed; request bodies have explicit 256 KB normal JSON and 1 MB webhook limits. |
| S-04 | Medium | `backend/src/common/filters/all-exceptions.filter.ts`, Stripe/Clerk controllers | API exceptions return sanitized messages; webhook handlers return generic failures. Raw SDK errors are no longer logged by the touched webhook/payment failure paths. | Fixed for reviewed paths. Continue using error names/codes only in new log paths. |
| S-05 | High | `backend/src/app.module.ts`, `common/logging/redaction.ts`, `modules/email/email.service.ts` | Request URLs omit query strings; redaction covers auth, webhook, Clerk, Stripe, download and signed URL fields. Development email fallback logs subject only. A unit test checks representative secrets. | Fixed; explicit application log sites were also reviewed for raw token/URL/error logging. |
| S-06 | Medium | `backend/src/app.setup.ts`, `config/env.schema.ts` | CORS allows only `FRONTEND_URL`; Helmet is enabled; Express powered-by is disabled. `TRUST_PROXY` and `REQUEST_TIMEOUT_MS` are validated environment settings. | Fixed. Set `TRUST_PROXY` only to the actual trusted proxy hop/IP configuration in deployment. |
| S-07 | Medium | `backend/src/modules/*/*.controller.ts` | Checkout, catalog, upload, download redemption, resend, account rights and admin operations have route-specific limits. Failed token redemption adds per-IP exponential delay after repeated failures. | Fixed in this process. The built-in throttler and slowdown maps are per-process; multi-instance deployments should use shared Redis-backed throttling/abuse state. |
| S-08 | High | Stripe and Clerk webhook controllers/services | Stripe and Connect signature verification uses raw bytes and SDK timestamp tolerance; Clerk uses Svix verification. Stripe event processing is idempotent, Connect event claims are persisted. | Fixed; body-parser retains raw body and limits webhook bodies to 1 MB. |
| S-09 | High | `frontend/next.config.ts` | Security headers include no-sniff, referrer controls, permissions restrictions and frame denial. CSP is a strict allowlist in **report-only** mode, including configured API/assets, Clerk and Stripe origins. | Partially fixed. Kept report-only because this environment cannot verify every Clerk sign-in, Stripe checkout, image and Next inline-script flow. Do not enforce until browser reports are reviewed; Next's installed guidance says nonces require dynamic rendering. |
| S-10 | Medium | Frontend render paths, `app/(marketing)/products/[slug]/page.tsx` | Product/seller strings render as React text. JSON-LD is serialized and `<` escaped before `dangerouslySetInnerHTML`; no user HTML path was found. | Fixed/verified in code review. |
| S-11 | Medium | `frontend/lib/env.ts`, frontend environment files | Client-exposed values are limited to API/site/assets origins, Clerk publishable configuration, and route strings. No secret key is named `NEXT_PUBLIC_*` in the checked source. | Fixed/verified by source scan. Local `.env` files exist and were not printed/read for values. Git history scan could not run because this workspace copy has no `.git` directory. |
| S-12 | Medium | `backend/src/modules/audit`, `prisma/schema.prisma` | Persisted audit records cover role changes, product decisions, refunds, review clears, manual jobs, export/deletion and seller suspension. ADMIN can query a paginated, filtered audit endpoint. | Implemented; migration is present but not applied. |
| P-01 | Medium | `GET /users/me/export` | Signed-in export includes own profile, buyer orders, seller profile and products only; storage/Stripe secrets and other users' rows are excluded. | Implemented and rate-limited/audited. |
| P-02 | High | `DELETE /users/me`, `UserDeletionService` | Deletion checks open disputes and pending Stripe payouts, queues idempotent work, deletes Clerk identity, anonymizes buyer order identity while retaining financial fields, archives published seller products, anonymizes reporter identity and writes an audit row. | Implemented; requires workers/jobs enabled and migration applied. Payout check currently queries Stripe's pending payout status; validate deployment-specific payout states. |
| P-03 | Low | `frontend/content/legal.ts` | Privacy copy describes actual providers, retained financial records, deletion/export, and lack of analytics/non-essential tracking cookies. `next-themes` stores a local theme preference in browser storage. | Updated. Legal copy still needs jurisdiction-specific review before launch. |
| A-01 | Medium | Product reports endpoints/UI and schema | Public optional-auth reports validate a small reason enum and bounded details, persist status, are rate-limited, and can be reviewed/actioned/dismissed by ADMIN. Unpublish action attempts seller email notification. | Implemented; notification delivery depends on configured mail provider. |
| A-02 | High | Admin seller endpoints, checkout | Admin suspension requires reason, unpublishes live products, blocks checkout with 409, and leaves existing order/download code paths intact. | Implemented. Unsuspension does not republish products automatically. |
| A-03 | High | Product upload completion / ClamAV | Existing size, MIME, key-prefix and magic-byte checks run before optional `FileScanner`. ClamAV uses clamd TCP INSTREAM; no-op is default; configured fail-open/closed behavior is available. | Implemented. Production recommendation: enable and monitor ClamAV with fail-closed policy, then verify scanner capacity/timeouts. |
| A-04 | High | `backend/src/modules/storage/storage.service.ts`, product upload flow | Cover upload POST policies grant `public-read` only to keys under `covers/`; uploaded image signatures are checked before recording. Product file POST policies omit public ACL and files remain private. | Implemented and checked against the local listing: anonymous cover HEAD returned 200; its product file HEAD returned 403. |
| D-01 | High | `backend/package-lock.json`, Prisma CLI dependency tree | After applying npm's non-major fixes and removing the unused `@nestjs/mau` development tool (not referenced in project source/config), registry audit reports 4 high findings and 0 low/moderate/critical. Findings are Prisma 7 CLI dependency advisories through `@prisma/config`, `effect`, and `mysql2`; npm offers Prisma 8.0.1 as the fix, which is a major upgrade. | Open dependency risk. Prisma 8 was not applied because it is a major ORM/toolchain upgrade requiring a separate compatibility and migration review. Re-run `npm audit` after that upgrade. |
| D-02 | Low | `frontend/package-lock.json` | Registry audit reports 0 vulnerabilities in the frontend dependency tree. | Verified with `npm audit`. |

## Route authorization and ownership review

| Route(s) | Access | Ownership / protection |
| --- | --- | --- |
| `GET /`, `GET /health` | Public | Health exposes service state only. |
| `POST /stripe/checkout` | Public, legacy plan flow | Plan IDs are allowlisted; throttled and idempotent. |
| `GET /stripe/session/:sessionId` | Public capability lookup | Requires `cs_` prefix; response email is masked; request ID is not logged. Treat session ID as private. |
| `POST /checkout` | Optional Clerk auth | Product must be published, seller enabled and not suspended; own-product check; idempotency and limit. |
| `POST /stripe/webhook`, `/stripe/webhook/connect` | Public signed webhook | Raw-body signature verification, timestamp tolerance, event idempotency, bounded body. |
| `POST /webhooks/clerk` | Public signed webhook | Svix signature/timestamp validation, bounded raw body. |
| `POST /sellers` | Buyer/Seller/Admin | Creates/returns only current user's seller profile. |
| `GET /sellers/me`, seller onboarding/sync/dashboard routes | Seller/Admin where declared | Service resolves seller by current user ID; no caller-provided seller ID. |
| `/products` create/mine/read/update/delete/upload/submit/withdraw | Seller/Admin | Seller product lookup is constrained by current seller ID; Admin is explicit exception. Upload keys require seller/product prefix. |
| `GET /catalog/products`, `GET /catalog/products/:slug` | Public | Only published listing fields; no storage keys. |
| `POST /catalog/products/:id/report` | Public, optional auth | Published product lookup; validated body and throttle. |
| `/admin/products`, `/admin/product-reports`, `/admin/sellers`, `/admin/orders`, `/admin/audit-logs`, `/admin/jobs` | Admin | Role guard on controller; IDs are resolved by backend and action state is checked. |
| `GET /orders/mine`, `POST /orders/:id/resend` | Buyer/Seller/Admin role / signed in | Buyer queries and resend require current buyer ID. |
| `GET /sellers/me/orders*`, stats | Seller | Queries are bound to current user's seller ID. |
| `POST /downloads/redeem`, `/downloads/resend` | Public | Opaque token is SHA-256 stored; eligibility checks and rate controls. Resend response is non-enumerating. |
| `GET /users/me`, `/users/me/export`, `DELETE /users/me` | Signed in | All data queries use authenticated current user ID. |
| `PATCH /users/:id/role` | Admin | Explicit role DTO and self-demotion protection. |

## Environment and operating notes

- New optional settings: `TRUST_PROXY=false`, `REQUEST_TIMEOUT_MS=120000`, `STRIPE_WEBHOOK_TOLERANCE_SECONDS=300`, `CLAMAV_ENABLED=false`, `CLAMAV_HOST=127.0.0.1`, `CLAMAV_PORT=3310`, `CLAMAV_FAIL_CLOSED=true`.
- Apply the new Prisma migration with `cd backend; npm run db:deploy` after reviewing the SQL and backing up production data. This task did not apply migrations to a database.
- Installed versions inspected: Next.js 16.5.0, `@clerk/nextjs` 7.12.3 range, `@clerk/backend` 3.36.2 range, NestJS 12.0.1 range, Stripe 23.2.0 range, Prisma 7.10.1 range.
- Backend non-major audit fixes were applied and the unused `@nestjs/mau` dev tool was removed. The remaining four high findings are in the Prisma 7 CLI dependency tree; remediation requires a reviewed Prisma 8 major upgrade.
- No new package was added.
- Frontend component tests are not set up for this repository; current frontend Vitest suite remains the available verification. CSP behavior still needs manual browser validation after deployment configuration is known.
