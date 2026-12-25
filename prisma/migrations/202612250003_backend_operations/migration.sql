ALTER TABLE users ADD COLUMN reassignment_branch_id UUID REFERENCES branches(branch_id);

WITH role_changes AS (
  SELECT DISTINCT ON (target_id) target_id, created_at
  FROM audit_logs
  WHERE action = 'USER_ACCESS_UPDATED' AND details->>'previousRole' <> details->>'role'
  ORDER BY target_id, created_at DESC, audit_id DESC
), previous_branches AS (
  SELECT a.user_id, (array_agg(DISTINCT a.branch_id))[1] AS branch_id
  FROM role_changes c JOIN staff_assignments a
    ON a.user_id = c.target_id AND a.ended_at <= c.created_at
    AND a.ended_at >= c.created_at - interval '10 seconds'
  GROUP BY a.user_id
  HAVING count(DISTINCT a.branch_id) = 1 AND count(*) = count(a.branch_id)
)
UPDATE users u SET reassignment_branch_id = b.branch_id
FROM previous_branches b
WHERE u.user_id = b.user_id AND u.role IN ('POS_STAFF', 'INVENTORY_STAFF')
  AND NOT EXISTS (SELECT 1 FROM staff_assignments a WHERE a.user_id = u.user_id AND a.ended_at IS NULL);

ALTER TABLE inventory_batches DROP CONSTRAINT in_batch_values;
UPDATE inventory_batches SET status = 'FAILED', lock_version = lock_version + 1
WHERE status = 'HELD' AND quality = 'FAIL' AND actual_quantity IS NOT NULL;
ALTER TABLE inventory_batches ADD CONSTRAINT in_batch_values CHECK (planned_quantity > 0 AND (actual_quantity IS NULL OR actual_quantity > 0) AND (waste_quantity IS NULL OR waste_quantity >= 0) AND lock_version >= 0
  AND status IN ('PROCESSING', 'HELD', 'COMPLETED', 'FAILED', 'CANCELLED') AND quality IN ('UNCHECKED', 'PASS', 'FAIL')
  AND ((actual_quantity IS NULL AND completed_at IS NULL AND output_lot_id IS NULL) OR (actual_quantity IS NOT NULL AND completed_at IS NOT NULL AND output_lot_id IS NOT NULL AND approver_id IS NOT NULL)));

ALTER TABLE inventory_supplier_returns DROP CONSTRAINT in_supplier_return_state;
ALTER TABLE inventory_supplier_returns ADD CONSTRAINT in_supplier_return_state
CHECK (status IN ('DRAFT','CONFIRMED','CANCELLED') AND settlement IN ('REPLACEMENT','CREDIT','RETURN_ONLY') AND lock_version >= 0 AND credit_vnd >= 0 AND length(btrim(reason)) > 0 AND
    ((status = 'CONFIRMED' AND confirmed_by IS NOT NULL AND confirmed_at IS NOT NULL) OR (status <> 'CONFIRMED' AND confirmed_by IS NULL AND confirmed_at IS NULL AND credit_vnd = 0)));

CREATE TABLE permission_matrix (
    id VARCHAR(10) PRIMARY KEY CHECK (id = 'staff'),
    lock_version INTEGER NOT NULL DEFAULT 0 CHECK (lock_version >= 0),
    overrides JSONB NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(overrides) = 'object')
);
INSERT INTO permission_matrix(id) VALUES ('staff');

CREATE TABLE staff_password_resets (
    user_id UUID PRIMARY KEY REFERENCES users(user_id) ON DELETE CASCADE,
    challenge_id UUID NOT NULL UNIQUE,
    code_hash TEXT NOT NULL,
    expires_at TIMESTAMPTZ(3) NOT NULL,
    consumed_at TIMESTAMPTZ(3),
    attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 5)
);

