You are a senior full-stack engineer. Add product management with secure file uploads, an admin review workflow, and the seller dashboard UI to the existing project (Next.js `frontend/`, NestJS `backend/`). Already in place: Prisma database (`Product` model with a `ProductStatus` enum `DRAFT | PENDING_REVIEW | PUBLISHED | REJECTED`), Clerk auth with database roles (`BUYER`, `SELLER`, `ADMIN`), the sellers module with Stripe Connect onboarding (`Seller.chargesEnabled`, `payoutsEnabled`, `onboardingStatus`), and the dashboard layout.

Do NOT commit. Do NOT change the Stripe checkout flow in this task (that comes later). First read `AGENTS.md`, both `package.json` files, existing `config/`, `common/`, `modules/*`, the Prisma schema, and frontend `providers/`, `lib/`, `hooks/`, `services/`, `content/`, `components/`. Follow existing conventions exactly: backend ESM with `.js` import extensions, the single validation approach already chosen, typed config accessor, zod env validation, `@Public()` and `@Roles()` decorators, pino logging; frontend App Router, TypeScript strict, shadcn/ui, TanStack Query, copy in `content/` (no hardcoded UI strings in components), Server Components by default.

Use the latest stable AWS SDK v3 packages and read their CURRENT docs for presigned POST and S3-compatible endpoints (Cloudflare R2 compatibility). State the versions you used.

## Security principles (follow strictly)
- Product files are PRIVATE. Never expose a permanent URL or the storage key of a product file to anyone except through short-lived signed URLs (delivery is built in a later task, so do not build downloads now).
- Ownership: a seller can only read or modify their own products. Always check ownership server-side and return 404 (not 403) for other sellers' products to avoid leaking existence. Write tests for these IDOR cases.
- The client is never trusted: price, status, seller id, file keys, content types and sizes are all validated or derived on the server.
- Rendering: descriptions are plain text or limited markdown, stored as text, NEVER rendered as raw HTML.

## BACKEND (`backend/`)

### 1. Dependencies and env
- `@aws-sdk/client-s3`, `@aws-sdk/s3-presigned-post`, `@aws-sdk/s3-request-presigner`. Explain every package you add.
- Env (zod schema, typed config, `.env.example` with comments and a Cloudflare R2 example and an AWS S3 example): `S3_ENDPOINT` (optional, needed for R2), `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_PUBLIC_ASSETS_BASE_URL` (optional, base URL for public cover images), `MAX_PRODUCT_FILE_MB` (default 100), `MAX_COVER_IMAGE_MB` (default 2). Optional in development, REQUIRED in production. If storage is not configured in development, only upload routes return 503 ("File storage is not configured"); everything else works; log one startup warning.

### 2. Prisma migration
Extend `Product` (new migration): `coverImageKey?`, `fileKey?` (already exists, keep), `fileName?`, `fileSize?` (BigInt or Int, your call, explain), `fileContentType?`, `fileUploadedAt?`, `rejectionReason?`, `publishedAt?`, and add `ARCHIVED` to `ProductStatus`. Add indexes for `(sellerId, status)`, `(status, publishedAt)`, and a text-search-friendly approach for title (a simple `contains` search is fine for now; note full text search as a future step). Slugs are unique and generated from the title with a short random suffix on collision.

### 3. Storage module (`src/modules/storage/`)
- A `StorageService` interface with an S3 implementation, injectable and easy to mock. Methods: create a presigned POST for upload, head object (size, content type), read the first bytes of an object (ranged GET), delete object, build the public URL for a cover key.
- Private files use the key pattern `files/{sellerId}/{productId}/{uuid}-{sanitizedFileName}`; covers use `covers/{sellerId}/{productId}/{uuid}.{ext}`. Sanitize file names (strip paths, control characters, limit length). Never use client-provided names as keys without sanitizing.
- Presigned POST must enforce a `content-length-range` and a fixed `Content-Type` condition and a short expiry (for example 5 minutes), so oversized or wrong-type uploads are rejected by the storage service itself. Cover uploads may set a signed object-level `public-read` ACL only for their `covers/` key; product `files/` uploads must remain private. Never enable anonymous access to the entire mixed-content bucket.
- Allowed product file types: `application/zip`, `application/x-zip-compressed`, `application/pdf`, `application/gzip`. Allowed cover types: `image/png`, `image/jpeg`, `image/webp`. Keep these in a constants file.

