You are a senior backend engineer. Set up the production-grade foundation of an existing NestJS project. Do ONLY the setup in this task. Do NOT implement any Stripe or payment logic yet.

## Context
- Monorepo root: `demo-stripe/` with `frontend/` (Next.js, do NOT touch it) and `backend/` (NestJS, work ONLY here). Use `npm`.
- The backend was scaffolded with the latest Nest CLI: ESM modules (relative imports use `.js` extensions, e.g. `./app.module.js`), vitest for tests, oxlint + prettier, and a NestJS Observe instrument (`ObserveInstrument` exported from `app.module.ts` and passed to `NestFactory.create` in `main.ts`). KEEP all of that working. Do not remove or break `ObserveInstrument`. The app must also start fine when Observe keys are absent from `.env`.
- Read `AGENTS.md`, `package.json`, `tsconfig.json`, and the installed Nest version first, and follow the CURRENT conventions of the installed versions. Do not assume old APIs. Also use the installed skills in `.agents/skills` as guidance where relevant.
- Later, this backend will serve a landing page for a digital product. The frontend runs on `http://localhost:3000` and will call `POST /stripe/checkout` (body `{ planId }`, returns `{ url }`), so do NOT add a global route prefix and do NOT change existing public paths. Valid plan ids will be `basic`, `pro`, `bundle`.

## 1. Dependencies (install only what is listed, explain any extra)
- `@nestjs/config`
- `zod` (environment validation)
- `helmet`
- `@nestjs/throttler`
- `@nestjs/terminus` (health checks)
- `class-validator` and `class-transformer` if you validate DTOs with ValidationPipe; OR use `nestjs-zod` with zod DTOs. Pick ONE validation approach for the whole project, state which, and use it consistently. Prefer the zod approach if it works cleanly with the installed Nest version in ESM mode.
- `@nestjs/swagger` (API docs, enabled outside production only)
- `pino` based logging via `nestjs-pino` and `pino-http`, with `pino-pretty` as a dev dependency. Redact `authorization` and `stripe-signature` headers from logs.

## 2. Folder structure
Create this structure (keep the generated files that already exist, and add `.gitkeep` to empty folders). Use a feature-module layout:

```
backend/src/
├── main.ts
├── app.module.ts
├── config/
│   ├── env.schema.ts          # zod schema for all env vars
│   ├── configuration.ts       # typed config factory (app, cors, stripe, throttle)
│   └── index.ts
├── common/
│   ├── filters/
│   │   └── all-exceptions.filter.ts
│   ├── interceptors/
│   │   └── logging.interceptor.ts   # only if pino-http does not already cover it
│   ├── decorators/
│   ├── guards/
│   ├── pipes/
│   ├── constants/
│   │   └── plans.constant.ts  # EMPTY typed placeholder, see section 6
│   └── types/
├── health/
│   ├── health.module.ts
│   └── health.controller.ts
├── modules/
│   └── .gitkeep               # future feature modules (stripe, orders, ...) go here
└── app.controller.ts / app.service.ts   # keep or simplify
```

## 3. Configuration
- Validate env with zod at startup. The app must refuse to boot with a clear, readable error listing every missing or invalid variable.
- Variables: `NODE_ENV` (development | production | test), `PORT` (default 3001), `FRONTEND_URL` (valid URL, default `http://localhost:3000`), `STRIPE_SECRET_KEY` (must start with `sk_`), `STRIPE_WEBHOOK_SECRET` (must start with `whsec_`), `LOG_LEVEL` (default `info`).
- Because Stripe is not wired yet, make the two Stripe variables OPTIONAL in development so the app boots now, but REQUIRED when `NODE_ENV=production`. Implement this with a zod refinement.
- Provide a typed config service/accessor so the rest of the code never reads `process.env` directly. Use `ConfigModule.forRoot({ isGlobal: true, validate, cache: true })`.
- Create `.env.example` (committed, no real secrets, with comments) and a local `.env` with safe development defaults. Make sure `.env` and `.env.*` (except `.env.example`) are git-ignored. Do NOT overwrite any Observe keys that already exist in `.env`.

