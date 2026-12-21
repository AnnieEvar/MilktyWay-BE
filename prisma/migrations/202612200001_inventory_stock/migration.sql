-- CreateEnum
CREATE TYPE "stock_location_kind" AS ENUM ('CENTRAL', 'KITCHEN', 'COUNTER');

-- CreateEnum
CREATE TYPE "inventory_lot_quality" AS ENUM ('PASS', 'QUARANTINE');

-- CreateEnum
CREATE TYPE "inventory_count_status" AS ENUM ('PENDING', 'APPROVED');

-- AlterTable
ALTER TABLE "warehouses" ADD COLUMN     "kind" "stock_location_kind" NOT NULL DEFAULT 'CENTRAL';

-- Existing branch warehouses are counters; chain warehouses remain central until
-- an administrator explicitly identifies a preparation kitchen.
UPDATE warehouses SET kind = 'COUNTER' WHERE branch_id IS NOT NULL;

-- CreateTable
CREATE TABLE "inventory_unit_conversions" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "name_key" TEXT NOT NULL,
    "base_unit_id" UUID NOT NULL,
    "inventory_item_id" UUID,
    "factor" DECIMAL(18,6) NOT NULL,
    "example" TEXT NOT NULL DEFAULT '',
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "lock_version" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "inventory_unit_conversions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "inventory_lots" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "inventory_item_id" UUID NOT NULL,
    "warehouse_id" UUID NOT NULL,
    "manufacture_date" DATE,
    "expiry_date" DATE,
    "quantity" DECIMAL(12,3) NOT NULL,
    "reserved_quantity" DECIMAL(12,3) NOT NULL DEFAULT 0,
    "unit_cost" DECIMAL(18,6) NOT NULL,
    "quality" "inventory_lot_quality" NOT NULL,
    "is_locked" BOOLEAN NOT NULL DEFAULT false,
    "lock_version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "inventory_lots_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "inventory_receipts" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "warehouse_id" UUID NOT NULL,
    "document" TEXT NOT NULL,
    "note" TEXT NOT NULL DEFAULT '',
    "received_by" UUID NOT NULL,
    "received_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "purchase_order_id" UUID,

    CONSTRAINT "inventory_receipts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "inventory_receipt_lines" (
    "id" UUID NOT NULL,
    "receipt_id" UUID NOT NULL,
    "lot_id" UUID,
    "quantity" DECIMAL(12,3) NOT NULL,
    "note" TEXT NOT NULL DEFAULT '',
    "purchase_line_id" UUID,

    CONSTRAINT "inventory_receipt_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "inventory_movements" (
    "id" UUID NOT NULL,
    "lot_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "quantity" DECIMAL(12,3) NOT NULL,
    "balance_after" DECIMAL(12,3) NOT NULL,
    "reference_id" UUID NOT NULL,
    "actor_id" UUID NOT NULL,
    "reason" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "inventory_movements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "inventory_counts" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "lot_id" UUID NOT NULL,
    "date" DATE NOT NULL,
    "shift" TEXT,
    "theoretical" DECIMAL(12,3) NOT NULL,
    "counted" DECIMAL(12,3) NOT NULL,
    "variance" DECIMAL(12,3) NOT NULL,
    "unit_cost" DECIMAL(18,6) NOT NULL,
    "lot_version" INTEGER NOT NULL,
    "reason" TEXT NOT NULL,
    "note" TEXT NOT NULL DEFAULT '',
    "counted_by" UUID NOT NULL,
    "approved_by" UUID,
    "approved_at" TIMESTAMPTZ(3),
    "status" "inventory_count_status" NOT NULL DEFAULT 'PENDING',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "inventory_counts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "inventory_stock_policies" (
    "id" UUID NOT NULL,
    "warehouse_id" UUID NOT NULL,
    "inventory_item_id" UUID NOT NULL,
    "minimum" DECIMAL(12,3) NOT NULL,
    "lock_version" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "inventory_stock_policies_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "inventory_suppliers" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "name_key" TEXT NOT NULL,
    "tax_code" TEXT NOT NULL,
    "province" TEXT NOT NULL,
    "address" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "contact_person" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "partner_since" DATE NOT NULL,
    "payment_term" TEXT NOT NULL,
    "food_safety_standard" TEXT NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "lock_version" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "inventory_suppliers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "inventory_purchase_orders" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "supplier_id" UUID NOT NULL,
    "warehouse_id" UUID NOT NULL,
    "order_date" DATE NOT NULL,
    "expected_delivery" DATE NOT NULL,
    "payment_term" TEXT NOT NULL,
    "discount" DECIMAL(18,2) NOT NULL,
    "shipping" DECIMAL(18,2) NOT NULL,
    "tax" DECIMAL(18,2) NOT NULL,
    "paid" DECIMAL(18,2) NOT NULL,
    "subtotal" DECIMAL(18,2) NOT NULL,
    "total" DECIMAL(18,2) NOT NULL,
    "note" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "lock_version" INTEGER NOT NULL DEFAULT 0,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "inventory_purchase_orders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "inventory_purchase_lines" (
    "id" UUID NOT NULL,
    "purchase_order_id" UUID NOT NULL,
    "inventory_item_id" UUID NOT NULL,
    "ordered_quantity" DECIMAL(12,3) NOT NULL,
    "received_quantity" DECIMAL(12,3) NOT NULL DEFAULT 0,
    "unit_price" DECIMAL(18,6) NOT NULL,

    CONSTRAINT "inventory_purchase_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "inventory_batches" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "warehouse_id" UUID NOT NULL,
    "recipe_id" UUID NOT NULL,
    "recipe_snapshot" JSONB NOT NULL,
    "shift" TEXT NOT NULL,
    "planned_quantity" DECIMAL(12,3) NOT NULL,
    "actual_quantity" DECIMAL(12,3),
    "waste_quantity" DECIMAL(12,3),
    "expiry_date" DATE,
    "status" TEXT NOT NULL DEFAULT 'PROCESSING',
    "quality" TEXT NOT NULL DEFAULT 'UNCHECKED',
    "operator_id" UUID NOT NULL,
    "approver_id" UUID,
    "lock_version" INTEGER NOT NULL DEFAULT 0,
    "output_lot_id" UUID,
    "started_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completed_at" TIMESTAMPTZ(3),

    CONSTRAINT "inventory_batches_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "inventory_batch_inputs" (
    "id" UUID NOT NULL,
    "batch_id" UUID NOT NULL,
    "lot_id" UUID NOT NULL,
    "planned_quantity" DECIMAL(12,3) NOT NULL,
    "actual_quantity" DECIMAL(12,3),

    CONSTRAINT "inventory_batch_inputs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "inventory_transfers" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "source_id" UUID NOT NULL,
    "destination_id" UUID NOT NULL,
    "plan_id" UUID,
    "date" DATE NOT NULL,
    "shift" TEXT NOT NULL,
    "sender_id" UUID NOT NULL,
    "receiver_id" UUID,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "discrepancy_reason" TEXT NOT NULL DEFAULT '',
    "lock_version" INTEGER NOT NULL DEFAULT 0,
    "sent_at" TIMESTAMPTZ(3),
    "received_at" TIMESTAMPTZ(3),

    CONSTRAINT "inventory_transfers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "inventory_transfer_lines" (
    "id" UUID NOT NULL,
    "transfer_id" UUID NOT NULL,
    "lot_id" UUID NOT NULL,
    "proposed_quantity" DECIMAL(12,3) NOT NULL,
    "sent_quantity" DECIMAL(12,3) NOT NULL DEFAULT 0,
    "received_quantity" DECIMAL(12,3),
    "destination_lot_id" UUID,

    CONSTRAINT "inventory_transfer_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "inventory_plans" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "warehouse_id" UUID NOT NULL,
    "date" DATE NOT NULL,
    "shift" TEXT NOT NULL,
    "expected_cups" INTEGER NOT NULL,
    "note" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "created_by" UUID NOT NULL,
    "approved_by" UUID,
    "lock_version" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "inventory_plans_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "inventory_plan_lines" (
    "id" UUID NOT NULL,
    "plan_id" UUID NOT NULL,
    "inventory_item_id" UUID NOT NULL,
    "quantity" DECIMAL(12,3) NOT NULL,
    "approved_quantity" DECIMAL(12,3),

    CONSTRAINT "inventory_plan_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "inventory_fixed_plans" (
    "id" UUID NOT NULL,
    "warehouse_id" UUID NOT NULL,
    "inventory_item_id" UUID NOT NULL,
    "fixed_cups_per_day" INTEGER NOT NULL,
    "fixed_quantity" DECIMAL(12,3) NOT NULL,
    "updated_by" UUID NOT NULL,
    "lock_version" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "inventory_fixed_plans_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "inventory_plan_overrides" (
    "id" UUID NOT NULL,
    "warehouse_id" UUID NOT NULL,
    "inventory_item_id" UUID NOT NULL,
    "extra_cups" INTEGER NOT NULL,
    "extra_quantity" DECIMAL(12,3) NOT NULL,
    "start_date" DATE NOT NULL,
    "end_date" DATE NOT NULL,
    "reason" TEXT NOT NULL,
    "created_by" UUID NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "lock_version" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "inventory_plan_overrides_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "inventory_settings" (
    "id" TEXT NOT NULL,
    "value" JSONB NOT NULL,
    "lock_version" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "inventory_settings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "inventory_reconciliations" (
    "id" UUID NOT NULL,
    "warehouse_id" UUID NOT NULL,
    "date" DATE NOT NULL,
    "shift" TEXT NOT NULL,
    "opener_id" UUID NOT NULL,
    "counted_by" UUID NOT NULL,
    "approved_by" UUID,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "note" TEXT NOT NULL,
    "handover_reason" TEXT NOT NULL,
    "lock_version" INTEGER NOT NULL DEFAULT 0,
    "count_ids" UUID[],

    CONSTRAINT "inventory_reconciliations_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "inventory_unit_conversions_name_key_key" ON "inventory_unit_conversions"("name_key");

