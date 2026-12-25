ALTER TABLE "orders"
ADD COLUMN "recovered_by_reconciliation" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "job_run_logs" (
    "id" TEXT NOT NULL,
    "job_name" TEXT NOT NULL,
    "job_id" TEXT,
    "status" TEXT NOT NULL,
    "started_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finished_at" TIMESTAMP(3),
    "duration_ms" INTEGER,
    "counts" JSONB,
    "error" TEXT,
    CONSTRAINT "job_run_logs_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "job_run_logs_name_started_idx" ON "job_run_logs"("job_name", "started_at");
CREATE INDEX "job_run_logs_status_started_idx" ON "job_run_logs"("status", "started_at");
