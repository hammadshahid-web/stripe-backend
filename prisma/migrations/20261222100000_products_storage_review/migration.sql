ALTER TYPE "product_status" ADD VALUE IF NOT EXISTS 'ARCHIVED';

ALTER TABLE "products"
  ADD COLUMN "cover_image_key" TEXT,
  ADD COLUMN "file_name" TEXT,
  ADD COLUMN "file_size" BIGINT,
  ADD COLUMN "file_content_type" TEXT,
  ADD COLUMN "file_uploaded_at" TIMESTAMP(3),
  ADD COLUMN "rejection_reason" TEXT,
  ADD COLUMN "published_at" TIMESTAMP(3);

CREATE INDEX "products_seller_status_idx" ON "products"("seller_id", "status");
CREATE INDEX "products_status_published_at_idx" ON "products"("status", "published_at");
