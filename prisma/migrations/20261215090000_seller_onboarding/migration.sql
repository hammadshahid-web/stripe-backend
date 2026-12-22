ALTER TABLE "sellers"
ADD COLUMN "requirements_due" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "disabled_reason" TEXT,
ADD COLUMN "last_synced_at" TIMESTAMP(3);

-- The unique constraint already creates the index used to look up accounts by
-- stripe_account_id, so no duplicate standalone index is needed.
