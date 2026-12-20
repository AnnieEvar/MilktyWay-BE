ALTER TABLE payments ADD COLUMN idempotency_key TEXT, ADD COLUMN request_hash TEXT;
CREATE UNIQUE INDEX payments_idempotency_key_key ON payments(idempotency_key);
-- One pending collection per order; serializable settlement also prevents double collection.
CREATE UNIQUE INDEX payments_one_pending_per_order ON payments(order_id) WHERE status = 'PENDING';
ALTER TABLE payments ADD CONSTRAINT payments_idempotency_pair_check CHECK
  ((idempotency_key IS NULL) = (request_hash IS NULL));

CREATE TABLE refunds (
  refund_id UUID NOT NULL PRIMARY KEY,
  payment_id UUID NOT NULL REFERENCES payments(payment_id) ON DELETE RESTRICT ON UPDATE CASCADE,
  amount_vnd INTEGER NOT NULL CHECK (amount_vnd > 0),
  reason TEXT NOT NULL CHECK (length(btrim(reason)) > 0),
  approved_by_id UUID NOT NULL REFERENCES users(user_id) ON DELETE RESTRICT ON UPDATE CASCADE,
  shift_id UUID REFERENCES cash_shifts(shift_id) ON DELETE RESTRICT ON UPDATE CASCADE,
  idempotency_key TEXT NOT NULL,
  created_at TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX refunds_idempotency_key_key ON refunds(idempotency_key);
CREATE INDEX refunds_payment_id_idx ON refunds(payment_id);
CREATE INDEX refunds_shift_id_idx ON refunds(shift_id);

-- Match existing modules: new tables are not exposed through Supabase's Data API.
DO $$ DECLARE api_role TEXT;
BEGIN
  FOREACH api_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = api_role) THEN
      EXECUTE format('REVOKE ALL ON TABLE refunds FROM %I', api_role);
    END IF;
  END LOOP;
END $$;
