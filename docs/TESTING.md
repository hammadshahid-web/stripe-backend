# Automated testing and CI

The backend and frontend remain separate GitHub repositories. Shared browser-test orchestration and cross-app CI live in the backend repository; the frontend repository keeps its own component tests and frontend-only CI. Locally, the folders are siblings: `demo-stripe/backend` and `demo-stripe/frontend`.

## Test pyramid

- Backend unit tests use Vitest for domain rules, services, validation, and redaction with mocked boundaries.
- Backend HTTP tests use Nest's test app and Supertest. The `*.e2e-spec.ts` tests exercise routes with mocked repositories and auth providers.
- Five Prisma order integration tests use a disposable PostgreSQL database from `DATABASE_URL_TEST` and apply migrations before assertions.
- Frontend Vitest tests use jsdom and React Testing Library for money formatting, typography, product status, forms, checkout state, and uploads.
- Playwright runs browser journeys across both apps and checks accessibility. It does not automate Stripe-hosted Checkout or Clerk-hosted UI.

## Local commands

Run shared commands from the backend repository folder:

```sh
npm run setup:all         # install backend and sibling frontend dependencies
npm run dev:all           # start Nest and Next together
npm test                  # backend unit tests
npm run test:e2e          # backend HTTP tests with mocked dependencies
npm run test:all          # backend unit tests and frontend tests with coverage
npm run lint:all          # backend lint, frontend lint, and frontend format check
npm run e2e               # safe DB check, migrations, backend HTTP tests, seed, Playwright
npm run db:reset          # destructive Prisma reset for the configured backend DB
```

Frontend-only commands run from the sibling `../frontend` directory: `npm test`, `npm run lint`, `npm run typecheck`, and `npm run build`. Backend commands include `npm test`, `npm run test:e2e`, `npm run lint`, `npm run typecheck`, and `npm run build`.

Unit tests do not need PostgreSQL. Start local PostgreSQL from the backend repository with `docker compose -f docker-compose.dev.yml up -d postgres`. The DB integration tests and browser E2E require a separate disposable database; never point them at normal project data. The E2E command refuses a database name that does not end in `test` or `e2e`.

For example, create `launchkit_e2e` in local PostgreSQL and put these values in the backend repository's ignored `.env`:

```dotenv
DATABASE_URL=postgresql://launchkit:launchkit@127.0.0.1:5433/launchkit_e2e
DATABASE_URL_TEST=postgresql://launchkit:launchkit@127.0.0.1:5433/launchkit_e2e
DIRECT_URL=postgresql://launchkit:launchkit@127.0.0.1:5433/launchkit_e2e
```

Then install Chromium with `npx playwright install chromium` and run `npm run e2e` from the backend folder. The command migrates and seeds only that guarded database. Optional SeaweedFS and Mailpit services are available with `docker compose -f docker-compose.dev.yml --profile storage --profile mail up -d`; neither is needed by unit tests.

## Browser E2E setup

Playwright config and tests live in the backend repository's `playwright.config.ts` and `e2e/`. It starts the backend from the current folder and the frontend from `../frontend`.

The deterministic seed creates an admin, seller, buyer, and published product with a small zip in local test storage. For signed-in tests, configure a Clerk development instance and set `CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY`, `CLERK_TESTING_TOKEN`, plus `E2E_ADMIN_EMAIL`, `E2E_ADMIN_CLERK_ID`, `E2E_SELLER_EMAIL`, `E2E_SELLER_CLERK_ID`, `E2E_BUYER_EMAIL`, and `E2E_BUYER_CLERK_ID`. Keep them in the ignored backend `.env` locally. The tests use Clerk's official Playwright helper; they do not drive the hosted sign-in interface. Without those values, guest tests run and authenticated tests skip.

`E2E_MODE=true` is rejected when `NODE_ENV=production`. In test mode, Stripe checkout is faked, webhook signatures are generated with Stripe's SDK and passed through the real handler, emails are captured in memory, and storage writes to ignored `.e2e-storage/`. These seams are only registered in E2E mode. Playwright uses one worker and reseeds fixtures per test to avoid data races; CI retries once and uploads its HTML report and traces.

## CI across the two repositories

The backend repository owns the cross-app workflow, migration check, audit report, CodeQL workflow, and shared templates. Its workflow checks out the frontend repository `hammadshahid-web/Stripe-integration` as a sibling. The frontend repository also runs its own frontend and cross-app browser workflow on frontend changes.

If the frontend repository is private, add a read-only `FRONTEND_REPO_TOKEN` secret to **both** repositories. Add Clerk E2E secrets to both repositories if authenticated browser scenarios should run in each CI workflow. The audit job is non-blocking initially; remove `continue-on-error: true` after findings are triaged. GitHub Actions use version tags so Dependabot can propose patch updates; SHA pinning is an option for stricter immutability.

## Coverage and limitations

Frontend scoped coverage thresholds are 80% lines, 78% statements, 60% branches, and 55% functions. The measured baseline was 85.45%, 82.35%, 64.63%, and 60.60%. Backend coverage has no global threshold because the current suite has broad, uneven coverage.

Not automated: real Stripe-hosted checkout and money movement, real email delivery, production Clerk login, SeaweedFS network behavior, malware-daemon integration, and actual object-store ACL verification. Those need staging or external services.

## Developer tooling and versions

The backend repository's package scripts orchestrate both sibling apps while each app keeps its own package and lockfile. This avoids introducing a third/root Git repository or npm workspaces. Husky and commitlint run for commits in the backend repository; the frontend repository keeps its independent Git history and dependency setup. The backend package explicitly approves only the Prisma engine and CLI install scripts; npm's Scarf reporting script stays blocked.

The configured tools include Node 26, Playwright 1.66.1, Vitest 5.1.2, React Testing Library 16.3.3, jsdom 31.3.0, axe Playwright 4.14.1, Clerk testing 2.3.22, and Prettier 3.10.3. Exact versions are recorded in the two app lockfiles.