### 4. Products module (`src/modules/products/`)
Seller routes (role SELLER or ADMIN, ownership enforced):
- `POST /products`: create a DRAFT. Body `{ title (3-80), description (20-5000), priceInCents }`. Price bounds from constants (min 100, max 100000 cents, currency fixed to usd for now). Seller must exist.
- `GET /products/mine`: paginated (cursor or page, your choice), filter by status.
- `GET /products/:id`: owner or ADMIN.
- `PATCH /products/:id`: only while DRAFT or REJECTED (editing a PENDING_REVIEW or PUBLISHED product requires an explicit unpublish or withdraw first, and say so in the error). Partial update with the same validation.
- `DELETE /products/:id`: if the product has never had an order, delete it and its storage objects; otherwise set ARCHIVED and keep the data.
- `POST /products/:id/upload-url`: body `{ kind: 'file' | 'cover', fileName, contentType, size }`. Validates type and size against the allowlists and limits, returns the presigned POST `{ url, fields, key, expiresAt }`. Strict rate limit.
- `POST /products/:id/upload-complete`: body `{ kind, key }`. The key MUST belong to this product and seller (validate the prefix). Verify the object really exists, check size and content type with a HEAD request, and verify actual signatures for product files (ZIP, PDF, GZIP) and cover images (PNG, JPEG, WebP). A mismatch is rejected and the object deleted. On success save the metadata on the product and delete the previously stored object for that kind if it was replaced. On failure delete the uploaded object.
- `POST /products/:id/submit`: DRAFT or REJECTED to PENDING_REVIEW. Requirements: a file is uploaded, a title and description exist, AND the seller has `chargesEnabled` (otherwise return a clear error explaining they must finish Stripe onboarding). Clear `rejectionReason`.
- `POST /products/:id/withdraw`: PENDING_REVIEW or PUBLISHED back to DRAFT.

Admin routes (role ADMIN only):
- `GET /admin/products?status=PENDING_REVIEW`: review queue with seller display name.
- `POST /admin/products/:id/approve`: PENDING_REVIEW to PUBLISHED, sets `publishedAt`, re-checks the seller's `chargesEnabled`.
- `POST /admin/products/:id/reject`: body `{ reason (10-500) }`, to REJECTED with the reason.
- `POST /admin/products/:id/unpublish`: PUBLISHED to DRAFT (with a reason logged).
- All admin actions are audit-logged with pino (admin id, product id, action).

Public routes (`@Public()`, cached-friendly, rate limited):
- `GET /catalog/products`: only PUBLISHED products, pagination, optional `q` (title contains), sort (newest, price asc, price desc). Return `{ id, slug, title, description (truncated excerpt), priceInCents, currency, coverUrl, seller: { displayName } }`. NEVER return `fileKey`, `fileName`, file size internals, status, or seller ids.
- `GET /catalog/products/:slug`: same safe shape with the full description.

Implement a product status transition table in one place (a small state machine helper) and unit test every allowed and forbidden transition. Controllers stay thin; use a `ProductsRepository` (Prisma).

### 5. Tests (vitest, mock the storage service, no real network calls)
- Unit: status transitions, slug generation with collisions, price and title validation, upload-complete rejects a key from another product, magic-number check, filename sanitization.
- E2E: create, update and list as the owner; a different seller gets 404 on someone else's product (read, update, delete, upload-url, submit); a BUYER gets 403; submit fails without a file and without `chargesEnabled`; admin approve and reject flows; public catalog returns only PUBLISHED products and never leaks file fields; unauthenticated requests to seller routes are 401; upload-url rejects a wrong type and an oversized size.
- All earlier tests must still pass.