-- CreateIndex
CREATE INDEX "inventory_lots_warehouse_id_expiry_date_idx" ON "inventory_lots"("warehouse_id", "expiry_date");

-- CreateIndex
-- Each intake/delivery has its own immutable lot identity. Supplier lot codes may
-- recur across partial receipts; receipt codes and transitions prevent replay.
CREATE INDEX "inventory_lots_warehouse_id_inventory_item_id_code_idx" ON "inventory_lots"("warehouse_id", "inventory_item_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "inventory_receipts_code_key" ON "inventory_receipts"("code");

-- CreateIndex
CREATE UNIQUE INDEX "inventory_receipt_lines_lot_id_key" ON "inventory_receipt_lines"("lot_id");

-- CreateIndex
CREATE INDEX "inventory_movements_lot_id_created_at_idx" ON "inventory_movements"("lot_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "inventory_movements_reference_id_lot_id_kind_key" ON "inventory_movements"("reference_id", "lot_id", "kind");

-- CreateIndex
CREATE UNIQUE INDEX "inventory_counts_code_key" ON "inventory_counts"("code");

-- CreateIndex
CREATE INDEX "inventory_counts_lot_id_status_idx" ON "inventory_counts"("lot_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "inventory_stock_policies_warehouse_id_inventory_item_id_key" ON "inventory_stock_policies"("warehouse_id", "inventory_item_id");

-- CreateIndex
CREATE UNIQUE INDEX "inventory_suppliers_code_key" ON "inventory_suppliers"("code");

-- CreateIndex
CREATE UNIQUE INDEX "inventory_suppliers_name_key_key" ON "inventory_suppliers"("name_key");

-- CreateIndex
CREATE UNIQUE INDEX "inventory_purchase_orders_code_key" ON "inventory_purchase_orders"("code");

-- CreateIndex
CREATE INDEX "inventory_purchase_orders_warehouse_id_status_idx" ON "inventory_purchase_orders"("warehouse_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "inventory_purchase_lines_purchase_order_id_inventory_item_i_key" ON "inventory_purchase_lines"("purchase_order_id", "inventory_item_id");

-- CreateIndex
CREATE UNIQUE INDEX "inventory_batches_code_key" ON "inventory_batches"("code");

-- CreateIndex
CREATE UNIQUE INDEX "inventory_batches_output_lot_id_key" ON "inventory_batches"("output_lot_id");

-- CreateIndex
CREATE INDEX "inventory_batches_warehouse_id_status_idx" ON "inventory_batches"("warehouse_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "inventory_batch_inputs_batch_id_lot_id_key" ON "inventory_batch_inputs"("batch_id", "lot_id");

-- CreateIndex
CREATE UNIQUE INDEX "inventory_transfers_code_key" ON "inventory_transfers"("code");

-- CreateIndex
CREATE INDEX "inventory_transfers_destination_id_status_idx" ON "inventory_transfers"("destination_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "inventory_transfer_lines_transfer_id_lot_id_key" ON "inventory_transfer_lines"("transfer_id", "lot_id");

-- CreateIndex
CREATE UNIQUE INDEX "inventory_plans_code_key" ON "inventory_plans"("code");

-- CreateIndex
CREATE UNIQUE INDEX "inventory_plan_lines_plan_id_inventory_item_id_key" ON "inventory_plan_lines"("plan_id", "inventory_item_id");

-- CreateIndex
CREATE UNIQUE INDEX "inventory_fixed_plans_warehouse_id_inventory_item_id_key" ON "inventory_fixed_plans"("warehouse_id", "inventory_item_id");

-- CreateIndex
CREATE INDEX "inventory_plan_overrides_warehouse_id_start_date_end_date_idx" ON "inventory_plan_overrides"("warehouse_id", "start_date", "end_date");

-- CreateIndex
CREATE UNIQUE INDEX "inventory_reconciliations_warehouse_id_date_shift_key" ON "inventory_reconciliations"("warehouse_id", "date", "shift");

-- AddForeignKey
ALTER TABLE "inventory_unit_conversions" ADD CONSTRAINT "inventory_unit_conversions_base_unit_id_fkey" FOREIGN KEY ("base_unit_id") REFERENCES "units"("unit_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_unit_conversions" ADD CONSTRAINT "inventory_unit_conversions_inventory_item_id_fkey" FOREIGN KEY ("inventory_item_id") REFERENCES "inventory_items"("inventory_item_id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_lots" ADD CONSTRAINT "inventory_lots_inventory_item_id_fkey" FOREIGN KEY ("inventory_item_id") REFERENCES "inventory_items"("inventory_item_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_lots" ADD CONSTRAINT "inventory_lots_warehouse_id_fkey" FOREIGN KEY ("warehouse_id") REFERENCES "warehouses"("warehouse_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_receipts" ADD CONSTRAINT "inventory_receipts_warehouse_id_fkey" FOREIGN KEY ("warehouse_id") REFERENCES "warehouses"("warehouse_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_receipts" ADD CONSTRAINT "inventory_receipts_purchase_order_id_fkey" FOREIGN KEY ("purchase_order_id") REFERENCES "inventory_purchase_orders"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_receipt_lines" ADD CONSTRAINT "inventory_receipt_lines_receipt_id_fkey" FOREIGN KEY ("receipt_id") REFERENCES "inventory_receipts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_receipt_lines" ADD CONSTRAINT "inventory_receipt_lines_lot_id_fkey" FOREIGN KEY ("lot_id") REFERENCES "inventory_lots"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_receipt_lines" ADD CONSTRAINT "inventory_receipt_lines_purchase_line_id_fkey" FOREIGN KEY ("purchase_line_id") REFERENCES "inventory_purchase_lines"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_movements" ADD CONSTRAINT "inventory_movements_lot_id_fkey" FOREIGN KEY ("lot_id") REFERENCES "inventory_lots"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_counts" ADD CONSTRAINT "inventory_counts_lot_id_fkey" FOREIGN KEY ("lot_id") REFERENCES "inventory_lots"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_stock_policies" ADD CONSTRAINT "inventory_stock_policies_warehouse_id_fkey" FOREIGN KEY ("warehouse_id") REFERENCES "warehouses"("warehouse_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_stock_policies" ADD CONSTRAINT "inventory_stock_policies_inventory_item_id_fkey" FOREIGN KEY ("inventory_item_id") REFERENCES "inventory_items"("inventory_item_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_purchase_orders" ADD CONSTRAINT "inventory_purchase_orders_supplier_id_fkey" FOREIGN KEY ("supplier_id") REFERENCES "inventory_suppliers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_purchase_orders" ADD CONSTRAINT "inventory_purchase_orders_warehouse_id_fkey" FOREIGN KEY ("warehouse_id") REFERENCES "warehouses"("warehouse_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_purchase_lines" ADD CONSTRAINT "inventory_purchase_lines_purchase_order_id_fkey" FOREIGN KEY ("purchase_order_id") REFERENCES "inventory_purchase_orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_purchase_lines" ADD CONSTRAINT "inventory_purchase_lines_inventory_item_id_fkey" FOREIGN KEY ("inventory_item_id") REFERENCES "inventory_items"("inventory_item_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_batches" ADD CONSTRAINT "inventory_batches_warehouse_id_fkey" FOREIGN KEY ("warehouse_id") REFERENCES "warehouses"("warehouse_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_batches" ADD CONSTRAINT "inventory_batches_output_lot_id_fkey" FOREIGN KEY ("output_lot_id") REFERENCES "inventory_lots"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_batch_inputs" ADD CONSTRAINT "inventory_batch_inputs_batch_id_fkey" FOREIGN KEY ("batch_id") REFERENCES "inventory_batches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_batch_inputs" ADD CONSTRAINT "inventory_batch_inputs_lot_id_fkey" FOREIGN KEY ("lot_id") REFERENCES "inventory_lots"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_transfers" ADD CONSTRAINT "inventory_transfers_source_id_fkey" FOREIGN KEY ("source_id") REFERENCES "warehouses"("warehouse_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_transfers" ADD CONSTRAINT "inventory_transfers_destination_id_fkey" FOREIGN KEY ("destination_id") REFERENCES "warehouses"("warehouse_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_transfers" ADD CONSTRAINT "inventory_transfers_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "inventory_plans"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_transfer_lines" ADD CONSTRAINT "inventory_transfer_lines_transfer_id_fkey" FOREIGN KEY ("transfer_id") REFERENCES "inventory_transfers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_transfer_lines" ADD CONSTRAINT "inventory_transfer_lines_lot_id_fkey" FOREIGN KEY ("lot_id") REFERENCES "inventory_lots"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_transfer_lines" ADD CONSTRAINT "inventory_transfer_lines_destination_lot_id_fkey" FOREIGN KEY ("destination_lot_id") REFERENCES "inventory_lots"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_plans" ADD CONSTRAINT "inventory_plans_warehouse_id_fkey" FOREIGN KEY ("warehouse_id") REFERENCES "warehouses"("warehouse_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_plan_lines" ADD CONSTRAINT "inventory_plan_lines_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "inventory_plans"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_plan_lines" ADD CONSTRAINT "inventory_plan_lines_inventory_item_id_fkey" FOREIGN KEY ("inventory_item_id") REFERENCES "inventory_items"("inventory_item_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_fixed_plans" ADD CONSTRAINT "inventory_fixed_plans_warehouse_id_fkey" FOREIGN KEY ("warehouse_id") REFERENCES "warehouses"("warehouse_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_fixed_plans" ADD CONSTRAINT "inventory_fixed_plans_inventory_item_id_fkey" FOREIGN KEY ("inventory_item_id") REFERENCES "inventory_items"("inventory_item_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_plan_overrides" ADD CONSTRAINT "inventory_plan_overrides_warehouse_id_fkey" FOREIGN KEY ("warehouse_id") REFERENCES "warehouses"("warehouse_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_plan_overrides" ADD CONSTRAINT "inventory_plan_overrides_inventory_item_id_fkey" FOREIGN KEY ("inventory_item_id") REFERENCES "inventory_items"("inventory_item_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Preserve stock and workflow invariants even for concurrent or non-HTTP writers.
CREATE TABLE inventory_threshold_mutes (
  id uuid PRIMARY KEY, inventory_item_id uuid NOT NULL REFERENCES inventory_items(inventory_item_id),
  warehouse_id uuid REFERENCES warehouses(warehouse_id), scope_key text NOT NULL,
  reason text NOT NULL, is_active boolean NOT NULL DEFAULT true, updated_by uuid NOT NULL REFERENCES users(user_id),
  updated_at timestamptz(3) NOT NULL, lock_version integer NOT NULL DEFAULT 0,
  CONSTRAINT in_threshold_mute_scope CHECK ((warehouse_id IS NULL AND scope_key = 'ALL') OR (warehouse_id IS NOT NULL AND scope_key = warehouse_id::text)),
  CONSTRAINT in_threshold_mute_values CHECK (lock_version >= 0 AND length(btrim(reason)) > 0),
  CONSTRAINT inventory_threshold_mutes_inventory_item_id_scope_key_key UNIQUE (inventory_item_id, scope_key)
);
ALTER TABLE inventory_unit_conversions ADD CONSTRAINT in_conversion_values CHECK (factor > 0 AND lock_version >= 0 AND length(btrim(name)) > 0);
ALTER TABLE inventory_lots ADD CONSTRAINT in_lot_values CHECK (quantity >= 0 AND reserved_quantity >= 0 AND reserved_quantity <= quantity AND unit_cost >= 0 AND lock_version >= 0
  AND (manufacture_date IS NULL OR expiry_date IS NULL OR expiry_date > manufacture_date));
ALTER TABLE inventory_receipt_lines ADD CONSTRAINT in_receipt_line_values CHECK (quantity >= 0 AND ((quantity > 0 AND lot_id IS NOT NULL) OR (quantity = 0 AND lot_id IS NULL AND purchase_line_id IS NOT NULL AND length(btrim(note)) > 0)));
ALTER TABLE inventory_movements ADD CONSTRAINT in_movement_values CHECK (balance_after >= 0 AND (
  (kind IN ('RECEIPT', 'PRODUCTION_OUTPUT', 'TRANSFER_IN') AND quantity > 0) OR
  (kind IN ('USE', 'WASTE', 'PRODUCTION', 'TRANSFER_OUT') AND quantity < 0) OR kind = 'COUNT'));
ALTER TABLE inventory_counts ADD CONSTRAINT in_count_values CHECK (theoretical >= 0 AND counted >= 0 AND variance = theoretical - counted AND unit_cost >= 0 AND lot_version >= 0
  AND ((status = 'PENDING' AND approved_by IS NULL AND approved_at IS NULL) OR (status = 'APPROVED' AND approved_by IS NOT NULL AND approved_at IS NOT NULL AND approved_by <> counted_by)));
ALTER TABLE inventory_stock_policies ADD CONSTRAINT in_policy_values CHECK (minimum >= 0 AND lock_version >= 0);
ALTER TABLE inventory_suppliers ADD CONSTRAINT in_supplier_values CHECK (lock_version >= 0 AND length(btrim(code)) > 0 AND length(btrim(name)) > 0);
ALTER TABLE inventory_purchase_orders ADD CONSTRAINT in_po_values CHECK (expected_delivery >= order_date AND discount >= 0 AND shipping >= 0 AND tax >= 0 AND subtotal >= discount AND total = subtotal - discount + shipping + tax AND paid >= 0 AND paid <= total AND lock_version >= 0 AND status IN ('DRAFT', 'PLACED', 'PARTIAL', 'RECEIVED', 'CANCELLED'));
ALTER TABLE inventory_purchase_lines ADD CONSTRAINT in_po_line_values CHECK (ordered_quantity > 0 AND received_quantity BETWEEN 0 AND ordered_quantity AND unit_price >= 0);
ALTER TABLE inventory_batches ADD CONSTRAINT in_batch_values CHECK (planned_quantity > 0 AND (actual_quantity IS NULL OR actual_quantity > 0) AND (waste_quantity IS NULL OR waste_quantity >= 0) AND lock_version >= 0
  AND status IN ('PROCESSING', 'HELD', 'COMPLETED', 'CANCELLED') AND quality IN ('UNCHECKED', 'PASS', 'FAIL')
  AND ((actual_quantity IS NULL AND completed_at IS NULL AND output_lot_id IS NULL) OR (actual_quantity IS NOT NULL AND completed_at IS NOT NULL AND output_lot_id IS NOT NULL AND approver_id IS NOT NULL)));
ALTER TABLE inventory_batch_inputs ADD CONSTRAINT in_batch_input_values CHECK (planned_quantity > 0 AND (actual_quantity IS NULL OR actual_quantity >= 0));
ALTER TABLE inventory_transfers ADD CONSTRAINT in_transfer_values CHECK (source_id <> destination_id AND lock_version >= 0 AND status IN ('DRAFT', 'PENDING_DISPATCH', 'IN_TRANSIT', 'RECEIVED', 'DISCREPANCY')
  AND ((status IN ('DRAFT', 'PENDING_DISPATCH') AND sent_at IS NULL AND received_at IS NULL) OR (status = 'IN_TRANSIT' AND sent_at IS NOT NULL AND received_at IS NULL) OR
  (status IN ('RECEIVED', 'DISCREPANCY') AND sent_at IS NOT NULL AND received_at IS NOT NULL AND receiver_id IS NOT NULL)));
ALTER TABLE inventory_transfer_lines ADD CONSTRAINT in_transfer_line_values CHECK (proposed_quantity > 0 AND sent_quantity >= 0 AND sent_quantity <= proposed_quantity AND (received_quantity IS NULL OR received_quantity BETWEEN 0 AND sent_quantity));
ALTER TABLE inventory_plans ADD CONSTRAINT in_plan_values CHECK (expected_cups >= 0 AND lock_version >= 0 AND status IN ('DRAFT', 'PENDING', 'APPROVED') AND ((status = 'APPROVED' AND approved_by IS NOT NULL AND approved_by <> created_by) OR (status <> 'APPROVED' AND approved_by IS NULL)));
ALTER TABLE inventory_plan_lines ADD CONSTRAINT in_plan_line_values CHECK (quantity > 0 AND (approved_quantity IS NULL OR approved_quantity >= 0));
ALTER TABLE inventory_fixed_plans ADD CONSTRAINT in_fixed_plan_values CHECK (fixed_cups_per_day >= 0 AND fixed_quantity >= 0 AND lock_version >= 0);
ALTER TABLE inventory_plan_overrides ADD CONSTRAINT in_override_values CHECK (extra_cups >= 0 AND extra_quantity > 0 AND end_date >= start_date AND lock_version >= 0 AND status IN ('ACTIVE', 'EXPIRED', 'PROMOTED'));
ALTER TABLE inventory_settings ADD CONSTRAINT in_settings_version CHECK (lock_version >= 0);
ALTER TABLE inventory_reconciliations ADD CONSTRAINT in_reconciliation_values CHECK (lock_version >= 0 AND cardinality(count_ids) > 0 AND status IN ('DRAFT', 'PENDING', 'APPROVED')
  AND ((status = 'APPROVED' AND approved_by IS NOT NULL AND approved_by <> counted_by) OR (status <> 'APPROVED' AND approved_by IS NULL)));
ALTER TABLE inventory_reconciliations ADD CONSTRAINT in_reconciliation_warehouse_fk FOREIGN KEY (warehouse_id) REFERENCES warehouses(warehouse_id);
ALTER TABLE inventory_batches ADD CONSTRAINT in_batch_recipe_fk FOREIGN KEY (recipe_id) REFERENCES recipes(recipe_id);

-- New internal tables must not become public through Supabase's API roles.
DO $block$
DECLARE table_name text; api_role text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY['inventory_threshold_mutes', 'inventory_unit_conversions', 'inventory_lots', 'inventory_receipts', 'inventory_receipt_lines', 'inventory_movements', 'inventory_counts', 'inventory_stock_policies', 'inventory_suppliers', 'inventory_purchase_orders', 'inventory_purchase_lines', 'inventory_batches', 'inventory_batch_inputs', 'inventory_transfers', 'inventory_transfer_lines', 'inventory_plans', 'inventory_plan_lines', 'inventory_fixed_plans', 'inventory_plan_overrides', 'inventory_settings', 'inventory_reconciliations'] LOOP
    EXECUTE format('REVOKE ALL ON TABLE %I FROM PUBLIC', table_name);
    FOREACH api_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = api_role) THEN
        EXECUTE format('REVOKE ALL ON TABLE %I FROM %I', table_name, api_role);
      END IF;
    END LOOP;
  END LOOP;
END $block$;
