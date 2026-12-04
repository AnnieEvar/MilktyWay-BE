-- Extend the existing inventory items without replacing IDs or recipe references.
CREATE TYPE "inventory_item_group" AS ENUM ('TEA', 'DAIRY', 'SYRUP', 'TOPPING', 'PACKAGING', 'PREPARED');
ALTER TABLE inventory_items
  ADD COLUMN "group" inventory_item_group,
  ADD COLUMN name_key TEXT,
  ADD COLUMN minimum DECIMAL(12,3) NOT NULL DEFAULT 0,
  ADD COLUMN storage TEXT NOT NULL DEFAULT '',
  ADD COLUMN shelf_life_days INTEGER,
  ADD COLUMN lock_version INTEGER NOT NULL DEFAULT 0;

-- Known catalog seed codes only; unknown historical RAW items remain unclassified.
UPDATE inventory_items SET "group" = CASE
  WHEN kind = 'PREPARED' THEN 'PREPARED'::inventory_item_group
  WHEN kind = 'PACKAGING' THEN 'PACKAGING'::inventory_item_group
  WHEN code = 'NL-001' THEN 'TEA'::inventory_item_group
  WHEN code IN ('NL-002','NL-003','NL-004','NL-005') THEN 'DAIRY'::inventory_item_group
  WHEN code IN ('NL-006','NL-007','NL-008','NL-009','NL-010','NL-011') THEN 'SYRUP'::inventory_item_group
  WHEN code IN ('NL-012','NL-014','NL-015') THEN 'TOPPING'::inventory_item_group
  ELSE NULL END;

ALTER TABLE inventory_items ADD CONSTRAINT inventory_items_metadata_check CHECK (
  minimum >= 0 AND lock_version >= 0 AND (shelf_life_days IS NULL OR shelf_life_days BETWEEN 1 AND 36500)
);
ALTER TABLE inventory_items ADD CONSTRAINT inventory_items_group_kind_check CHECK (
  "group" IS NULL OR
  (kind = 'PREPARED' AND "group" = 'PREPARED') OR
  (kind = 'PACKAGING' AND "group" = 'PACKAGING') OR
  (kind = 'RAW' AND "group" IN ('TEA','DAIRY','SYRUP','TOPPING'))
);
-- Windows test databases use locale C: lower() alone does not fold Vietnamese.
-- Backfill historical Vietnamese names; adapters normalize NFC and lowercase
-- with vi-VN for subsequent writes, independently of the server locale.
UPDATE inventory_items SET name_key =
  lower(translate(normalize(btrim(name), NFC), 'ÀÁÂÃÈÉÊÌÍÒÓÔÕÙÚÝĂĐĨŨƠƯẠẢẤẦẨẪẬẮẰẲẴẶẸẺẼẾỀỂỄỆỈỊỌỎỐỒỔỖỘỚỜỞỠỢỤỦỨỪỬỮỰỲỴỶỸ', 'àáâãèéêìíòóôõùúýăđĩũơưạảấầẩẫậắằẳẵặẹẻẽếềểễệỉịọỏốồổỗộớờởỡợụủứừửữựỳỵỷỹ'));
ALTER TABLE inventory_items ALTER COLUMN name_key SET NOT NULL;
-- Match FE's case-insensitive duplicate checks, including concurrent creation.
CREATE UNIQUE INDEX inventory_items_code_ci_key ON inventory_items (lower(btrim(code)));
CREATE UNIQUE INDEX inventory_items_name_key_key ON inventory_items (name_key);
