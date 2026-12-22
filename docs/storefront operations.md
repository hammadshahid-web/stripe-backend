You are a senior full-stack engineer. Complete the marketplace in the existing project (Next.js `frontend/`, NestJS `backend/`). Already built: Prisma database, Clerk auth with database roles, Stripe Connect seller onboarding, products with private uploads and an admin review workflow, and (in the previous task) destination-charge checkout `POST /checkout { productId }`, orders with fee snapshots, secure downloads (`POST /downloads/redeem`, `POST /downloads/resend`, `POST /orders/:id/resend`), email delivery, and the public catalog API (`GET /catalog/products`, `GET /catalog/products/:slug`).

Do NOT commit. First read `AGENTS.md`, both `package.json` files, existing `config/`, `common/`, `modules/*`, the Prisma schema, and frontend `app/`, `components/`, `content/`, `providers/`, `lib/`, `hooks/`, `services/`. Follow existing conventions exactly: backend ESM with `.js` import extensions, the single validation approach, typed config, `@Public()` and `@Roles()`, pino logging; frontend App Router, TypeScript strict, shadcn/ui, TanStack Query, ALL copy in `content/` (no hardcoded UI strings in components), typography components, Server Components by default, kebab-case files, named exports.

Read the CURRENT Stripe docs for refunds on destination charges and for dispute events before implementing refunds and disputes. State what you verified.

## PART 1: BACKEND (`backend/`)

### 1. Buyer and seller order views
- `GET /orders/mine` (any signed-in user): paginated purchases `{ id, productTitle, priceInCents, currency, status, createdAt, canDownload }`. Never return tokens or links.
- `GET /sellers/me/orders` (SELLER, ADMIN as self): paginated sales `{ id, productTitle, priceInCents, platformFee, sellerAmount, status, createdAt }` WITHOUT the buyer's full email (masked only), plus `GET /sellers/me/stats` with totals (gross, platform fees, net, refunded, order count) and a simple last-30-days series. A seller sees only their own sales (404 for foreign ids).

### 2. Admin orders, refunds and disputes
- `GET /admin/orders` (ADMIN): filters by status, `needsReview`, seller, date range, paginated.
- `POST /admin/orders/:id/refund` (ADMIN): body `{ amountInCents? , reason }` (full refund when the amount is omitted; partial refunds must not exceed the remaining refundable amount). Create the refund per the current docs so that the seller's transfer is REVERSED proportionally and the platform's application fee is refunded proportionally (confirm the exact parameters in the docs and say what you used). Use an idempotency key derived from the order id and the refund request. Update the order through the existing `charge.refunded` webhook path as the source of truth (do not double-apply: the endpoint must not also mutate status in a way that conflicts with the webhook). Audit-log admin id, order id, amount and reason.
- `POST /admin/orders/:id/clear-review` (ADMIN): clears `needsReview` with a note, audit-logged.
- Dispute webhooks (extend the existing snapshot webhook, idempotent through `ProcessedEvent`): `charge.dispute.created` sets the order to `DISPUTED`, revokes downloads, sets `needsReview`, and logs at error level plus emails the addresses in `ADMIN_EMAILS` through the existing email service; `charge.dispute.closed`: if the platform WON, restore the order status to `PAID` (or the correct refunded status if applicable) and re-enable downloads, if LOST keep it blocked and mark it clearly. Unknown orders are acknowledged and logged.
- Remove the legacy plan-based checkout code path ONLY IF nothing else uses it after Part 2 migrates the frontend; otherwise leave it disabled by `ENABLE_LEGACY_PLAN_CHECKOUT` and say so.

### 3. Backend tests
Unit and e2e (mock Stripe and storage): seller cannot read another seller's orders (404), buyer sees only their own purchases, full and partial refund validation (over-refund rejected), refund is idempotent, dispute created and closed (won and lost) transitions, admin-only access (403 for others), masked emails. All earlier tests must still pass.

## PART 2: FRONTEND (`frontend/`)

### 4. Content, services, hooks
- Content files for every new page (`content/storefront.ts`, `content/orders.ts`, `content/legal.ts`, update `content/site.ts`, `content/hero.ts` and the others the landing page uses). Services and TanStack Query hooks with a query key factory for catalog, purchases, seller sales and stats, admin orders, redeem and resend. Update `useCheckout` to send `{ productId }` (keep the toast and redirect behavior). Use `lib/money.ts` for all currency formatting.

### 5. Public storefront
- Update the landing page to the MARKETPLACE message ("buy and sell developer starter kits"): new hero copy and CTAs ("Browse products", "Start selling"), keep features and FAQ updated for the marketplace (buyers, sellers, fees, refunds, downloads), replace the fixed pricing section with a "Featured products" section (latest published products from the API, server-fetched with revalidation, skeleton and empty state), keep the testimonials only if the copy still makes sense. No hardcoded copy in components. Remove the old plan-based BuyButton usage.
- `/products`: server-rendered catalog with search (`q`), sort (newest, price asc, price desc) and pagination driven by URL search params (shareable URLs, no client-side state lost on refresh), responsive card grid, skeletons, an empty state, and an error state.
- `/products/[slug]`: server-rendered detail page with `notFound()` for unknown slugs, cover image (use `next/image` with `remotePatterns` configured from the public assets host in env; show a tasteful placeholder when there is no cover), title, seller display name, price, description rendered as PLAIN TEXT or safely sanitized markdown (never raw HTML), a sticky buy card with the BuyButton (productId), what is included (instant download after payment, secure Stripe payment, refund policy link), `generateMetadata` (title, description, Open Graph), and JSON-LD `Product` structured data with the offer.
- `app/sitemap.ts` includes published product URLs (fetched from the API with revalidation and a safe fallback if the API is down). Keep robots rules correct (dashboard and auth pages noindex).

