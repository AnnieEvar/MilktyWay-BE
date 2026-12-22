-- AlterTable
ALTER TABLE "inventory_receipt_lines" ADD COLUMN     "quality_at_receipt" "inventory_lot_quality";

-- AlterTable
ALTER TABLE "inventory_purchase_orders" ADD COLUMN     "credit_vnd" DECIMAL(18,2) NOT NULL DEFAULT 0,
ADD COLUMN     "refunded_vnd" DECIMAL(18,2) NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "inventory_purchase_lines" ADD COLUMN     "credited_quantity" DECIMAL(12,3) NOT NULL DEFAULT 0,
ADD COLUMN     "credited_vnd" DECIMAL(18,2) NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "inventory_shortages" (
    "id" UUID NOT NULL,
    "client_request_id" UUID NOT NULL,
    "branch_id" UUID,
    "warehouse_id" UUID,
    "inventory_item_id" UUID,
    "product_id" UUID,
    "quantity_needed" DECIMAL(12,3),
    "reason" TEXT NOT NULL,
    "priority" TEXT NOT NULL DEFAULT 'NORMAL',
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "resolution" TEXT NOT NULL DEFAULT '',
    "reported_by" UUID NOT NULL,
    "handled_by" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "lock_version" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "inventory_shortages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "inventory_supplier_returns" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "purchase_order_id" UUID NOT NULL,
    "warehouse_id" UUID NOT NULL,
    "settlement" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "credit_vnd" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "created_by" UUID NOT NULL,
    "confirmed_by" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "confirmed_at" TIMESTAMPTZ(3),
    "lock_version" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "inventory_supplier_returns_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "inventory_supplier_return_lines" (
    "id" UUID NOT NULL,
    "return_id" UUID NOT NULL,
    "receipt_line_id" UUID NOT NULL,
    "lot_id" UUID NOT NULL,
    "quantity" DECIMAL(12,3) NOT NULL,
    "credit_vnd" DECIMAL(18,2) NOT NULL DEFAULT 0,

    CONSTRAINT "inventory_supplier_return_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "inventory_supplier_refunds" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "purchase_order_id" UUID NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "reason" TEXT NOT NULL,
    "recorded_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "inventory_supplier_refunds_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "inventory_shortages_client_request_id_key" ON "inventory_shortages"("client_request_id");

-- CreateIndex
CREATE INDEX "inventory_shortages_branch_id_status_created_at_idx" ON "inventory_shortages"("branch_id", "status", "created_at");

-- CreateIndex
CREATE INDEX "inventory_shortages_warehouse_id_status_created_at_idx" ON "inventory_shortages"("warehouse_id", "status", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "inventory_supplier_returns_code_key" ON "inventory_supplier_returns"("code");

-- CreateIndex
CREATE INDEX "inventory_supplier_returns_purchase_order_id_status_idx" ON "inventory_supplier_returns"("purchase_order_id", "status");

-- CreateIndex
CREATE INDEX "inventory_supplier_return_lines_receipt_line_id_idx" ON "inventory_supplier_return_lines"("receipt_line_id");

-- CreateIndex
CREATE UNIQUE INDEX "inventory_supplier_return_lines_return_id_receipt_line_id_key" ON "inventory_supplier_return_lines"("return_id", "receipt_line_id");

-- CreateIndex
CREATE UNIQUE INDEX "inventory_supplier_refunds_code_key" ON "inventory_supplier_refunds"("code");

-- CreateIndex
CREATE INDEX "inventory_supplier_refunds_purchase_order_id_created_at_idx" ON "inventory_supplier_refunds"("purchase_order_id", "created_at");

-- AddForeignKey
ALTER TABLE "inventory_supplier_return_lines" ADD CONSTRAINT "inventory_supplier_return_lines_return_id_fkey" FOREIGN KEY ("return_id") REFERENCES "inventory_supplier_returns"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Recover historical inspection outcomes only from immutable business audit.
-- Current lot QC may have changed; unknown outcomes remain NULL and do not get scored.
UPDATE inventory_receipt_lines l SET quality_at_receipt =
  CASE entry.value->>'quality' WHEN 'PASS' THEN 'PASS'::inventory_lot_quality WHEN 'QUARANTINE' THEN 'QUARANTINE'::inventory_lot_quality ELSE NULL END
FROM inventory_receipts r JOIN audit_logs a ON a.target_id = r.id AND a.action = 'IN_PURCHASE_RECEIVED'
CROSS JOIN LATERAL jsonb_array_elements(COALESCE(a.details #> '{after,submission,lines}', '[]'::jsonb)) entry(value)
WHERE l.receipt_id = r.id AND l.purchase_line_id::text = entry.value->>'purchaseLineId';
UPDATE inventory_receipt_lines l SET quality_at_receipt =
  CASE entry.value #>> '{lot,quality}' WHEN 'PASS' THEN 'PASS'::inventory_lot_quality WHEN 'QUARANTINE' THEN 'QUARANTINE'::inventory_lot_quality ELSE NULL END
FROM inventory_receipts r JOIN audit_logs a ON a.target_id = r.id AND a.action = 'IN_STOCK_RECEIVED'
CROSS JOIN LATERAL jsonb_array_elements(COALESCE(a.details #> '{after,lines}', '[]'::jsonb)) entry(value)
WHERE l.receipt_id = r.id AND l.lot_id::text = entry.value #>> '{lot,id}' AND l.quality_at_receipt IS NULL;

ALTER TABLE inventory_shortages
  ADD CONSTRAINT in_shortage_location CHECK (num_nonnulls(branch_id, warehouse_id) = 1),
  ADD CONSTRAINT in_shortage_target CHECK (num_nonnulls(inventory_item_id, product_id) = 1 AND (quantity_needed IS NULL OR (quantity_needed > 0 AND inventory_item_id IS NOT NULL))),
  ADD CONSTRAINT in_shortage_state CHECK (status IN ('OPEN','ACKNOWLEDGED','RESOLVED','REJECTED') AND priority IN ('NORMAL','URGENT') AND lock_version >= 0 AND length(btrim(reason)) > 0 AND
    ((status = 'OPEN' AND handled_by IS NULL) OR (status <> 'OPEN' AND handled_by IS NOT NULL AND length(btrim(resolution)) > 0))),
  ADD FOREIGN KEY (branch_id) REFERENCES branches(branch_id),
  ADD FOREIGN KEY (warehouse_id) REFERENCES warehouses(warehouse_id),
  ADD FOREIGN KEY (inventory_item_id) REFERENCES inventory_items(inventory_item_id),
  ADD FOREIGN KEY (product_id) REFERENCES products(product_id),
  ADD FOREIGN KEY (reported_by) REFERENCES users(user_id),
  ADD FOREIGN KEY (handled_by) REFERENCES users(user_id);
ALTER TABLE inventory_supplier_returns
  ADD CONSTRAINT in_supplier_return_state CHECK (status IN ('DRAFT','CONFIRMED','CANCELLED') AND settlement IN ('REPLACEMENT','CREDIT') AND lock_version >= 0 AND credit_vnd >= 0 AND length(btrim(reason)) > 0 AND
    ((status = 'CONFIRMED' AND confirmed_by IS NOT NULL AND confirmed_at IS NOT NULL) OR (status <> 'CONFIRMED' AND confirmed_by IS NULL AND confirmed_at IS NULL AND credit_vnd = 0))),
  ADD FOREIGN KEY (purchase_order_id) REFERENCES inventory_purchase_orders(id),
  ADD FOREIGN KEY (warehouse_id) REFERENCES warehouses(warehouse_id),
  ADD FOREIGN KEY (created_by) REFERENCES users(user_id),
  ADD FOREIGN KEY (confirmed_by) REFERENCES users(user_id);
ALTER TABLE inventory_supplier_return_lines
  ADD CONSTRAINT in_supplier_return_line_values CHECK (quantity > 0 AND credit_vnd >= 0),
  ADD FOREIGN KEY (receipt_line_id) REFERENCES inventory_receipt_lines(id),
  ADD FOREIGN KEY (lot_id) REFERENCES inventory_lots(id);
ALTER TABLE inventory_supplier_refunds
  ADD CONSTRAINT in_supplier_refund_values CHECK (amount > 0 AND length(btrim(reason)) > 0),
  ADD FOREIGN KEY (purchase_order_id) REFERENCES inventory_purchase_orders(id),
  ADD FOREIGN KEY (recorded_by) REFERENCES users(user_id);
ALTER TABLE inventory_purchase_orders ADD CONSTRAINT in_purchase_credit_values CHECK (credit_vnd >= 0 AND credit_vnd <= total - shipping AND refunded_vnd >= 0 AND refunded_vnd <= paid);
ALTER TABLE inventory_purchase_lines ADD CONSTRAINT in_purchase_line_credit_values CHECK (credited_quantity >= 0 AND credited_quantity <= ordered_quantity AND credited_vnd >= 0);
ALTER TABLE inventory_movements DROP CONSTRAINT in_movement_values;
ALTER TABLE inventory_movements ADD CONSTRAINT in_movement_values CHECK (balance_after >= 0 AND (
  (kind IN ('RECEIPT','PRODUCTION_OUTPUT','TRANSFER_IN') AND quantity > 0) OR
  (kind IN ('USE','WASTE','PRODUCTION','TRANSFER_OUT','SUPPLIER_RETURN') AND quantity < 0) OR kind = 'COUNT'));

DO $block$
DECLARE table_name text; api_role text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY['inventory_shortages','inventory_supplier_returns','inventory_supplier_return_lines','inventory_supplier_refunds'] LOOP
    EXECUTE format('REVOKE ALL ON TABLE %I FROM PUBLIC', table_name);
    FOREACH api_role IN ARRAY ARRAY['anon','authenticated'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = api_role) THEN EXECUTE format('REVOKE ALL ON TABLE %I FROM %I', table_name, api_role); END IF;
    END LOOP;
  END LOOP;
END $block$;
