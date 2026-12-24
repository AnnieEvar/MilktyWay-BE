-- POS-01–06 + M01 (doc/modules/order/09-pos-drafts.md): carts held at the counter.
CREATE TABLE "pos_drafts" (
    "draft_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "client_request_id" UUID,
    "branch_id" UUID NOT NULL,
    "terminal_id" UUID NOT NULL,
    "shift_id" UUID,
    "channel" TEXT NOT NULL,
    "label" TEXT NOT NULL DEFAULT '',
    "customer_phone" TEXT,
    "promotion_codes" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "note" TEXT NOT NULL DEFAULT '',
    "lines" JSONB NOT NULL,
    "cup_count" INTEGER NOT NULL,
    "subtotal_vnd" INTEGER,
    "search_text" TEXT NOT NULL DEFAULT '',
    "status" TEXT NOT NULL DEFAULT 'HELD',
    "held_by" UUID NOT NULL,
    "held_at" TIMESTAMPTZ(3) NOT NULL,
    "claimed_by" UUID,
    "claimed_terminal_id" UUID,
    "claimed_shift_id" UUID,
    "claim_expires_at" TIMESTAMPTZ(3),
    "converted_order_id" UUID,
    "converted_at" TIMESTAMPTZ(3),
    "discarded_by" UUID,
    "discarded_at" TIMESTAMPTZ(3),
    "discard_reason" TEXT,
    "lock_version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "pos_drafts_pkey" PRIMARY KEY ("draft_id")
);
CREATE TABLE "pos_draft_sequences" (
    "branch_id" UUID NOT NULL,
    "last_value" INTEGER NOT NULL,
    CONSTRAINT "pos_draft_sequences_pkey" PRIMARY KEY ("branch_id")
);
CREATE UNIQUE INDEX "pos_drafts_code_key" ON "pos_drafts"("code");
CREATE UNIQUE INDEX "pos_drafts_client_request_id_key" ON "pos_drafts"("client_request_id");
CREATE UNIQUE INDEX "pos_drafts_converted_order_id_key" ON "pos_drafts"("converted_order_id");
CREATE INDEX "pos_drafts_branch_id_status_held_at_idx" ON "pos_drafts"("branch_id", "status", "held_at");
CREATE INDEX "pos_drafts_terminal_id_status_idx" ON "pos_drafts"("terminal_id", "status");
ALTER TABLE "pos_drafts" ADD CONSTRAINT "pos_drafts_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("branch_id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "pos_drafts" ADD CONSTRAINT "pos_drafts_terminal_id_fkey" FOREIGN KEY ("terminal_id") REFERENCES "pos_terminals"("terminal_id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "pos_drafts" ADD CONSTRAINT "pos_drafts_held_by_fkey" FOREIGN KEY ("held_by") REFERENCES "users"("user_id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "pos_drafts" ADD CONSTRAINT "pos_drafts_claimed_by_fkey" FOREIGN KEY ("claimed_by") REFERENCES "users"("user_id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "pos_drafts" ADD CONSTRAINT "pos_drafts_converted_order_id_fkey" FOREIGN KEY ("converted_order_id") REFERENCES "orders"("order_id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "pos_draft_sequences" ADD CONSTRAINT "pos_draft_sequences_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("branch_id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE pos_drafts ADD CONSTRAINT pos_drafts_values_check CHECK (
  channel IN ('COUNTER', 'TAKEAWAY') AND status IN ('HELD', 'CLAIMED', 'CONVERTED', 'DISCARDED')
  AND cup_count > 0 AND (subtotal_vnd IS NULL OR subtotal_vnd >= 0) AND lock_version >= 0
  AND length(label) <= 60 AND jsonb_typeof(lines) = 'array'
  AND ((status = 'CLAIMED') = (claimed_by IS NOT NULL AND claim_expires_at IS NOT NULL))
  AND ((status = 'CONVERTED') = (converted_order_id IS NOT NULL))
  AND ((status = 'DISCARDED') = (discarded_at IS NOT NULL)));

DO $block$
DECLARE table_name text; api_role text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY['pos_drafts','pos_draft_sequences'] LOOP
    EXECUTE format('REVOKE ALL ON TABLE %I FROM PUBLIC', table_name);
    FOREACH api_role IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = api_role) THEN EXECUTE format('REVOKE ALL ON TABLE %I FROM %I', table_name, api_role); END IF;
    END LOOP;
  END LOOP;
END $block$;
