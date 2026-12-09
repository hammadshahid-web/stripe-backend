You are a senior full-stack engineer. Add authentication and role-based authorization to the project using Clerk, across the Next.js frontend (`frontend/`) and the NestJS backend (`backend/`). The database layer (Prisma, `User` model with `clerkId`, `email`, `role`) already exists.

Do NOT commit. First read `AGENTS.md`, `package.json` files, existing `config/`, `common/`, `providers/`, `lib/`, `hooks/`, `services/`, `middleware` or `proxy` files, and the installed Next.js, React and Nest versions. Follow existing conventions: backend ESM with `.js` import extensions, the existing validation approach, typed config accessor, zod env validation; frontend App Router, TypeScript strict, shadcn/ui, TanStack Query, content in `content/`, no hardcoded copy in components, Server Components by default.

Clerk's SDK APIs change often (for example Next.js `auth()` being async, `middleware.ts` vs `proxy.ts` in newer Next.js, webhook verification helpers). Install the latest stable packages and follow Clerk's CURRENT official docs for the installed Next.js version and for verifying session tokens in a separate Node backend. State the versions you used.

## Architecture (follow this)
- Clerk is the identity provider. The frontend signs users in and gets a session token. The frontend sends it to NestJS as `Authorization: Bearer <token>`.
- NestJS verifies the token itself (never trusts the frontend), then loads the user from OUR database. The DATABASE is the source of truth for roles (`BUYER`, `SELLER`, `ADMIN`).
- Users are synced into our `User` table by (a) a Clerk webhook and (b) lazy provisioning on the first authenticated request, so local development works without a public webhook URL.
- Buyers can still purchase as GUESTS: the existing Stripe checkout, webhook and session endpoints MUST stay public and keep working unchanged.

## BACKEND (`backend/`)

