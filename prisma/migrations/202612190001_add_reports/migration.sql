-- CreateEnum
CREATE TYPE "expense_category" AS ENUM ('RENT', 'PAYROLL', 'UTILITIES', 'MAINTENANCE', 'WASTE', 'SUPPLIES');

-- CreateEnum
CREATE TYPE "expense_status" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'VOIDED');

-- CreateTable
CREATE TABLE "expenses" (
    "expense_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "branch_id" UUID NOT NULL,
    "category" "expense_category" NOT NULL,
    "amount_vnd" BIGINT NOT NULL,
    "expense_date" DATE NOT NULL,
    "description" TEXT NOT NULL,
    "attachment_name" TEXT,
    "status" "expense_status" NOT NULL DEFAULT 'PENDING',
    "created_by" UUID NOT NULL,
    "reviewed_by" UUID,
    "reviewed_at" TIMESTAMPTZ(3),
    "review_note" TEXT,
    "voided_by" UUID,
    "voided_at" TIMESTAMPTZ(3),
    "void_reason" TEXT,
    "lock_version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "expenses_pkey" PRIMARY KEY ("expense_id")
);

-- CreateTable
CREATE TABLE "expense_sequences" (
    "branch_id" UUID NOT NULL,
    "last_value" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "expense_sequences_pkey" PRIMARY KEY ("branch_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "expenses_code_key" ON "expenses"("code");

-- CreateIndex
CREATE INDEX "expenses_branch_id_expense_date_idx" ON "expenses"("branch_id", "expense_date");

-- CreateIndex
CREATE INDEX "expenses_status_created_at_idx" ON "expenses"("status", "created_at");

-- AddForeignKey
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("branch_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expense_sequences" ADD CONSTRAINT "expense_sequences_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("branch_id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ---------------------------------------------------------------------------
-- Constraints Prisma cannot express (doc/modules/report/02-data-model.md §5)
-- ---------------------------------------------------------------------------
ALTER TABLE expenses
  ADD CONSTRAINT expenses_amount CHECK (amount_vnd BETWEEN 1000 AND 10000000000),
  ADD CONSTRAINT expenses_description_length CHECK (char_length(description) BETWEEN 3 AND 500),
  ADD CONSTRAINT expenses_attachment_length CHECK (attachment_name IS NULL OR char_length(attachment_name) <= 200),
  ADD CONSTRAINT expenses_review CHECK (
    (status = 'PENDING' AND reviewed_by IS NULL AND reviewed_at IS NULL)
    OR (status <> 'PENDING' AND reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL)),
  ADD CONSTRAINT expenses_rejected_note CHECK (status <> 'REJECTED' OR review_note IS NOT NULL),
  ADD CONSTRAINT expenses_void CHECK (
    (status = 'VOIDED') = (voided_by IS NOT NULL AND voided_at IS NOT NULL AND void_reason IS NOT NULL)),
  ADD CONSTRAINT expenses_lock_version CHECK (lock_version >= 0);
ALTER TABLE expense_sequences ADD CONSTRAINT expense_sequences_value CHECK (last_value >= 0);

-- Sales reports read completed orders by business date (BR-R01).
CREATE INDEX orders_completed_business_date_idx
  ON orders (business_date, branch_id) WHERE status = 'COMPLETED';

-- Business data is accessed through Express, matching the earlier migrations.
DO $block$
DECLARE api_role text;
BEGIN
  FOREACH api_role IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = api_role) THEN
      EXECUTE format('REVOKE ALL ON TABLE expenses, expense_sequences FROM %I', api_role);
    END IF;
  END LOOP;
END $block$;