### 6. Buyer experience
- `/success`: reads `session_id`, calls the session endpoint, shows the product title, a masked email and a clear message that the download link was emailed. Poll the order status a limited number of times until it becomes paid, with friendly states for pending, delayed and failed, a "Didn't receive it? Resend" action (signed-in: `POST /orders/:id/resend`, guest: the resend form), and a link to the purchases page if signed in. Never display download links here.
- `/cancel`: friendly message and a button back to the product or the catalog.
- `/download/[token]`: a page with a single "Download" button (the token is redeemed only on click, via `POST /downloads/redeem`, so link scanners cannot consume it). On success start the download with the returned URL. Handle and explain each error state: invalid, expired, limit reached, unavailable (refunded or disputed), rate limited. Include a "Lost your link?" path. `noindex`, and make sure the token is never logged or sent to third parties (check referrer policy).
- `/download` (no token): resend form with an email field and a generic confirmation message regardless of whether the email exists.
- `/dashboard/purchases`: the buyer's purchases (status badges, price, date, "Get download link" action that triggers the resend), with skeleton, empty and error states.

### 7. Seller and admin dashboards
- `/dashboard/seller/sales`: stats cards (gross, platform fees, net earnings, orders, refunded) and a sales table (cards on mobile) with status badges, plus a simple last-30-days chart (use a lightweight option you already have or `recharts` if you must add one, and justify it). Include a clear note that payouts are managed in the Stripe Express dashboard and a button that opens it through the existing dashboard-link endpoint.
- `/dashboard/admin/orders`: table with filters (status, needs review), a detail dialog, a Refund dialog (amount in dollars converted safely to cents, reason required, confirmation step with the remaining refundable amount, clear explanation of what happens to the seller transfer and the fee), a "Clear review flag" action, and obvious visual treatment for DISPUTED and needsReview orders.
- Update dashboard navigation for each role (buyer: Purchases; seller: Products, Sales, Seller account; admin: Product review, Orders). `RoleGate` is UX only, the backend is the authority.

### 8. Legal and trust pages
Create `/terms`, `/privacy`, `/refund-policy` and `/seller-agreement` pages from content files. These are well-structured DRAFT TEMPLATES with a visible banner on each page: "Template text. Have a qualified lawyer review before launch." Cover the obvious sections (license for digital products, refunds and chargebacks, seller obligations and prohibited content, fees and payouts, data handling with Stripe, Clerk and the email provider). Link them in the footer and from the buy card and seller onboarding.

### 9. Quality, accessibility, performance
- Dark and light mode polished, responsive at 375, 768 and 1280 px, keyboard accessible, visible focus rings, aria-labels on icon-only buttons, one `h1` per page, correct heading order, no layout shift, no hydration warnings, no console errors.
- Server Components for the public pages; Client Components only where interaction requires it. Reasonable caching and revalidation on catalog pages. No secrets in client bundles.
- `npm run lint`, `npm run typecheck`, `npm run build` pass on the frontend; build, lint, typecheck, unit and e2e tests pass on the backend.

## PART 3: Production readiness document
Create `docs/PRODUCTION_CHECKLIST.md` at the repository root, specific to THIS project, with checkable items grouped under: Stripe (live keys, live webhook endpoints for snapshot and thin events with their own secrets, Connect live-mode requirements and country eligibility, fee settings), Auth (Clerk production instance, allowed origins, webhook), Database (managed Postgres, backups, migration deploy step, connection pooling), Storage (private bucket, CORS for the production origin, lifecycle rules), Email (domain verification, SPF and DKIM, bounce handling), Security (env secrets, rate limits behind a proxy and `trust proxy`, helmet, CORS, dependency audit), Observability (logging, alerts for failed webhooks and `needsReview` orders), Legal (reviewed terms, privacy, seller agreement, tax and marketplace compliance review for the operating country), and Operations (support process, refund and dispute runbook, admin accounts). Keep it concrete and short.

## Final output
- Start both apps and verify end to end as far as the environment allows: browse the catalog, open a product, buy with test card `4242 4242 4242 4242`, see the success page reach the paid state, receive (or see logged in development) the download email, redeem the download once, hit the limit behavior, refund from the admin page and confirm the download is blocked. State clearly what you could not verify.
- Give me: files created or changed per app, new packages with versions and why, the exact refund parameters you used, any deviation from this spec and why, test results, anything unverified, and recommended next steps.
- Do NOT commit.