### 1. Dependencies and env
- `@clerk/backend` (and the webhook verification dependency Clerk's docs require). Explain each package.
- Env (zod schema, `.env.example` with comments, typed config): `CLERK_SECRET_KEY`, `CLERK_PUBLISHABLE_KEY`, `CLERK_WEBHOOK_SIGNING_SECRET`, `ADMIN_EMAILS` (comma separated list of emails that become ADMIN on first provisioning). They are OPTIONAL in development and REQUIRED in production. If Clerk is not configured in development, protected routes return 503 with a clear message and public routes keep working; log one startup warning.

### 2. Auth module (`src/modules/auth/`)
- `ClerkAuthGuard`: verifies the bearer token with Clerk's backend SDK, restricting authorized parties to `FRONTEND_URL`. Returns 401 for missing, expired or invalid tokens. Never log tokens.
- Register it as a GLOBAL guard together with a `@Public()` decorator. Mark as public: `GET /`, `GET /health`, `POST /stripe/checkout`, `POST /stripe/webhook`, `GET /stripe/session/:sessionId`, `POST /webhooks/clerk`, and docs routes. Everything else is protected by default (secure by default).
- `@CurrentUser()` param decorator returning the authenticated database user (id, clerkId, email, role).
- `RolesGuard` plus a `@Roles('SELLER', 'ADMIN')` decorator. ADMIN is allowed wherever SELLER is required unless a route says otherwise. Return 403 with the standard error shape on failure.
- `UsersService.findOrProvisionByClerkId(clerkId)`: finds the user in the DB; if missing, fetches the profile from Clerk, creates the user (role BUYER, or ADMIN if the email is in `ADMIN_EMAILS` and the email is verified), and returns it. Handle race conditions (two parallel first requests) with an upsert or by catching the unique violation. Add a small in-memory TTL cache for the user lookup per token subject, with a short TTL, to avoid hitting the database on every request.

### 3. Users module (`src/modules/users/`)
- `GET /users/me`: returns `{ id, email, name, role }` for the current user.
- `PATCH /users/:id/role` (ADMIN only): body `{ role }` validated against the enum. An admin must not be able to remove their own admin role (prevent lockout). Audit-log the change with pino.
- A `UsersRepository` (Prisma) to keep controllers thin.

### 4. Clerk webhook (`POST /webhooks/clerk`)
- Public route, verifies the Clerk/Svix signature using the RAW body (the app already has `rawBody: true`) and `CLERK_WEBHOOK_SIGNING_SECRET`. Invalid signature returns 400.
- Handle `user.created`, `user.updated` (sync email and name only, NEVER overwrite the role from Clerk), and `user.deleted` (soft-handle: do not delete rows that have orders; mark or anonymize as the schema allows, and explain your choice).
- Idempotent and safe to retry. Exclude it from the global throttler.

### 5. Tests (vitest, no real network calls)
- Unit tests for `RolesGuard` (allowed, forbidden, ADMIN override) and for `findOrProvisionByClerkId` (existing, new, admin email, concurrent creation).
- E2E tests with the Clerk verification mocked: protected route without a token is 401; with a valid token it is 200; role-protected route with the wrong role is 403; `@Public()` routes work without a token; Stripe checkout still works as a guest; the Clerk webhook rejects a bad signature and accepts a valid one.
- All earlier tests must still pass.

## FRONTEND (`frontend/`)

### 6. Dependencies and env
- `@clerk/nextjs` and `@clerk/themes` (for the dark theme appearance). Add `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY`, `NEXT_PUBLIC_CLERK_SIGN_IN_URL`, `NEXT_PUBLIC_CLERK_SIGN_UP_URL`, and the after-sign-in and after-sign-up URLs to `lib/env.ts` validation and to `.env.example`. Keep `CLERK_SECRET_KEY` server-only.

### 7. Providers and route protection
- Add `ClerkProvider` in `providers/index.tsx` in the correct order with the existing theme and TanStack Query providers. Make Clerk's appearance follow the current next-themes theme (dark and light), using the project's CSS variables so it matches the design.
- Add the Clerk middleware (or `proxy.ts`, depending on the installed Next.js version) that protects `/dashboard(.*)` and leaves the landing page, `/success`, `/cancel`, `/sign-in`, `/sign-up`, `/sitemap.xml` and `/robots.txt` public. Redirect unauthenticated users to sign-in and return them to the page they wanted afterwards.
- Add `config/routes.ts` entries for `signIn`, `signUp`, `dashboard`.

### 8. Pages and components
- `app/(auth)/sign-in/[[...sign-in]]/page.tsx` and `app/(auth)/sign-up/[[...sign-up]]/page.tsx`, centered, styled to match the dark minimal design, `noindex`.
- `app/(dashboard)/dashboard/page.tsx`: a protected placeholder page that shows the current user's name, email and role (from the backend `GET /users/me`) and a skeleton while loading. Mark `noindex`.
- Navbar update (`components/layout/navbar.tsx`, desktop and the mobile Sheet): when signed out show "Sign in" and "Get started" buttons; when signed in show Clerk's `UserButton` and a "Dashboard" link. All labels come from `content/site.ts`. No layout shift while Clerk loads (use skeletons or Clerk's loading states).
- `components/shared/role-gate.tsx`: renders children only if the backend-reported role matches. This is UX only; the backend is the real authority, and add a comment saying so.

### 9. Authenticated API calls
- Extend `lib/api-client.ts` so requests can attach `Authorization: Bearer <token>`. Do NOT break the existing guest checkout call.
- Add `hooks/use-api.ts` (client) that gets the token from Clerk's `useAuth().getToken()` and calls the API client.
- Add `services/users.service.ts` with `getMe()` and `hooks/use-me.ts` using TanStack Query (query key factory, `enabled` only when signed in, sensible `staleTime`, handle 401 by clearing the query).
- On a 401 from the backend, surface a friendly toast and do not loop.

### 10. Frontend quality
- `npm run lint`, `npm run typecheck`, `npm run build` pass. No hardcoded marketing or UI strings in components. No hydration warnings or console errors. Keyboard accessible, with visible focus rings and aria-labels on icon-only buttons.

## Documentation
Add an "Authentication" section to both READMEs covering: Clerk dashboard setup steps (create app, copy keys, enable the sign-in methods you want, add the webhook endpoint with events `user.created`, `user.updated`, `user.deleted`, and use a tunnel for local webhook testing), the env variables, how roles work (database is the source of truth, `ADMIN_EMAILS` bootstrap), how to make a user a seller or admin during development, and how to test protected routes with a bearer token.

## Final output
- Run build, lint, typecheck and all tests on both apps. Start both apps and verify: signed out user cannot open `/dashboard` and is redirected; after sign-in `/dashboard` shows the correct name, email and role; the landing page and the guest Stripe checkout still work; `GET /users/me` without a token returns 401.
- Give me: files created or changed per app, package versions, any deviation from this spec and why, test results, anything you could not verify, and recommended next steps.
- Do NOT commit.