## FRONTEND (`frontend/`)

### 6. Setup
- Add shadcn components as needed (for example table, dialog, alert-dialog, input, textarea, label, select, tabs, progress, form, dropdown-menu, separator, skeleton). Add `react-hook-form` and `@hookform/resolvers` only if not already present, and explain.
- `content/products.ts` for all product and admin copy (labels, status names and descriptions, validation messages, empty states, button text). `config/routes.ts` entries for the new routes.
- `lib/money.ts`: helpers to convert dollars to cents and format cents as currency (avoid floating point errors; parse the input as a decimal string). Unit test them.
- `services/products.service.ts`, `services/admin-products.service.ts`, and TanStack Query hooks with a query key factory (`useMyProducts`, `useProduct`, `useCreateProduct`, `useUpdateProduct`, `useDeleteProduct`, `useSubmitProduct`, `useWithdrawProduct`, upload hooks, admin hooks). Invalidate the right keys after mutations. Show toasts for success and failure.

### 7. Reusable components (`components/shared/` or `components/products/`)
- `FileUploader`: drag and drop plus click, client-side validation of type and size (the server stays authoritative), requests the presigned POST, uploads directly to storage with real progress (use XMLHttpRequest for progress events), supports cancel, then calls upload-complete. States: idle, validating, uploading with percentage, verifying, success, error with retry. Accessible (keyboard operable, `aria-live` for progress, labelled).
- `ProductStatusBadge` (maps each status to a label and style from content), `ProductForm` (shared by create and edit, price entered in dollars, converted with `lib/money.ts`), `PriceDisplay`, `EmptyState`.

### 8. Pages (protected, `noindex`, under `/dashboard`)
Seller area (SELLER and ADMIN; use the layout from the previous task and add a dashboard sidebar or tab navigation if missing):
- `/dashboard/products`: table (cards on mobile) with title, price, status badge, updated date, and row actions. Filter by status, pagination, skeletons, empty state with a "Create product" button. If the seller cannot yet accept payments, show a clear banner linking to the onboarding page (products can still be drafted).
- `/dashboard/products/new`: create a draft, then redirect to the edit page.
- `/dashboard/products/[id]`: edit details, upload the product file and cover image with `FileUploader`, see the rejection reason when REJECTED, a readiness checklist (details complete, file uploaded, Stripe ready), and the primary action "Submit for review". Provide "Withdraw" and "Delete" (with an alert dialog confirmation). Fields are disabled when the product status does not allow editing, with an explanation.
Admin area (ADMIN only; the backend is the real authority, `RoleGate` is only UX; also redirect non-admins on the server side where possible):
- `/dashboard/admin/products`: review queue with seller name, price, submitted date, and a detail dialog. Approve button, Reject button opening a dialog that requires a reason (validated), and Unpublish for published items.
All pages: dark and light mode polished, responsive at 375, 768 and 1280 px, keyboard accessible, visible focus rings, aria-labels on icon-only buttons, no layout shift, no hydration warnings, no console errors.

## Documentation
Update both READMEs: how to create a private bucket (R2 or S3), the exact CORS rule needed on the bucket (allow `POST` from `FRONTEND_URL`, and the headers the presigned POST needs), env variables, the product status workflow diagram (text), the upload flow step by step (upload-url, direct upload, upload-complete), and the security decisions (private files, ownership checks returning 404, magic-number check, presigned POST size limits).

## Quality gates and final output
- TypeScript strict, no `any`, lint and prettier clean. Run build, lint, typecheck, unit and e2e tests on both apps.
- Start both apps and verify as far as you can without real storage credentials; state clearly what you could not verify (for example real uploads to a real bucket).
- Give me: files created or changed per app, package versions, any deviation from this spec and why, test results, what you could not verify, and recommended next steps (the next task is destination-charge checkout, Connect-aware webhooks, secure signed downloads and the public storefront pages).
- Do NOT commit.
