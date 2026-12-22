-- OR-3 (doc/modules/order/07-stock-and-invoices.md): real cost of goods of a completed order.
ALTER TABLE "orders" ADD COLUMN "cost_of_goods_vnd" INTEGER;
ALTER TABLE orders ADD CONSTRAINT orders_cost_of_goods_check
  CHECK (cost_of_goods_vnd IS NULL OR (cost_of_goods_vnd >= 0 AND status = 'COMPLETED'));

-- OR-3 invoices: one per order, numbered HD-{branch}-{000001} per branch.
CREATE TABLE "invoices" (
    "invoice_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "order_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "issued_at" TIMESTAMPTZ(3) NOT NULL,
    "issued_by" UUID NOT NULL,
    "buyer_name" TEXT,
    "buyer_tax_code" TEXT,
    "buyer_address" TEXT,
    "buyer_email" TEXT,
    "subtotal_vnd" INTEGER NOT NULL,
    "discount_vnd" INTEGER NOT NULL,
    "shipping_fee_vnd" INTEGER NOT NULL,
    "total_vnd" INTEGER NOT NULL,
    CONSTRAINT "invoices_pkey" PRIMARY KEY ("invoice_id")
);
CREATE TABLE "invoice_sequences" (
    "branch_id" UUID NOT NULL,
    "last_value" INTEGER NOT NULL,
    CONSTRAINT "invoice_sequences_pkey" PRIMARY KEY ("branch_id")
);
CREATE UNIQUE INDEX "invoices_code_key" ON "invoices"("code");
CREATE UNIQUE INDEX "invoices_order_id_key" ON "invoices"("order_id");
CREATE INDEX "invoices_branch_id_issued_at_idx" ON "invoices"("branch_id", "issued_at");
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("order_id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("branch_id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_issued_by_fkey" FOREIGN KEY ("issued_by") REFERENCES "users"("user_id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "invoice_sequences" ADD CONSTRAINT "invoice_sequences_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("branch_id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE invoices ADD CONSTRAINT invoices_amounts_check CHECK (
  subtotal_vnd >= 0 AND discount_vnd >= 0 AND shipping_fee_vnd >= 0
  AND total_vnd = subtotal_vnd - discount_vnd + shipping_fee_vnd);
ALTER TABLE invoices ADD CONSTRAINT invoices_tax_code_check
  CHECK (buyer_tax_code IS NULL OR buyer_tax_code ~ '^[0-9]{10}([0-9]{3})?$');
ALTER TABLE invoice_sequences ADD CONSTRAINT invoice_sequences_value_check CHECK (last_value > 0);

DO $block$
DECLARE table_name text; api_role text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY['invoices','invoice_sequences'] LOOP
    EXECUTE format('REVOKE ALL ON TABLE %I FROM PUBLIC', table_name);
    FOREACH api_role IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = api_role) THEN EXECUTE format('REVOKE ALL ON TABLE %I FROM %I', table_name, api_role); END IF;
    END LOOP;
  END LOOP;
END $block$;
