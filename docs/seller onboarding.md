You are a senior full-stack engineer. Add multi-seller onboarding using Stripe Connect to the existing project (Next.js `frontend/`, NestJS `backend/`). The database (Prisma, models `User`, `Seller`, `Product`, `Order`, `ProcessedEvent`) and Clerk authentication with database-owned roles (`BUYER`, `SELLER`, `ADMIN`) already exist. The Stripe module (guest checkout, snapshot webhook, session endpoint) already exists and MUST keep working unchanged.

Do NOT commit. First read `AGENTS.md`, both `package.json` files, existing `config/`, `common/`, `modules/auth`, `modules/stripe`, `modules/users`, the Prisma schema, and frontend `providers/`, `lib/`, `hooks/`, `services/`, `content/`. Follow existing conventions exactly: backend ESM with `.js` import extensions, the single validation approach already chosen, typed config accessor, zod env validation, `@Public()` and `@Roles()` decorators, pino logging with redaction; frontend App Router, TypeScript strict, shadcn/ui, TanStack Query, copy in `content/` (no hardcoded UI strings in components), Server Components by default.

IMPORTANT: Stripe Connect's APIs are changing. Stripe's current marketplace guide uses ACCOUNTS V2 (`stripe.v2.core.accounts`, `stripe.v2.core.accountLinks`) with thin events. Read the CURRENT official docs before coding: the Connect marketplace guide and quickstart, the Accounts v2 docs (account creation, Account Links, Express dashboard access, requirements and capability status), and the thin event docs. Follow the docs for the installed `stripe` SDK version instead of older tutorials or memory. State exactly which SDK version, API version, account configuration and dashboard type you used. If something in this spec conflicts with the current docs, follow the docs and tell me.

## Business rules
- Marketplace model: the PLATFORM is merchant of record, buyers pay the platform, sellers are paid via destination charges (implemented in a LATER task; do NOT implement checkout changes now).
- Sellers use Stripe-hosted onboarding and the Express dashboard. We never collect identity documents or bank details ourselves.
- The database is the source of truth for roles. Becoming a seller creates a `Seller` row and promotes a BUYER to SELLER in ONE transaction. ADMIN users keep ADMIN.
- A seller is "ready to sell" only when Stripe reports they can accept payments AND receive payouts. Never trust any client input for this status.

## BACKEND (`backend/`)

### 1. Prisma
Add what is missing on `Seller` via a new migration (keep it minimal): `lastSyncedAt`, a field to store a short "requirements summary" (for example whether information is currently due or past due, and a `disabledReason` string if Stripe provides one), and make sure `stripeAccountId` is unique and indexed. Do not store anything sensitive. Reuse the existing `OnboardingStatus` enum (`NOT_STARTED`, `PENDING`, `COMPLETE`, `RESTRICTED`).

### 2. Env and config
Add to the zod schema, typed config, and `.env.example` (with comments): `STRIPE_CONNECT_WEBHOOK_SECRET` (thin events destination signing secret, starts with `whsec_`), optional in development and REQUIRED in production. Onboarding return and refresh URLs are derived from `FRONTEND_URL` (do not add separate env vars). If Stripe is not configured in development, seller Stripe routes return 503 ("Stripe is not configured") and nothing crashes.

### 3. Sellers module (`src/modules/sellers/`)
All routes require authentication (global guard) and these roles:
- `POST /sellers` (role BUYER or SELLER): "become a seller". Body `{ displayName }` (3-60 chars, trimmed). Creates the `Seller` row and promotes the user to SELLER in a transaction. Idempotent: if the seller already exists, return it.
- `GET /sellers/me` (SELLER, ADMIN): returns `{ displayName, onboardingStatus, chargesEnabled, payoutsEnabled, requirementsDue (boolean), lastSyncedAt }`. Do NOT return the Stripe account id.
- `POST /sellers/me/onboarding-link` (SELLER): accepts a seller country as a two-letter ISO code; creates the connected account if it does not exist yet, then creates an Account Link for hosted onboarding with `return` and `refresh` URLs pointing to the frontend (`/dashboard/seller/onboarding/return` and `/dashboard/seller/onboarding/refresh`). Returns `{ url }`. Account creation MUST be idempotent and race-safe: use a Stripe idempotency key derived from the seller id AND a database uniqueness guard, so two parallel clicks never create two Stripe accounts. Prefill known data (email, display name) as the docs allow. Store `stripeAccountId` and country before returning.
- `POST /sellers/me/sync` (SELLER): fetches the account's CURRENT state from Stripe and updates the seller (see section 4). Returns the same shape as `GET /sellers/me`. Rate limit it (for example 10 per minute per user).
- `POST /sellers/me/dashboard-link` (SELLER, only when onboarding is not NOT_STARTED): returns `{ url }` to the Stripe Express dashboard using the mechanism the current docs describe for the chosen account setup.
- Apply moderate rate limits to every route above. Add Swagger decorators.
- A `SellersRepository` (Prisma) keeps controllers thin. The Stripe-specific calls live in a `StripeConnectService` (inside the stripe module or sellers module, your choice) that uses the existing injectable Stripe client provider so it can be mocked.

