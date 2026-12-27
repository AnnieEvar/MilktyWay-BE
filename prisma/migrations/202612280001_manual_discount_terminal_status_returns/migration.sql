-- M01: manual discount at the POS (cashier <= 10%, manager <= 100%, reason required).
ALTER TABLE orders
  ADD COLUMN manual_discount_vnd INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN manual_discount_percent SMALLINT,
  ADD COLUMN manual_discount_reason TEXT,
  ADD COLUMN manual_discount_by UUID REFERENCES users(user_id) ON DELETE RESTRICT,
  ADD CONSTRAINT orders_manual_discount_check CHECK (
    (manual_discount_vnd = 0 AND manual_discount_percent IS NULL AND manual_discount_reason IS NULL
      AND manual_discount_by IS NULL)
    OR (manual_discount_vnd > 0 AND manual_discount_percent BETWEEN 1 AND 100
      AND manual_discount_reason IS NOT NULL AND manual_discount_by IS NOT NULL)
  );
ALTER TABLE orders DROP CONSTRAINT orders_amounts_check;
ALTER TABLE orders ADD CONSTRAINT orders_amounts_check CHECK (
  subtotal_vnd >= 0 AND member_discount_vnd >= 0 AND promotion_discount_vnd >= 0
  AND manual_discount_vnd >= 0 AND shipping_fee_vnd >= 0 AND total_vnd >= 0
  AND member_discount_vnd + promotion_discount_vnd + manual_discount_vnd <= subtotal_vnd
  AND total_vnd = GREATEST(0, subtotal_vnd - member_discount_vnd - promotion_discount_vnd
    - manual_discount_vnd + shipping_fee_vnd));

-- SHIFT-01: suspend or resume a terminal with a reason and optimistic locking.
ALTER TABLE pos_terminals
  ADD COLUMN lock_version INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN status_reason TEXT,
  ADD COLUMN status_changed_at TIMESTAMPTZ(3),
  ADD COLUMN status_changed_by UUID REFERENCES users(user_id) ON DELETE RESTRICT;

-- RET-01..06: line returns and exchanges of completed orders.
CREATE TYPE sales_return_status AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'COMPLETED');
CREATE TYPE sales_return_mode AS ENUM ('REFUND', 'EXCHANGE');
CREATE TYPE sales_return_disposition AS ENUM ('DISCARD', 'NO_RESTOCK', 'RESTOCK');

CREATE TABLE sales_return_sequences (
  branch_id UUID PRIMARY KEY REFERENCES branches(branch_id) ON DELETE RESTRICT,
  last_value INTEGER NOT NULL
);

CREATE TABLE sales_returns (
  return_id UUID PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  order_id UUID NOT NULL REFERENCES orders(order_id) ON DELETE RESTRICT,
  branch_id UUID NOT NULL REFERENCES branches(branch_id) ON DELETE RESTRICT,
  status sales_return_status NOT NULL DEFAULT 'PENDING',
  mode sales_return_mode NOT NULL,
  reason TEXT NOT NULL,
  refund_vnd INTEGER NOT NULL CHECK (refund_vnd >= 0),
  replacement_lines JSONB NOT NULL DEFAULT '[]',
  replacement_total_vnd INTEGER,
  replacement_order_id UUID REFERENCES orders(order_id) ON DELETE RESTRICT,
  requested_by UUID NOT NULL REFERENCES users(user_id) ON DELETE RESTRICT,
  decided_by UUID REFERENCES users(user_id) ON DELETE RESTRICT,
  decided_at TIMESTAMPTZ(3),
  decision_note TEXT,
  completed_by UUID REFERENCES users(user_id) ON DELETE RESTRICT,
  completed_at TIMESTAMPTZ(3),
  refund_ids UUID[] NOT NULL DEFAULT '{}',
  lock_version INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT sales_returns_decision_check CHECK (
    (status = 'PENDING') = (decided_by IS NULL AND decided_at IS NULL)
  ),
  CONSTRAINT sales_returns_completion_check CHECK (
    (status = 'COMPLETED') = (completed_by IS NOT NULL AND completed_at IS NOT NULL)
  )
);
CREATE INDEX sales_returns_order_id_idx ON sales_returns(order_id);
CREATE INDEX sales_returns_branch_created_idx ON sales_returns(branch_id, created_at DESC);
CREATE INDEX sales_returns_status_idx ON sales_returns(status);

CREATE TABLE sales_return_lines (
  return_line_id UUID PRIMARY KEY,
  return_id UUID NOT NULL REFERENCES sales_returns(return_id) ON DELETE CASCADE,
  order_item_id UUID NOT NULL REFERENCES order_items(order_item_id) ON DELETE RESTRICT,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  amount_vnd INTEGER NOT NULL CHECK (amount_vnd >= 0),
  disposition sales_return_disposition NOT NULL,
  stock_items JSONB NOT NULL DEFAULT '[]',
  CONSTRAINT sales_return_lines_unique_item UNIQUE (return_id, order_item_id)
);
CREATE INDEX sales_return_lines_order_item_idx ON sales_return_lines(order_item_id);

REVOKE ALL ON TABLE sales_return_sequences, sales_returns, sales_return_lines FROM PUBLIC;
DO $$
DECLARE api_role text;
BEGIN
  FOREACH api_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = api_role) THEN
      EXECUTE format('REVOKE ALL ON TABLE sales_return_sequences, sales_returns, sales_return_lines FROM %I', api_role);
    END IF;
  END LOOP;
END $$;
