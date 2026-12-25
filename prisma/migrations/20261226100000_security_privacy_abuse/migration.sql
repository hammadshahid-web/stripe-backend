CREATE TYPE "product_report_reason" AS ENUM ('COPYRIGHT', 'MALWARE', 'SCAM', 'PROHIBITED', 'OTHER');
CREATE TYPE "product_report_status" AS ENUM ('OPEN', 'REVIEWED', 'ACTIONED', 'DISMISSED');

ALTER TABLE "users" ADD COLUMN "deleted_at" TIMESTAMP(3);
ALTER TABLE "sellers"
  ADD COLUMN "is_suspended" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "suspended_at" TIMESTAMP(3),
  ADD COLUMN "suspension_reason" TEXT;

CREATE TABLE "product_reports" (
  "id" TEXT NOT NULL,
  "product_id" TEXT NOT NULL,
  "reporter_user_id" TEXT,
  "reason" "product_report_reason" NOT NULL,
  "details" TEXT,
  "contact_email" TEXT,
  "status" "product_report_status" NOT NULL DEFAULT 'OPEN',
  "resolution_note" TEXT,
  "resolved_by_id" TEXT,
  "resolved_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "product_reports_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "product_reports_status_created_idx" ON "product_reports"("status", "created_at");
CREATE INDEX "product_reports_product_created_idx" ON "product_reports"("product_id", "created_at");
ALTER TABLE "product_reports" ADD CONSTRAINT "product_reports_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "audit_logs" (
  "id" TEXT NOT NULL,
  "actor_user_id" TEXT,
  "action" TEXT NOT NULL,
  "entity_type" TEXT NOT NULL,
  "entity_id" TEXT NOT NULL,
  "metadata" JSONB,
  "ip" TEXT,
  "dedupe_key" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "audit_logs_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "audit_logs_dedupe_key_key" ON "audit_logs"("dedupe_key");
CREATE INDEX "audit_logs_created_idx" ON "audit_logs"("created_at");
CREATE INDEX "audit_logs_actor_created_idx" ON "audit_logs"("actor_user_id", "created_at");
CREATE INDEX "audit_logs_action_created_idx" ON "audit_logs"("action", "created_at");
CREATE INDEX "audit_logs_entity_created_idx" ON "audit_logs"("entity_type", "entity_id", "created_at");