### 4. Status derivation (pure function, heavily unit tested)
Write ONE pure function that takes the fetched Stripe account (shape per the docs) and returns `{ onboardingStatus, chargesEnabled, payoutsEnabled, requirementsDue, disabledReason }`:
- `chargesEnabled` and `payoutsEnabled` come from the account's capability and payout status as the docs define them for the chosen configuration.
- `COMPLETE` when both are true and nothing is currently due.
- `RESTRICTED` when Stripe has disabled or restricted the account, or requirements are past due.
- `PENDING` when an account exists but onboarding is not finished.
- `NOT_STARTED` when no Stripe account exists yet.
Be defensive about missing or unknown fields. Never throw on unexpected shapes; fall back to `PENDING` and log a warning.

### 5. Connect webhook (thin events)
- New public route `POST /stripe/webhook/connect`, separate from the existing snapshot webhook, verified with the SDK's current method for parsing thin event notifications and `STRIPE_CONNECT_WEBHOOK_SECRET`, using the RAW body (already enabled). Bad signature or missing header returns 400. Exclude it from the global throttler.
- Handle the Accounts v2 events relevant to onboarding status: `v2.core.account.updated`, `v2.core.account[requirements].updated`, `v2.core.account[configuration.merchant].capability_status_updated`, `v2.core.account[configuration.recipient].capability_status_updated`, `v2.core.account.closed`. Verify the exact names in the docs.
- Because thin events carry limited data, for EVERY handled event: look up the seller by the related account id, FETCH the account's current state from Stripe, run the status derivation, and update the seller. Never derive state from the event payload alone.
- Unknown account ids (an account that is not ours) are acknowledged with 200 and logged at debug level. Unknown event types are acknowledged with 200.
- Idempotency: reuse the existing `ProcessedEvent` mechanism (atomic insert, unique violation means already processed). Handlers must be safe to run twice. If a handler throws, return 500 so Stripe retries. Do not log payloads or secrets.
- If the current docs say Connect events can ALSO arrive as snapshot events on the existing endpoint (for example `account.updated`), handle that in the existing webhook too, reusing the same sync logic. Tell me what you found.

### 6. Tests (vitest, no real network calls, mock the Stripe provider)
- Unit tests for the status derivation function covering: no account, in progress, complete, restricted, past due, unexpected shape.
- Unit tests for the sellers service: become seller (new, existing, ADMIN keeps role), concurrent onboarding-link calls create exactly ONE Stripe account, sync updates the seller.
- E2E tests: unauthenticated is 401; BUYER calling `/sellers/me` before becoming a seller gets the correct error; a SELLER cannot read another seller's data; Connect webhook rejects a bad signature, accepts a valid one, updates the seller, and ignores a duplicate event id and an unknown account.
- All earlier tests must still pass.

## FRONTEND (`frontend/`)

### 7. Content, services and hooks
- `content/seller.ts` for all seller-area copy (headings, status labels, button labels, helper text, error messages). Add `config/routes.ts` entries for the seller routes.
- `services/sellers.service.ts` and hooks built on TanStack Query with a query key factory: `useSeller()`, `useBecomeSeller()`, `useOnboardingLink()` (mutation: on success `window.location.href = url`), `useSyncSeller()`, `useDashboardLink()` (opens the URL in a new tab safely, `noopener`). Use the existing authenticated API client. Handle 401 and 503 with friendly toasts, no loops.