ALTER TABLE cash_shifts ADD COLUMN handover JSONB;
ALTER TABLE audit_logs ADD COLUMN target_type TEXT, ADD COLUMN branch_id UUID, ADD COLUMN warehouse_id UUID;
CREATE INDEX audit_logs_branch_id_created_at_idx ON audit_logs(branch_id, created_at);
CREATE INDEX audit_logs_warehouse_id_created_at_idx ON audit_logs(warehouse_id, created_at);
CREATE INDEX audit_logs_actor_id_created_at_idx ON audit_logs(actor_id, created_at);

CREATE TABLE shared_files (
    id UUID PRIMARY KEY,
    owner_id UUID NOT NULL,
    name TEXT NOT NULL,
    purpose TEXT NOT NULL CHECK (purpose IN ('PROFILE', 'CHAIN_SETTINGS', 'RECEIPT', 'LOT_CERTIFICATE', 'EXPENSE', 'GENERAL')),
    content_type TEXT NOT NULL,
    size_bytes INTEGER NOT NULL CHECK (size_bytes > 0),
    state TEXT NOT NULL CHECK (state IN ('UPLOADING', 'READY', 'DELETING')),
    created_at TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
ALTER TABLE users ADD COLUMN avatar_file_id UUID REFERENCES shared_files(id) ON DELETE RESTRICT;
ALTER TABLE inventory_receipts ADD COLUMN attachment_file_id UUID REFERENCES shared_files(id) ON DELETE RESTRICT;
ALTER TABLE inventory_lots ADD COLUMN certificate_file_id UUID REFERENCES shared_files(id) ON DELETE RESTRICT;
ALTER TABLE expenses ADD COLUMN attachment_file_id UUID REFERENCES shared_files(id) ON DELETE RESTRICT;

ALTER TABLE inventory_transfers
  ADD COLUMN discrepancy_resolution TEXT,
  ADD COLUMN resolved_at TIMESTAMPTZ(3),
  ADD COLUMN resolved_by UUID REFERENCES users(user_id),
  ADD CONSTRAINT in_transfer_resolution CHECK (
    (resolved_by IS NULL AND resolved_at IS NULL AND discrepancy_resolution IS NULL)
    OR (resolved_by IS NOT NULL AND resolved_at IS NOT NULL AND discrepancy_resolution IS NOT NULL
      AND status = 'RECEIVED' AND length(btrim(discrepancy_resolution)) > 0)
  );

ALTER TABLE refunds ADD COLUMN return_reference_id UUID;
CREATE UNIQUE INDEX refunds_payment_id_return_reference_id_key ON refunds(payment_id, return_reference_id);
CREATE TABLE customer_return_stock_postings (
    return_id UUID PRIMARY KEY,
    order_id UUID NOT NULL REFERENCES orders(order_id),
    items JSONB NOT NULL,
    created_at TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX customer_return_stock_postings_order_id_idx ON customer_return_stock_postings(order_id);
ALTER TABLE inventory_movements DROP CONSTRAINT in_movement_values;
ALTER TABLE inventory_movements ADD CONSTRAINT in_movement_values CHECK (balance_after >= 0 AND (
  (kind IN ('RECEIPT','PRODUCTION_OUTPUT','TRANSFER_IN','CUSTOMER_RETURN') AND quantity > 0) OR
  (kind IN ('USE','WASTE','PRODUCTION','TRANSFER_OUT','SUPPLIER_RETURN') AND quantity < 0) OR kind = 'COUNT'));

REVOKE ALL ON TABLE permission_matrix, staff_password_resets, shared_files, customer_return_stock_postings FROM PUBLIC;
DO $$
DECLARE api_role text;
BEGIN
  FOREACH api_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = api_role) THEN
      EXECUTE format('REVOKE ALL ON TABLE permission_matrix, staff_password_resets, shared_files, customer_return_stock_postings FROM %I', api_role);
    END IF;
  END LOOP;
END $$;
