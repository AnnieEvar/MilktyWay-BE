-- CreateEnum
CREATE TYPE "order_status" AS ENUM ('AWAITING_PAYMENT', 'PENDING_CONFIRMATION', 'CONFIRMED', 'PREPARING', 'READY', 'DELIVERING', 'COMPLETED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "order_cancel_reason" AS ENUM ('CUSTOMER_REQUEST', 'STORE_REJECTED', 'STORE_CANCELLED', 'OUT_OF_STOCK', 'DELIVERY_FAILED', 'PAYMENT_EXPIRED', 'CONFIRMATION_TIMEOUT');

-- CreateEnum
CREATE TYPE "payment_method" AS ENUM ('CASH', 'CARD', 'BANK_TRANSFER', 'MOMO', 'COD');

-- CreateEnum
CREATE TYPE "order_payment_status" AS ENUM ('UNPAID', 'PAID', 'VOIDED', 'PARTIALLY_REFUNDED', 'REFUNDED');

-- CreateEnum
CREATE TYPE "payment_status" AS ENUM ('PENDING', 'SUCCEEDED', 'FAILED', 'CANCELLED', 'VOIDED');

-- CreateEnum
CREATE TYPE "order_actor_type" AS ENUM ('STAFF', 'CUSTOMER', 'SYSTEM');

-- CreateEnum
CREATE TYPE "cancel_request_status" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

-- CreateEnum
CREATE TYPE "member_tier" AS ENUM ('BRONZE', 'SILVER', 'GOLD', 'VIP');

-- CreateEnum
CREATE TYPE "loyalty_transaction_type" AS ENUM ('EARN', 'REVOKE', 'REDEEM', 'ADJUST');

-- CreateTable
CREATE TABLE "orders" (
    "order_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "queue_number" INTEGER NOT NULL,
    "business_date" DATE NOT NULL,
    "branch_id" UUID NOT NULL,
    "channel" "sales_channel" NOT NULL,
    "status" "order_status" NOT NULL,
    "cancel_reason" "order_cancel_reason",
    "cancel_note" TEXT,
    "payment_method" "payment_method" NOT NULL,
    "payment_status" "order_payment_status" NOT NULL,
    "customer_id" UUID,
    "customer_name" TEXT,
    "customer_phone" TEXT,
    "member_tier" "member_tier",
    "recipient_name" TEXT,
    "recipient_phone" TEXT,
    "delivery_address" TEXT,
    "note" TEXT NOT NULL DEFAULT '',
    "subtotal_vnd" INTEGER NOT NULL,
    "member_discount_vnd" INTEGER NOT NULL DEFAULT 0,
    "shipping_fee_vnd" INTEGER NOT NULL DEFAULT 0,
    "total_vnd" INTEGER NOT NULL,
    "terminal_id" UUID,
    "shift_id" UUID,
    "created_by" UUID,
    "idempotency_key" TEXT NOT NULL,
    "request_hash" TEXT NOT NULL,
    "confirm_due_at" TIMESTAMPTZ(3),
    "payment_due_at" TIMESTAMPTZ(3),
    "confirmed_at" TIMESTAMPTZ(3),
    "ready_at" TIMESTAMPTZ(3),
    "completed_at" TIMESTAMPTZ(3),
    "cancelled_at" TIMESTAMPTZ(3),
    "lock_version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "orders_pkey" PRIMARY KEY ("order_id")
);

-- CreateTable
CREATE TABLE "order_items" (
    "order_item_id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "line_no" INTEGER NOT NULL,
    "variant_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "product_code" TEXT NOT NULL,
    "product_name" TEXT NOT NULL,
    "product_type" "product_type" NOT NULL,
    "sku" TEXT NOT NULL,
    "size_code" "size_code" NOT NULL,
    "quantity" INTEGER NOT NULL,
    "base_price_vnd" INTEGER NOT NULL,
    "unit_price_vnd" INTEGER NOT NULL,
    "line_total_vnd" INTEGER NOT NULL,
    "discount_vnd" INTEGER NOT NULL DEFAULT 0,
    "note" TEXT NOT NULL DEFAULT '',
    "combo_items" JSONB NOT NULL DEFAULT '[]',

    CONSTRAINT "order_items_pkey" PRIMARY KEY ("order_item_id")
);

-- CreateTable
CREATE TABLE "order_item_options" (
    "order_item_option_id" UUID NOT NULL,
    "order_item_id" UUID NOT NULL,
    "option_value_id" UUID NOT NULL,
    "option_group_code" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "unit_price_vnd" INTEGER NOT NULL,
    "is_default_applied" BOOLEAN NOT NULL DEFAULT false,
    "sort_order" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "order_item_options_pkey" PRIMARY KEY ("order_item_option_id")
);

-- CreateTable
CREATE TABLE "order_status_events" (
    "order_status_event_id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "from_status" "order_status",
    "to_status" "order_status" NOT NULL,
    "actor_type" "order_actor_type" NOT NULL,
    "actor_id" UUID,
    "reason" TEXT,
    "note" TEXT NOT NULL DEFAULT '',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "order_status_events_pkey" PRIMARY KEY ("order_status_event_id")
);

-- CreateTable
CREATE TABLE "order_cancel_requests" (
    "cancel_request_id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "customer_id" UUID NOT NULL,
    "reason" TEXT NOT NULL,
    "status" "cancel_request_status" NOT NULL DEFAULT 'PENDING',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reviewed_by" UUID,
    "reviewed_at" TIMESTAMPTZ(3),
    "review_note" TEXT,

    CONSTRAINT "order_cancel_requests_pkey" PRIMARY KEY ("cancel_request_id")
);

-- CreateTable
CREATE TABLE "order_sequences" (
    "branch_id" UUID NOT NULL,
    "business_date" DATE NOT NULL,
    "last_value" INTEGER NOT NULL,

    CONSTRAINT "order_sequences_pkey" PRIMARY KEY ("branch_id","business_date")
);

-- CreateTable
CREATE TABLE "payments" (
    "payment_id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "method" "payment_method" NOT NULL,
    "status" "payment_status" NOT NULL,
    "amount_vnd" INTEGER NOT NULL,
    "tendered_vnd" INTEGER,
    "change_vnd" INTEGER,
    "shift_id" UUID,
    "provider_ref" TEXT,
    "expires_at" TIMESTAMPTZ(3),
    "failure_reason" TEXT,
    "created_by" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completed_at" TIMESTAMPTZ(3),
    "voided_at" TIMESTAMPTZ(3),
    "voided_by" UUID,

    CONSTRAINT "payments_pkey" PRIMARY KEY ("payment_id")
);

-- CreateTable
CREATE TABLE "loyalty_transactions" (
    "loyalty_transaction_id" UUID NOT NULL,
    "customer_id" UUID NOT NULL,
    "order_id" UUID,
    "type" "loyalty_transaction_type" NOT NULL,
    "points" INTEGER NOT NULL,
    "note" TEXT NOT NULL DEFAULT '',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "loyalty_transactions_pkey" PRIMARY KEY ("loyalty_transaction_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "orders_code_key" ON "orders"("code");

-- CreateIndex
CREATE UNIQUE INDEX "orders_idempotency_key_key" ON "orders"("idempotency_key");

-- CreateIndex
CREATE INDEX "orders_branch_id_status_created_at_idx" ON "orders"("branch_id", "status", "created_at");

-- CreateIndex
CREATE INDEX "orders_customer_id_created_at_idx" ON "orders"("customer_id", "created_at");

-- CreateIndex
CREATE INDEX "orders_recipient_phone_created_at_idx" ON "orders"("recipient_phone", "created_at");

-- CreateIndex
CREATE INDEX "orders_customer_phone_created_at_idx" ON "orders"("customer_phone", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "order_items_order_id_line_no_key" ON "order_items"("order_id", "line_no");

-- CreateIndex
CREATE INDEX "order_status_events_order_id_created_at_idx" ON "order_status_events"("order_id", "created_at");

-- CreateIndex
CREATE INDEX "order_cancel_requests_order_id_created_at_idx" ON "order_cancel_requests"("order_id", "created_at");

-- CreateIndex
CREATE INDEX "order_cancel_requests_status_created_at_idx" ON "order_cancel_requests"("status", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "payments_provider_ref_key" ON "payments"("provider_ref");

-- CreateIndex
CREATE INDEX "payments_order_id_idx" ON "payments"("order_id");

-- CreateIndex
CREATE INDEX "payments_shift_id_status_idx" ON "payments"("shift_id", "status");

-- CreateIndex
CREATE INDEX "loyalty_transactions_customer_id_created_at_idx" ON "loyalty_transactions"("customer_id", "created_at");

-- AddForeignKey
ALTER TABLE "orders" ADD CONSTRAINT "orders_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("branch_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "orders" ADD CONSTRAINT "orders_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("customer_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "orders" ADD CONSTRAINT "orders_terminal_id_fkey" FOREIGN KEY ("terminal_id") REFERENCES "pos_terminals"("terminal_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "orders" ADD CONSTRAINT "orders_shift_id_fkey" FOREIGN KEY ("shift_id") REFERENCES "cash_shifts"("shift_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("order_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_variant_id_fkey" FOREIGN KEY ("variant_id") REFERENCES "product_variants"("variant_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("product_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_item_options" ADD CONSTRAINT "order_item_options_order_item_id_fkey" FOREIGN KEY ("order_item_id") REFERENCES "order_items"("order_item_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_item_options" ADD CONSTRAINT "order_item_options_option_value_id_fkey" FOREIGN KEY ("option_value_id") REFERENCES "option_values"("option_value_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_status_events" ADD CONSTRAINT "order_status_events_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("order_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_cancel_requests" ADD CONSTRAINT "order_cancel_requests_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("order_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_cancel_requests" ADD CONSTRAINT "order_cancel_requests_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("customer_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_sequences" ADD CONSTRAINT "order_sequences_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("branch_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("order_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_shift_id_fkey" FOREIGN KEY ("shift_id") REFERENCES "cash_shifts"("shift_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loyalty_transactions" ADD CONSTRAINT "loyalty_transactions_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("customer_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loyalty_transactions" ADD CONSTRAINT "loyalty_transactions_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("order_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- Constraints Prisma cannot express (doc/modules/order/02-data-model.md §5)
-- ---------------------------------------------------------------------------

-- orders: money and numbering
ALTER TABLE orders ADD CONSTRAINT orders_amounts_check CHECK (
  subtotal_vnd >= 0 AND member_discount_vnd >= 0 AND shipping_fee_vnd >= 0 AND total_vnd >= 0
  AND member_discount_vnd <= subtotal_vnd
  AND total_vnd = GREATEST(0, subtotal_vnd - member_discount_vnd + shipping_fee_vnd));
ALTER TABLE orders ADD CONSTRAINT orders_queue_number_check CHECK (queue_number > 0);

-- orders: the channel decides which columns are required
ALTER TABLE orders ADD CONSTRAINT orders_channel_check CHECK (
  (channel = 'ONLINE'
     AND recipient_name IS NOT NULL AND recipient_phone IS NOT NULL AND delivery_address IS NOT NULL
     AND terminal_id IS NULL AND shift_id IS NULL AND created_by IS NULL)
  OR (channel IN ('COUNTER', 'TAKEAWAY')
     AND terminal_id IS NOT NULL AND shift_id IS NOT NULL AND created_by IS NOT NULL
     AND recipient_name IS NULL AND recipient_phone IS NULL AND delivery_address IS NULL
     AND shipping_fee_vnd = 0));
ALTER TABLE orders ADD CONSTRAINT orders_phone_check CHECK (
  (recipient_phone IS NULL OR recipient_phone ~ '^0[0-9]{9}$')
  AND (customer_phone IS NULL OR customer_phone ~ '^0[0-9]{9}$'));

-- orders: a cancel reason goes with the cancelled status
ALTER TABLE orders ADD CONSTRAINT orders_cancel_check CHECK (
  (status = 'CANCELLED') = (cancel_reason IS NOT NULL AND cancelled_at IS NOT NULL));

-- orders: sweeping overdue orders
CREATE INDEX orders_confirm_due_idx ON orders (confirm_due_at) WHERE status = 'PENDING_CONFIRMATION';
CREATE INDEX orders_payment_due_idx ON orders (payment_due_at) WHERE status = 'AWAITING_PAYMENT';

-- order items and options
ALTER TABLE order_items ADD CONSTRAINT order_items_numbers_check CHECK (
  line_no >= 1 AND quantity BETWEEN 1 AND 99
  AND base_price_vnd >= 0 AND unit_price_vnd >= base_price_vnd
  AND line_total_vnd = unit_price_vnd * quantity
  AND discount_vnd BETWEEN 0 AND line_total_vnd);
ALTER TABLE order_item_options ADD CONSTRAINT order_item_options_numbers_check CHECK (
  quantity >= 1 AND unit_price_vnd >= 0);

-- cancel requests: at most one pending request per order
CREATE UNIQUE INDEX order_cancel_requests_one_pending_key
  ON order_cancel_requests (order_id) WHERE status = 'PENDING';
ALTER TABLE order_cancel_requests ADD CONSTRAINT order_cancel_requests_review_check CHECK (
  status <> 'REJECTED' OR review_note IS NOT NULL);

-- numbering
ALTER TABLE order_sequences ADD CONSTRAINT order_sequences_value_check CHECK (last_value > 0);

-- payments (module PA)
ALTER TABLE payments ADD CONSTRAINT payments_amount_check CHECK (
  amount_vnd > 0
  AND (tendered_vnd IS NULL OR tendered_vnd >= amount_vnd)
  AND (change_vnd IS NULL OR change_vnd = tendered_vnd - amount_vnd));
ALTER TABLE payments ADD CONSTRAINT payments_void_check CHECK (
  (status = 'VOIDED') = (voided_at IS NOT NULL));

-- loyalty (module PM): one transaction of each type per order
CREATE UNIQUE INDEX loyalty_transactions_order_type_key
  ON loyalty_transactions (order_id, type) WHERE order_id IS NOT NULL;
ALTER TABLE loyalty_transactions ADD CONSTRAINT loyalty_transactions_points_check CHECK (points <> 0);

-- order_status_events is append-only, whatever role connects
CREATE FUNCTION order_status_events_append_only() RETURNS trigger LANGUAGE plpgsql AS $fn$
BEGIN
  RAISE EXCEPTION 'order_status_events is append-only';
END $fn$;
CREATE TRIGGER order_status_events_append_only
  BEFORE UPDATE OR DELETE ON order_status_events
  FOR EACH ROW EXECUTE FUNCTION order_status_events_append_only();

-- Business data is accessed through Express, matching the AU/BR/CA migrations.
DO $block$
DECLARE api_role text;
BEGIN
  FOREACH api_role IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = api_role) THEN
      EXECUTE format('REVOKE ALL ON TABLE orders, order_items, order_item_options, order_status_events, order_cancel_requests, order_sequences, payments, loyalty_transactions FROM %I', api_role);
    END IF;
  END LOOP;
END $block$;