### 8. Pages and components (protected, under `/dashboard`)
- `app/(dashboard)/dashboard/seller/page.tsx`: the seller overview.
  - If the user is not a seller yet: a "Become a seller" card with a small form (`displayName`, validated with zod, using shadcn components; add `react-hook-form` and `@hookform/resolvers` ONLY if the shadcn form components need them, and explain).
  - If a seller: a status card showing a `Badge` (NOT_STARTED, PENDING, COMPLETE, RESTRICTED), a short explanation of the current state, a checklist-style summary of capabilities (can accept payments, can receive payouts), the last synced time, and the right primary action: "Start onboarding", "Continue onboarding", "Open Stripe dashboard", or "Fix account issues".
  - Skeleton while loading, an error state with retry, and an empty state.
- `app/(dashboard)/dashboard/seller/onboarding/return/page.tsx`: shows a "Checking your account" state, calls the sync endpoint once, then polls (a few attempts with a short delay, then stop) until the status is no longer PENDING or attempts are exhausted. Then shows the result and a button back to the seller overview. If the status is still PENDING, explain that Stripe may need a moment and offer a "Check again" button.
- `app/(dashboard)/dashboard/seller/onboarding/refresh/page.tsx`: the Account Link expired. Automatically request a new onboarding link once and redirect, with a manual retry button on failure.
- Update the dashboard navigation and the navbar: BUYERS see "Sell on LaunchKit" (all labels from content), SELLERS see "Seller dashboard", ADMINS see both. `RoleGate` is UX only; the backend decides.
- Mark all dashboard pages `noindex`. Keyboard accessible, visible focus rings, aria-labels on icon-only buttons, no layout shift, dark and light mode both polished.

## Documentation
Update both READMEs: Stripe Dashboard steps (enable Connect, create a second event destination for connected account events using THIN payloads and the v2 account events listed above, copy its signing secret into `STRIPE_CONNECT_WEBHOOK_SECRET`), how to forward thin events locally with the Stripe CLI (use the exact command from the current CLI docs and say which version you verified), how to test onboarding in test mode with Stripe's test data options, and the seller status lifecycle.

## Quality gates and final output
- TypeScript strict, no `any`, lint and prettier clean. Run build, lint, typecheck, unit and e2e tests on both apps.
- Start both apps and verify: a signed-in BUYER can become a seller; the onboarding link redirects to Stripe's hosted onboarding; after completing test onboarding the return page shows COMPLETE (or tell me honestly what you could not verify without real Stripe access); the guest Stripe checkout and snapshot webhook still work.
- Give me: files created or changed per app, SDK and API versions, the Accounts v2 configuration you chose and why, any deviation from this spec, test results, anything you could not verify, and recommended next steps.
- Do NOT commit.

## Implementation status — 2026-12-15

**Implemented:** Backend and frontend requirements in this document have been implemented, including seller creation and role promotion, Stripe Accounts v2 hosted onboarding and Express dashboard links, persisted status sync, thin Connect webhook handling with deduplication, snapshot `account.updated` sync, seller dashboard/return/refresh pages, navigation, and README updates. The Stripe Node SDK is 23.2.0; checkout and payment webhooks remain on the default API version `2026-11-18.endive`, while Accounts v2 Connect calls use `2026-12-16.endive` per request. Connect accounts request merchant `card_payments` and recipient `stripe_balance.stripe_transfers`; the platform is configured as fees and losses collector. Destination-charge checkout remains the explicitly later task in this document.

Automated checks passed: backend typecheck and lint; backend unit tests (35 passed, 5 skipped); backend e2e tests (24 passed); frontend typecheck and lint.

**Pending before acceptance:**

- Apply the new Prisma migration to the intended development database (`cd backend; npm run db:migrate`).
- Enable Connect in the intended Stripe sandbox, create a separate thin event destination, and configure its signing secret in `backend/.env`.
- Complete the hosted test onboarding with a test Clerk user and verify the actual account capabilities/status on return. This Stripe-hosted flow was not verified during implementation.
- Confirm the requested capabilities and onboarding requirements are valid for the platform’s target country and Stripe account configuration.
- Run both production builds and verify the flow with production domains and webhook destinations before deployment.
