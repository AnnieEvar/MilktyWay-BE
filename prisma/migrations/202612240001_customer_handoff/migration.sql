-- Customer FE handoff 22/12/2026 (doc/modules/promotion/08-customer-account.md).

-- B01: a customer session is FULL (login) or LOOKUP (read orders of one verified phone).
ALTER TABLE "auth_sessions" ADD COLUMN "scope" TEXT NOT NULL DEFAULT 'FULL';
ALTER TABLE auth_sessions ADD CONSTRAINT auth_sessions_scope_check
  CHECK (scope IN ('FULL', 'LOOKUP') AND (scope = 'FULL' OR kind = 'CUSTOMER'));
ALTER TABLE otp_challenges ADD CONSTRAINT otp_challenges_purpose_check
  CHECK (purpose IN ('CUSTOMER_LOGIN', 'CUSTOMER_LOOKUP'));

-- B02: address book of a member.
CREATE TABLE "customer_addresses" (
    "address_id" UUID NOT NULL,
    "customer_id" UUID NOT NULL,
    "label" TEXT NOT NULL,
    "recipient_name" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "address" TEXT NOT NULL,
    "is_default" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "customer_addresses_pkey" PRIMARY KEY ("address_id")
);
CREATE INDEX "customer_addresses_customer_id_created_at_idx" ON "customer_addresses"("customer_id", "created_at");
CREATE UNIQUE INDEX customer_addresses_one_default ON customer_addresses (customer_id) WHERE is_default;
ALTER TABLE "customer_addresses" ADD CONSTRAINT "customer_addresses_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("customer_id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE customer_addresses ADD CONSTRAINT customer_addresses_values_check CHECK (
  length(btrim(label)) BETWEEN 1 AND 40 AND length(btrim(recipient_name)) BETWEEN 1 AND 120
  AND phone ~ '^0[0-9]{9}$' AND length(btrim(address)) BETWEEN 5 AND 300);

-- B03: favourite products of a member (chain-wide, availability shown per branch).
CREATE TABLE "customer_favorites" (
    "customer_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "customer_favorites_pkey" PRIMARY KEY ("customer_id", "product_id")
);
CREATE INDEX "customer_favorites_customer_id_created_at_idx" ON "customer_favorites"("customer_id", "created_at");
ALTER TABLE "customer_favorites" ADD CONSTRAINT "customer_favorites_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("customer_id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "customer_favorites" ADD CONSTRAINT "customer_favorites_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("product_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- B05: complaints about an order, answered by the branch.
CREATE TABLE "order_complaints" (
    "complaint_id" UUID NOT NULL,
    "customer_id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "category" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "response" TEXT,
    "responded_by" UUID,
    "responded_at" TIMESTAMPTZ(3),
    "lock_version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "order_complaints_pkey" PRIMARY KEY ("complaint_id")
);
CREATE INDEX "order_complaints_customer_id_created_at_idx" ON "order_complaints"("customer_id", "created_at");
CREATE INDEX "order_complaints_branch_id_status_created_at_idx" ON "order_complaints"("branch_id", "status", "created_at");
CREATE INDEX "order_complaints_order_id_idx" ON "order_complaints"("order_id");
ALTER TABLE "order_complaints" ADD CONSTRAINT "order_complaints_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("customer_id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "order_complaints" ADD CONSTRAINT "order_complaints_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("order_id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "order_complaints" ADD CONSTRAINT "order_complaints_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("branch_id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "order_complaints" ADD CONSTRAINT "order_complaints_responded_by_fkey" FOREIGN KEY ("responded_by") REFERENCES "users"("user_id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE order_complaints ADD CONSTRAINT order_complaints_values_check CHECK (
  category IN ('PRODUCT_QUALITY', 'WRONG_ITEM', 'MISSING_ITEM', 'DELIVERY', 'SERVICE', 'PAYMENT', 'OTHER')
  AND length(btrim(content)) BETWEEN 10 AND 2000
  AND status IN ('OPEN', 'RESOLVED', 'REJECTED') AND lock_version >= 0
  AND ((status = 'OPEN') = (responded_at IS NULL))
  AND ((status = 'OPEN') = (responded_by IS NULL))
  AND (status = 'OPEN' OR length(btrim(coalesce(response, ''))) > 0));

DO $block$
DECLARE table_name text; api_role text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY['customer_addresses','customer_favorites','order_complaints'] LOOP
    EXECUTE format('REVOKE ALL ON TABLE %I FROM PUBLIC', table_name);
    FOREACH api_role IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = api_role) THEN EXECUTE format('REVOKE ALL ON TABLE %I FROM %I', table_name, api_role); END IF;
    END LOOP;
  END LOOP;
END $block$;
