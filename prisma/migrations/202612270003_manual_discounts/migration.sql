ALTER TABLE orders
  ADD COLUMN manual_discount_vnd INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN manual_discount_reason TEXT;

ALTER TABLE orders DROP CONSTRAINT orders_amounts_check;
ALTER TABLE orders ADD CONSTRAINT orders_amounts_check CHECK (
  subtotal_vnd >= 0 AND member_discount_vnd >= 0 AND promotion_discount_vnd >= 0
  AND manual_discount_vnd >= 0 AND shipping_fee_vnd >= 0 AND total_vnd >= 0
  AND member_discount_vnd + promotion_discount_vnd + manual_discount_vnd <= subtotal_vnd
  AND total_vnd = subtotal_vnd - member_discount_vnd - promotion_discount_vnd - manual_discount_vnd + shipping_fee_vnd
);
ALTER TABLE orders ADD CONSTRAINT orders_manual_discount_reason_check CHECK (
  (manual_discount_vnd = 0 AND manual_discount_reason IS NULL)
  OR (manual_discount_vnd > 0 AND channel::text IN ('COUNTER','TAKEAWAY')
      AND manual_discount_reason IS NOT NULL AND char_length(trim(manual_discount_reason)) BETWEEN 1 AND 300)
);
