CREATE EXTENSION IF NOT EXISTS pgcrypto;

ALTER TYPE "order_status" ADD VALUE IF NOT EXISTS 'PARTIALLY_REFUNDED';
ALTER TYPE "order_status" ADD VALUE IF NOT EXISTS 'DISPUTED';

ALTER TABLE "orders"
  ADD COLUMN "buyer_user_id" TEXT,
  ADD COLUMN "product_title" TEXT,
  ADD COLUMN "price_in_cents" INTEGER,
  ADD COLUMN "transfer_id" TEXT,
  ADD COLUMN "refunded_amount" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "needs_review" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "delivery_claim_id" TEXT,
  ADD COLUMN "delivery_claimed_at" TIMESTAMP(3);

ALTER TABLE "downloads" ADD COLUMN "token_hash" TEXT;
UPDATE "downloads" SET "token_hash" = encode(digest("token", 'sha256'), 'hex') WHERE "token_hash" IS NULL;
ALTER TABLE "downloads" ALTER COLUMN "token_hash" SET NOT NULL;
ALTER TABLE "downloads" DROP COLUMN "token";

CREATE UNIQUE INDEX "downloads_token_hash_key" ON "downloads"("token_hash");
CREATE UNIQUE INDEX "downloads_order_id_key" ON "downloads"("order_id");
CREATE INDEX "orders_buyer_user_id_idx" ON "orders"("buyer_user_id");
CREATE INDEX "orders_seller_created_at_idx" ON "orders"("seller_id", "created_at");
CREATE INDEX "orders_customer_email_idx" ON "orders"("customer_email");

ALTER TABLE "orders" ADD CONSTRAINT "orders_buyer_user_id_fkey"
  FOREIGN KEY ("buyer_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
