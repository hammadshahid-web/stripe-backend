You are a senior engineer focused on quality. Add automated end-to-end tests, continuous integration and developer-experience tooling to the monorepo (`frontend/` Next.js, `backend/` NestJS). Feature work is complete; do not change product behavior except for small, necessary testability hooks, and list each one.

Do NOT commit. First read `AGENTS.md`, both `package.json` files, existing test setups (backend vitest unit, integration and e2e; frontend lint and typecheck), config and env validation. Use the latest stable versions of tools and follow their CURRENT docs (Playwright, GitHub Actions, Clerk's testing guidance, Stripe testing docs). State versions used.

## 1. Test strategy document

Create `docs/TESTING.md`: the test pyramid for this project, what is covered where, how to run each suite locally, and what is deliberately NOT automated (for example the real Stripe-hosted Checkout page UI and real Clerk hosted flows, because third-party hosted pages are brittle and not ours to test).

## 2. Frontend tests

- Add Vitest with React Testing Library for components and hooks (jsdom, path aliases, no network). Cover: `lib/money.ts`, the typography and shared components that have logic, `BuyButton` (loading state, only the clicked button spins, error toast), `FileUploader` state machine (validation, progress, error, cancel, retry) with a mocked XMLHttpRequest, the status badges, and key forms (validation messages). Mock TanStack Query with a test provider.
- Coverage thresholds that are realistic (set them from the measured baseline and do not game them).

## 3. End-to-end tests with Playwright (root `e2e/` workspace or `frontend/e2e`, your call)

- Run against locally started frontend and backend with a clean test database (Prisma migrate and a deterministic seed script `prisma/seed.e2e.ts` that creates: one admin, one seller with COMPLETE onboarding and a published product with a tiny real zip in a local storage stub, one buyer).
- Do NOT automate Stripe's hosted Checkout UI or Clerk's hosted UI. Instead provide TEST SEAMS that are impossible to enable in production: when `E2E_MODE=true` AND `NODE_ENV` is not production, (a) the backend uses a fake Stripe client implementation that returns a deterministic checkout URL pointing to a local fake checkout page, and exposes a test-only endpoint that simulates a SIGNED webhook through the real webhook code path (generate the signature with the Stripe SDK helper), (b) storage uses a local filesystem implementation of the storage interface, (c) emails are captured in memory and readable through a test-only endpoint, (d) authentication uses Clerk's official testing tokens or helpers for Playwright (follow the current Clerk testing docs; if they require specific keys, document them). Fail fast at boot if `E2E_MODE` is set with `NODE_ENV=production`. Add a unit test proving this guard.
- Scenarios (each independent, using fixtures that reset data):
  1. Guest browses the catalog, searches, opens a product page.
  2. Guest buys: fake checkout, simulated webhook, success page reaches paid state, email captured, download page redeems once, limit behavior after the maximum downloads.
  3. Buyer signed in sees the purchase, resends the link.
  4. Becoming a seller creates the seller state (Stripe parts faked).
  5. Seller creates a product, uploads a file (local storage seam), submits for review.
  6. Admin approves, the product appears in the public catalog, admin refunds an order, the download is blocked.
  7. Authorization: a buyer cannot open seller or admin pages, a seller cannot read another seller's product (404).
  8. Basic accessibility check with `@axe-core/playwright` on the landing page, catalog, product, success and dashboard pages (fail on serious and critical violations, document known exceptions).
- Retry and trace settings suitable for CI (retries 1, trace on first retry, HTML report artifact), parallelism safe with isolated data.

## 4. CI with GitHub Actions (`.github/workflows/`)

- `ci.yml` on pull requests and pushes to the main branch, with concurrency cancel-in-progress, least-privilege `permissions`, dependency caching, and a PostgreSQL service container:
  - backend: install, `prisma generate`, lint, typecheck, unit tests, migrate against the service database, integration and e2e tests, build.
  - frontend: install, lint, typecheck, unit tests with coverage, build with dummy public env values.
  - e2e: start both apps in E2E mode, run Playwright, upload the report and traces on failure.
  - a migrations check job that fails if the Prisma schema has changes without a migration (use Prisma's diff tooling per current docs).
  - `npm audit --omit=dev --audit-level=high` as a reporting step (not blocking at first, say how to make it blocking).
- `codeql.yml` (JavaScript and TypeScript) on schedule and on PRs.
- `dependabot.yml` for both apps and GitHub Actions, weekly, grouped minor and patch updates.
- Pin third-party actions to full commit SHAs or explain why version tags are used, and note that you cannot verify SHAs offline if so.

## 5. Developer experience

- Root `package.json` with npm workspaces ONLY if it does not disrupt the existing two independent apps; otherwise keep them independent and add a root `Makefile` or scripts file with commands: `setup`, `dev`, `test`, `lint`, `e2e`, `db:reset`. Explain your choice.
- Husky, lint-staged and commitlint (conventional commits): pre-commit runs lint-staged (format and lint changed files), pre-push runs typecheck. Hooks must work on Windows PowerShell and Git Bash.
- `docker-compose.dev.yml` at the root bringing up Postgres, and optionally a local S3-compatible store (MinIO) and a local mail catcher (Mailpit); the app must still work without them. Document it.
- `.editorconfig`, a PR template, an issue template, and `CODEOWNERS` placeholder.

## 6. Final checks and output

Run every suite locally (unit, integration, e2e, lint, typecheck, build for both apps) and report results. If Playwright browsers or services are not available in your environment, say exactly what you could not run. Give me: files created, tool versions, test counts and coverage, the E2E seams and how they are guarded against production use, deviations, flaky-test risks you noticed, and recommended next steps. Do NOT commit.
