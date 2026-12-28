-- RET concurrency and legacy data.

-- 1. Refunds of a return made by the first RET release carry the key
--    sales-return:<return_id>:<payment_id> and no reference. They are linked to their return
--    through refund_ids (not return_reference_id: the payment may still refund the rest of the
--    return with a referenced refund) when the payment belongs to the return's order and all
--    refunds of the return stay within its amount. Anything else is left for a manual check.
WITH legacy AS (
  SELECT r.refund_id, sr.return_id, r.amount_vnd
  FROM refunds r
  JOIN payments p ON p.payment_id = r.payment_id
  JOIN sales_returns sr
    ON r.idempotency_key = 'sales-return:' || sr.return_id::text || ':' || r.payment_id::text
   AND sr.order_id = p.order_id
  WHERE r.return_reference_id IS NULL
    AND NOT (r.refund_id = ANY(sr.refund_ids))
), per_return AS (
  SELECT sr.return_id,
         sr.refund_vnd,
         (SELECT array_agg(l.refund_id ORDER BY l.refund_id) FROM legacy l
           WHERE l.return_id = sr.return_id) AS legacy_ids,
         (SELECT sum(l.amount_vnd) FROM legacy l WHERE l.return_id = sr.return_id) AS legacy_vnd,
         (SELECT coalesce(sum(x.amount_vnd), 0) FROM refunds x
           WHERE x.return_reference_id = sr.return_id OR x.refund_id = ANY(sr.refund_ids)
         ) AS linked_vnd
  FROM sales_returns sr
  WHERE sr.return_id IN (SELECT return_id FROM legacy)
)
UPDATE sales_returns sr
SET refund_ids = sr.refund_ids || pr.legacy_ids
FROM per_return pr
WHERE sr.return_id = pr.return_id
  AND pr.linked_vnd + pr.legacy_vnd <= pr.refund_vnd;

-- 2. A replacement order serves one exchange only. Stop with the duplicates listed if any exist:
--    they must be reconciled by hand before the constraint can be added.
DO $$
DECLARE duplicates TEXT;
BEGIN
  SELECT string_agg(replacement_order_id::text, ', ') INTO duplicates
  FROM (
    SELECT replacement_order_id FROM sales_returns
    WHERE replacement_order_id IS NOT NULL
    GROUP BY replacement_order_id HAVING count(*) > 1
  ) d;
  IF duplicates IS NOT NULL THEN
    RAISE EXCEPTION 'Replacement orders linked to several returns: %', duplicates;
  END IF;
END $$;
CREATE UNIQUE INDEX sales_returns_replacement_order_id_key
  ON sales_returns (replacement_order_id) WHERE replacement_order_id IS NOT NULL;
