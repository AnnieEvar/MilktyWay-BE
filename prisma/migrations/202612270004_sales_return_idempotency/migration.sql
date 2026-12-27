ALTER TABLE sales_returns
  ADD COLUMN idempotency_key UUID,
  ADD COLUMN request_hash TEXT,
  ADD CONSTRAINT sales_returns_request_check CHECK (
    (idempotency_key IS NULL AND request_hash IS NULL)
    OR (idempotency_key IS NOT NULL AND request_hash IS NOT NULL AND char_length(request_hash) = 64)
  ),
  ADD CONSTRAINT sales_returns_version_check CHECK (lock_version >= 0);
CREATE UNIQUE INDEX sales_returns_idempotency_key_key ON sales_returns(idempotency_key);
