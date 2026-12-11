
-- CreateEnum
CREATE TYPE "promotion_status" AS ENUM ('DRAFT', 'ACTIVE', 'ENDED');

-- CreateEnum
CREATE TYPE "promotion_discount_type" AS ENUM ('PERCENT', 'FIXED', 'BUY_X_GET_Y');

-- CreateEnum
CREATE TYPE "promotion_branch_mode" AS ENUM ('ALL', 'INCLUDE', 'EXCLUDE');

-- CreateEnum
CREATE TYPE "promotion_usage_scope" AS ENUM ('CHAIN', 'BRANCH', 'DAILY');

-- CreateEnum
CREATE TYPE "promotion_stacking" AS ENUM ('EXCLUSIVE', 'STACKABLE');

-- CreateEnum
CREATE TYPE "order_promotion_status" AS ENUM ('APPLIED', 'RELEASED');

-- AlterTable
ALTER TABLE "orders" ADD COLUMN     "promotion_discount_vnd" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "promotions" (
    "promotion_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "status" "promotion_status" NOT NULL DEFAULT 'DRAFT',
    "discount_type" "promotion_discount_type" NOT NULL,
    "discount_value" INTEGER NOT NULL,
    "buy_quantity" INTEGER,
    "gift_quantity" INTEGER,
    "product_id" UUID,
    "category_id" UUID,
    "min_quantity" INTEGER NOT NULL DEFAULT 1,
    "channels" "sales_channel"[],
    "branch_mode" "promotion_branch_mode" NOT NULL DEFAULT 'ALL',
    "starts_on" DATE NOT NULL,
    "ends_on" DATE NOT NULL,
    "hour_from" TEXT NOT NULL,
    "hour_to" TEXT NOT NULL,
    "budget_vnd" INTEGER NOT NULL,
    "usage_limit" INTEGER NOT NULL,
    "usage_scope" "promotion_usage_scope" NOT NULL DEFAULT 'CHAIN',
    "once_per_member" BOOLEAN NOT NULL DEFAULT false,
    "stack_with_member_tier" BOOLEAN NOT NULL DEFAULT false,
    "stacking" "promotion_stacking" NOT NULL DEFAULT 'EXCLUSIVE',
    "priority" SMALLINT NOT NULL DEFAULT 1,
    "created_by" UUID NOT NULL,
    "updated_by" UUID,
    "activated_at" TIMESTAMPTZ(3),
    "ended_at" TIMESTAMPTZ(3),
    "lock_version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "promotions_pkey" PRIMARY KEY ("promotion_id")
);

-- CreateTable
CREATE TABLE "promotion_branches" (
    "promotion_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,

    CONSTRAINT "promotion_branches_pkey" PRIMARY KEY ("promotion_id","branch_id")
);