## 4. Bootstrap (`main.ts`)
Keep `ObserveInstrument`. Configure:
- `rawBody: true` in `NestFactory.create` (needed later for Stripe webhook signature verification). Add a short comment explaining why.
- `bufferLogs: true` and use the pino logger as the app logger.
- `helmet()`.
- CORS: only allow `FRONTEND_URL`, methods GET/POST/OPTIONS, with sensible headers. Do not use wildcard origins.
- Global validation using the single approach chosen in section 1 (whitelist, forbid unknown values, transform).
- Global exception filter (see section 5).
- `app.enableShutdownHooks()` for graceful shutdown.
- Swagger at `/docs` ONLY when `NODE_ENV !== 'production'`.
- Listen on `PORT` from config.

## 5. Cross-cutting concerns
- `AllExceptionsFilter`: returns a consistent JSON error shape `{ statusCode, message, error, path, timestamp }`. Never leak stack traces or internal details in production. Log 5xx errors with the stack through the logger, and log 4xx at warn level. It must handle both `HttpException` and unknown errors.
- Rate limiting: register `ThrottlerModule` with a sensible global default (for example 60 requests per minute per IP) and apply `ThrottlerGuard` globally. Make it easy to override with a stricter limit on individual routes later (checkout will need that). Behind a proxy, document how to set `trust proxy`.
- Logging: request logging with `nestjs-pino`, pretty in development, JSON in production, request ids included, noisy health-check logs excluded.

## 6. Plans constant placeholder
Create `common/constants/plans.constant.ts` exporting a typed `PLANS` object keyed by `'basic' | 'pro' | 'bundle'` with `{ name, amountInCents }` for each (basic 2900, pro 5900, bundle 9900, product name prefix "LaunchKit"), plus a `PlanId` type and an `isPlanId()` type guard. Add a comment: "Server is the source of truth for prices. Never trust amounts sent from the client." This is data only, no Stripe code.

## 7. Health endpoint
- `GET /health` using Terminus returning `{ status: 'ok', ... }` with uptime and a memory heap check. Keep the response small and fast.
- Keep the existing `GET /` hello route working, or replace it with a simple JSON message, but do not break it.
- Exclude `/health` from rate limiting and from request logs.

## 8. Tooling and quality
- TypeScript strict mode, no `any`.
- Make sure lint (oxlint), prettier formatting, and the build all pass. Add `typecheck` (`tsc --noEmit`) to scripts if missing.
- Tests with vitest (already installed): update the existing unit and e2e tests so they pass with the new setup, and add:
  - a unit test for the env schema (valid, missing, invalid, and production-requires-Stripe cases),
  - an e2e test for `GET /health` returning 200,
  - an e2e test confirming an unknown route returns the standard error shape through the exception filter,
  - an e2e test confirming CORS allows `FRONTEND_URL` and rejects another origin.
- Add scripts if they are not already there: `start:dev`, `start:prod`, `build`, `lint`, `format`, `typecheck`, `test`, `test:e2e`.
- Do NOT add Docker, a database, an ORM, authentication, CI files, or git hooks in this task. List them at the end as suggested next steps instead.

## 9. README
Replace the generated `backend/README.md` with a short, accurate one: what the service is, prerequisites, setup steps, env variable table, scripts, folder structure explained in one line each, and how to run tests.

## 10. Final checks and output
- Run `npm run build`, `npm run lint`, `npm run typecheck`, `npm test`, `npm run test:e2e`, then start the dev server and confirm `GET /health` and `GET /` respond correctly.
- Confirm the app refuses to start when `FRONTEND_URL` is invalid (then restore it).
- When done, give me:
  1. The final tree of `backend/src`.
  2. Packages installed with versions.
  3. The validation approach you chose and why.
  4. Any deviation from this spec and why.
  5. Results of build, lint, typecheck and tests.
  6. A short list of recommended next steps.
- Do NOT commit. Do NOT modify `frontend/`.
