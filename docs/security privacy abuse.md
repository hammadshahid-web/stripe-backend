You are a senior application security engineer and full-stack developer. Harden the marketplace (Next.js `frontend/`, NestJS `backend/`) and add the privacy and abuse-handling features a marketplace needs. Everything functional exists already (auth, Connect, products, checkout, orders, downloads, jobs).

Do NOT commit. First read `AGENTS.md`, both `package.json` files, `main.ts`, `config/`, `common/`, all modules, the Prisma schema, and the frontend `next.config`, middleware or proxy file, `providers/`, `lib/`, `content/`. Follow existing conventions exactly. Do not weaken any existing protection. Where a library has a CURRENT recommended setup (for example Content-Security-Policy with Next.js nonces and Clerk), read its official docs for the installed version first and follow them; state the versions used.

## PART 1: Security audit and hardening
First perform a written audit and save it as `docs/SECURITY_AUDIT.md`: list each finding with severity, location and status (fixed in this task, or recommended). Check at least: authorization on EVERY route (a table of route, public or role, ownership check), IDOR risks, mass assignment, validation gaps, error leakage, log redaction (tokens, signatures, emails, Authorization headers, presigned URLs), CORS, rate limits per route class, webhook endpoints (signature, replay window, body size limits), open redirects, SSRF, file upload risks, secrets in the repository (scan git history of the working tree and `.env*` handling), dependency vulnerabilities (`npm audit` for both apps; fix what is safe, document the rest).

Then fix everything reasonable:
### Backend
- Request body size limits (small for JSON, correct larger limit only for webhooks as needed), request timeouts, and `trust proxy` configured through an env var with documentation (needed for correct IPs behind a proxy).
- Strict, per-route-class rate limits (auth-ish, checkout, redeem, resend, admin, uploads), and a lockout-style slowdown on repeated failed token redemptions per IP.
- Webhook replay protection: reject Stripe events whose timestamp tolerance is exceeded (use the SDK's tolerance option) and keep idempotency.
- Security-relevant response headers review (helmet config reviewed, no `X-Powered-By`).
- Make log redaction cover presigned URLs, download tokens, Clerk tokens and Stripe objects. Add a unit test that proves secrets never appear in logs.
- A persisted `AuditLog` table (Prisma migration) written by a small `AuditService`: actor user id, action, entity type and id, metadata (JSON, no secrets), IP, timestamp. Replace the existing pino-only audit lines for: role changes, product approve, reject and unpublish, refunds, clear-review, seller suspension, manual job runs, account deletion. `GET /admin/audit-logs` (ADMIN, paginated, filters).
### Frontend
- Security headers and a strict Content-Security-Policy compatible with Clerk, Stripe redirect, `next/image` hosts and fonts (use nonces if the installed Next.js supports it cleanly, otherwise the strictest workable policy; start in report-only mode for the CSP and then enforce it if you can verify nothing breaks; say what you verified). Add `Referrer-Policy: strict-origin-when-cross-origin` (and `no-referrer` on `/download/*`), `X-Content-Type-Options`, `Permissions-Policy`, frame protection.
- Make sure no secret environment variable can reach the client bundle (audit `NEXT_PUBLIC_*`).
- Sanitize any user-generated text rendering paths (product titles, descriptions, seller names). Confirm no `dangerouslySetInnerHTML` with user data.

## PART 2: Privacy and data rights
- Backend: `GET /users/me/export` (signed-in): returns the user's data as JSON (profile, orders they made, seller profile and products if any, excluding other people's data and secrets) and is rate limited and audit-logged.
- Backend: `DELETE /users/me` (signed-in): account deletion with these rules: blocked while the user has pending payouts or an open dispute (explain); orders are retained but ANONYMIZED where the law allows financial record keeping (replace the email with a hash or placeholder, keep amounts and dates); a seller's published products are unpublished and archived; delete the user in Clerk through the backend SDK; all steps idempotent and audit-logged. Implement through a job so a partial failure can be retried.
- Frontend: `/dashboard/account` page with "Download my data" and "Delete my account" (alert dialog with typed confirmation and clear consequences). All copy in `content/`.
- Consent: a minimal cookie and analytics consent banner ONLY if the app uses non-essential cookies or analytics (check; if none are used, do not add a banner and state that). If analytics are added later, gate them behind consent. Update the privacy page template to match what the app actually stores.

## PART 3: Abuse handling for a marketplace
- Reporting: `POST /catalog/products/:id/report` (`@Public()`, strict rate limit, optional auth) with `{ reason (enum: copyright, malware, scam, prohibited, other), details (max 1000), contactEmail? }`, stored in a `ProductReport` table (migration), status OPEN, REVIEWED, ACTIONED, DISMISSED. Admin endpoints to list, filter and resolve reports; resolving can unpublish the product and notify the seller by email through the existing email service.
- Frontend: a "Report this product" dialog on the product page (accessible, validated) and an admin reports page `/dashboard/admin/reports`.
- Seller suspension: `POST /admin/sellers/:id/suspend` and `/unsuspend` (reason required). Suspension unpublishes all their products, blocks new checkouts for them (409 from checkout), keeps existing orders and downloads working for buyers. Audit-logged. Add a minimal admin sellers list page.
- Malware scanning hook: define a `FileScanner` interface called during `upload-complete` after the magic-number check. Provide a no-op implementation and an OPTIONAL ClamAV implementation (clamd over TCP) enabled by env. Document it as a recommended production control, and fail closed or open according to an env flag. Do not require ClamAV to run locally.

## Tests
Backend: log redaction test, audit log written for each action, export contains no foreign data (IDOR test), deletion anonymizes orders and is idempotent, suspension blocks checkout but not existing downloads, report flow and rate limit, webhook replay rejection, body size limits. Frontend: component tests only if a test setup exists; otherwise verify manually and say so. All earlier tests must pass.

## Quality gates and final output
Build, lint, typecheck and all tests pass on both apps. Give me: `docs/SECURITY_AUDIT.md` summary of findings, files changed per app, new packages with versions, decisions and deviations, test results, what you could not verify (for example CSP behavior with every Clerk flow), and recommended next steps. Do NOT commit.