CREATE TABLE sales_returns (
 id UUID PRIMARY KEY, order_id UUID NOT NULL REFERENCES orders(order_id) ON DELETE RESTRICT ON UPDATE CASCADE,
 replacement_order_id UUID UNIQUE REFERENCES orders(order_id) ON DELETE RESTRICT ON UPDATE CASCADE,
 status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','APPROVED','REJECTED','COMPLETED')),
 mode TEXT NOT NULL CHECK (mode IN ('REFUND','EXCHANGE')), reason TEXT NOT NULL,
 lines JSONB NOT NULL, replacement_lines JSONB NOT NULL,
 return_value_vnd INTEGER NOT NULL CHECK (return_value_vnd >= 0),
 replacement_value_vnd INTEGER NOT NULL CHECK (replacement_value_vnd >= 0),
 created_by_id UUID NOT NULL REFERENCES users(user_id) ON DELETE RESTRICT ON UPDATE CASCADE,
 decided_by_id UUID REFERENCES users(user_id) ON DELETE RESTRICT ON UPDATE CASCADE, decision_reason TEXT, decided_at TIMESTAMPTZ(3),
 completed_at TIMESTAMPTZ(3), completed_by_id UUID REFERENCES users(user_id) ON DELETE RESTRICT ON UPDATE CASCADE,
 refund_ids UUID[] NOT NULL DEFAULT '{}', lock_version INTEGER NOT NULL DEFAULT 0,
 created_at TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX sales_returns_order_id_status_idx ON sales_returns(order_id,status);


REVOKE ALL ON TABLE sales_returns FROM PUBLIC;
DO $$
DECLARE api_role text;
BEGIN
  FOREACH api_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = api_role) THEN
      EXECUTE format('REVOKE ALL ON TABLE sales_returns FROM %I', api_role);
    END IF;
  END LOOP;
END $$;
