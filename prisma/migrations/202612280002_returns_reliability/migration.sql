-- RET reliability: the refund plan reserved on approval, idempotent creation and the priced
-- replacement of an exchange. Points: the earn rate of each order.

ALTER TABLE sales_returns
  -- [{ paymentId, method, amountVnd }] reserved on approval; refunds carry return_reference_id.
  ADD COLUMN refund_plan JSONB NOT NULL DEFAULT '[]',
  ADD COLUMN replacement_subtotal_vnd INTEGER,
  ADD COLUMN idempotency_key TEXT,
  ADD COLUMN request_hash TEXT,
  ADD CONSTRAINT sales_returns_idempotency_check
    CHECK ((idempotency_key IS NULL) = (request_hash IS NULL));
CREATE UNIQUE INDEX sales_returns_requester_idempotency_key
  ON sales_returns (requested_by, idempotency_key) WHERE idempotency_key IS NOT NULL;

-- Points per order: the VND spent per point when the order earned them (10.000 or 20.000).
ALTER TABLE orders ADD COLUMN loyalty_spend_per_point_vnd INTEGER
  CHECK (loyalty_spend_per_point_vnd IS NULL OR loyalty_spend_per_point_vnd > 0);
