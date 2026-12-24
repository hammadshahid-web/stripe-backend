ALTER TABLE "orders"
  ADD COLUMN "review_note" TEXT,
  ADD COLUMN "review_cleared_by_id" TEXT,
  ADD COLUMN "review_cleared_at" TIMESTAMP(3),
  ADD COLUMN "dispute_status" TEXT;