-- CreateTable
CREATE TABLE "order_promotions" (
    "order_promotion_id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "promotion_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "business_date" DATE NOT NULL,
    "customer_id" UUID,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "discount_type" "promotion_discount_type" NOT NULL,
    "promotion_version" INTEGER NOT NULL,
    "discount_vnd" INTEGER NOT NULL,
    "eligible_subtotal_vnd" INTEGER NOT NULL,
    "status" "order_promotion_status" NOT NULL DEFAULT 'APPLIED',
    "released_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "order_promotions_pkey" PRIMARY KEY ("order_promotion_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "promotions_code_key" ON "promotions"("code");

-- CreateIndex
CREATE INDEX "promotions_status_ends_on_idx" ON "promotions"("status", "ends_on");

-- CreateIndex
CREATE INDEX "order_promotions_promotion_id_status_idx" ON "order_promotions"("promotion_id", "status");

-- CreateIndex
CREATE INDEX "order_promotions_promotion_id_branch_id_status_idx" ON "order_promotions"("promotion_id", "branch_id", "status");

-- CreateIndex
CREATE INDEX "order_promotions_promotion_id_business_date_status_idx" ON "order_promotions"("promotion_id", "business_date", "status");

-- CreateIndex
CREATE INDEX "order_promotions_promotion_id_customer_id_status_idx" ON "order_promotions"("promotion_id", "customer_id", "status");

-- CreateIndex
CREATE INDEX "order_promotions_order_id_idx" ON "order_promotions"("order_id");

-- CreateIndex
CREATE UNIQUE INDEX "order_promotions_order_id_promotion_id_key" ON "order_promotions"("order_id", "promotion_id");

-- AddForeignKey
ALTER TABLE "promotions" ADD CONSTRAINT "promotions_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("product_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "promotions" ADD CONSTRAINT "promotions_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "categories"("category_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "promotion_branches" ADD CONSTRAINT "promotion_branches_promotion_id_fkey" FOREIGN KEY ("promotion_id") REFERENCES "promotions"("promotion_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "promotion_branches" ADD CONSTRAINT "promotion_branches_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("branch_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_promotions" ADD CONSTRAINT "order_promotions_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("order_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_promotions" ADD CONSTRAINT "order_promotions_promotion_id_fkey" FOREIGN KEY ("promotion_id") REFERENCES "promotions"("promotion_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_promotions" ADD CONSTRAINT "order_promotions_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("branch_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_promotions" ADD CONSTRAINT "order_promotions_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("customer_id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ---------------------------------------------------------------------------
-- Constraints Prisma cannot express (doc/modules/promotion/02-data-model.md §6)
-- ---------------------------------------------------------------------------
ALTER TABLE promotions
  ADD CONSTRAINT promotions_code_format CHECK (code ~ '^[A-Z0-9-]{3,30}$'),
  ADD CONSTRAINT promotions_name_length CHECK (char_length(name) BETWEEN 1 AND 120),
  ADD CONSTRAINT promotions_description_length CHECK (char_length(description) <= 1000),
  ADD CONSTRAINT promotions_discount_value CHECK (
    (discount_type = 'PERCENT' AND discount_value BETWEEN 1 AND 100
       AND buy_quantity IS NULL AND gift_quantity IS NULL) OR
    (discount_type = 'FIXED' AND discount_value BETWEEN 1000 AND 10000000
       AND buy_quantity IS NULL AND gift_quantity IS NULL) OR
    (discount_type = 'BUY_X_GET_Y' AND discount_value = 0
       AND buy_quantity BETWEEN 1 AND 20 AND gift_quantity BETWEEN 1 AND 20)),
  ADD CONSTRAINT promotions_single_target CHECK (product_id IS NULL OR category_id IS NULL),
  ADD CONSTRAINT promotions_min_quantity CHECK (min_quantity BETWEEN 1 AND 99),
  ADD CONSTRAINT promotions_channels CHECK (cardinality(channels) BETWEEN 1 AND 3),
  ADD CONSTRAINT promotions_dates CHECK (starts_on <= ends_on),
  ADD CONSTRAINT promotions_hours CHECK (
    hour_from ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' AND
    hour_to ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' AND hour_from < hour_to),
  ADD CONSTRAINT promotions_budget CHECK (budget_vnd BETWEEN 1 AND 1000000000),
  ADD CONSTRAINT promotions_usage_limit CHECK (usage_limit BETWEEN 1 AND 1000000),
  ADD CONSTRAINT promotions_priority CHECK (priority BETWEEN 1 AND 5),
  ADD CONSTRAINT promotions_lock_version CHECK (lock_version >= 0);

ALTER TABLE order_promotions
  ADD CONSTRAINT order_promotions_discount CHECK (discount_vnd > 0),
  ADD CONSTRAINT order_promotions_eligible CHECK (eligible_subtotal_vnd >= 0),
  ADD CONSTRAINT order_promotions_released CHECK ((status = 'RELEASED') = (released_at IS NOT NULL));

-- orders: the promotion discount joins the money rule of 202612040001_add_orders
ALTER TABLE orders DROP CONSTRAINT orders_amounts_check;
ALTER TABLE orders ADD CONSTRAINT orders_amounts_check CHECK (
  subtotal_vnd >= 0 AND member_discount_vnd >= 0 AND promotion_discount_vnd >= 0
  AND shipping_fee_vnd >= 0 AND total_vnd >= 0
  AND member_discount_vnd + promotion_discount_vnd <= subtotal_vnd
  AND total_vnd = GREATEST(0, subtotal_vnd - member_discount_vnd - promotion_discount_vnd + shipping_fee_vnd));

-- Business data is accessed through Express, matching the AU/BR/CA/OR migrations.
DO $block$
DECLARE api_role text;
BEGIN
  FOREACH api_role IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = api_role) THEN
      EXECUTE format('REVOKE ALL ON TABLE promotions, promotion_branches, order_promotions FROM %I', api_role);
    END IF;
  END LOOP;
END $block$;
