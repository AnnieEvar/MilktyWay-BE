-- Cleanup for scripts/seed/catalog.seed.ts (reviewed 2026-12-04).
-- Run the ENTIRE script in Supabase SQL Editor with migration/admin privileges.
-- Default: preview deletes inside a transaction, then ROLLBACK (no permanent changes).
-- To apply: replace the final ROLLBACK with COMMIT.
-- Set delete_shared_references=true ONLY if the matching reference codes are demo data.
-- Seed upserts can update pre-existing rows: their original values cannot be restored here.
-- This script does not touch users, audit logs, sessions, or files in R2.

BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

CREATE TEMP TABLE _catalog_cleanup_settings (delete_shared_references boolean NOT NULL) ON COMMIT DROP;
INSERT INTO _catalog_cleanup_settings VALUES (false);

CREATE TEMP TABLE _catalog_cleanup_counts (table_name text PRIMARY KEY, deleted_rows bigint) ON COMMIT DROP;
CREATE TEMP TABLE _catalog_seed_product_codes (code text PRIMARY KEY) ON COMMIT DROP;
INSERT INTO _catalog_seed_product_codes VALUES
  ('TS01'), ('TS02'), ('TS03'), ('TS04'), ('TS05'), ('TS06'),
  ('TT01'), ('TT02'), ('TT03'), ('TT04'), ('MM01'), ('MM02'), ('CB01'), ('CB02');

-- Abort rather than partly detach prices/recipes from a seed product edited later.
DO $guard$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.products p JOIN _catalog_seed_product_codes c USING (code)
    WHERE p.created_by = '00000000-0000-4000-8000-000000000001'::uuid
      AND (p.lock_version <> 0 OR p.image_key IS NOT NULL)
  ) THEN
    RAISE EXCEPTION 'Seed products have later edits or uploaded images. Review them before cleanup; no deletes committed.';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.price_lists
    WHERE code = 'PL-2026-0001'
      AND created_by = '00000000-0000-4000-8000-000000000001'::uuid AND lock_version <> 0
  ) THEN
    RAISE EXCEPTION 'The seed price list was edited later. Review it before cleanup; no deletes committed.';
  END IF;
END $guard$;

-- Only products created by the synthetic seed actor and not subsequently edited by API.
-- An upserted product created by a real actor is preserved.
CREATE TEMP TABLE _catalog_seed_products ON COMMIT DROP AS
SELECT p.product_id FROM public.products p
JOIN _catalog_seed_product_codes c USING (code)
WHERE p.created_by = '00000000-0000-4000-8000-000000000001'::uuid
  AND p.lock_version = 0 AND p.image_key IS NULL;

CREATE TEMP TABLE _catalog_seed_variants ON COMMIT DROP AS
SELECT v.variant_id FROM public.product_variants v
JOIN _catalog_seed_products p USING (product_id)
JOIN public.products product USING (product_id)
WHERE (product.code IN ('CB01', 'CB02') AND v.sku = product.code || '-ONE')
   OR (product.code NOT IN ('CB01', 'CB02') AND v.sku IN (product.code || '-M', product.code || '-L'));

CREATE TEMP TABLE _catalog_seed_price_lists ON COMMIT DROP AS
SELECT price_list_id FROM public.price_lists
WHERE code = 'PL-2026-0001'
  AND created_by = '00000000-0000-4000-8000-000000000001'::uuid
  AND lock_version = 0;

CREATE TEMP TABLE _catalog_seed_recipe_codes ON COMMIT DROP AS
WITH expected_codes AS (
  SELECT 'RC-' || p.code || '-' || s.size || '-V1' AS code
  FROM _catalog_seed_product_codes p CROSS JOIN (VALUES ('M'), ('L')) s(size)
  WHERE p.code NOT IN ('CB01', 'CB02')
  UNION ALL
  SELECT 'RC-' || t.code || '-V1'
  FROM (VALUES ('BLACK_PEARL'), ('GOLDEN_PEARL'), ('EGG_PUDDING'), ('CHEESE_FOAM'), ('ALOE')) t(code)
  UNION ALL SELECT 'RC-BTP-001-V1'
  UNION ALL SELECT 'RC-BTP-006-V1'
)
SELECT code FROM expected_codes;

DO $guard$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.recipes r JOIN _catalog_seed_recipe_codes c USING (code)
    WHERE r.created_by = '00000000-0000-4000-8000-000000000001'::uuid AND r.lock_version <> 0
  ) THEN
    RAISE EXCEPTION 'Seed recipes have later edits. Review them before cleanup; no deletes committed.';
  END IF;
END $guard$;

CREATE TEMP TABLE _catalog_seed_recipes ON COMMIT DROP AS
SELECT r.recipe_id FROM public.recipes r JOIN _catalog_seed_recipe_codes c USING (code)
WHERE r.created_by = '00000000-0000-4000-8000-000000000001'::uuid
  AND r.lock_version = 0;

-- Explicit child-first deletes make per-table counts visible.
-- Existing foreign keys remain enabled: external dependencies can abort the transaction.
WITH deleted AS (
  DELETE FROM public.branch_menu_locks l USING public.branches b, public.products p
  WHERE l.branch_id = b.branch_id AND l.product_id = p.product_id
    AND l.locked_by = '00000000-0000-4000-8000-000000000001'::uuid
    AND l.note = 'Seed từ FE Customer'
    AND l.variant_id IS NULL AND l.option_value_id IS NULL
    AND l.released_at IS NULL
    AND (b.code, p.code) IN (('CN01','TS03'), ('CN01','TT02'), ('CN02','TS01'),
                            ('CN02','TS06'), ('CN05','TT01'), ('CN05','MM02'))
  RETURNING 1
) INSERT INTO _catalog_cleanup_counts SELECT 'branch_menu_locks', count(*) FROM deleted;

WITH deleted AS (DELETE FROM public.recipe_items WHERE recipe_id IN (SELECT recipe_id FROM _catalog_seed_recipes) RETURNING 1)
INSERT INTO _catalog_cleanup_counts SELECT 'recipe_items', count(*) FROM deleted;
WITH deleted AS (DELETE FROM public.recipe_steps WHERE recipe_id IN (SELECT recipe_id FROM _catalog_seed_recipes) RETURNING 1)
INSERT INTO _catalog_cleanup_counts SELECT 'recipe_steps', count(*) FROM deleted;
WITH deleted AS (DELETE FROM public.recipes WHERE recipe_id IN (SELECT recipe_id FROM _catalog_seed_recipes) RETURNING 1)
INSERT INTO _catalog_cleanup_counts SELECT 'recipes', count(*) FROM deleted;

WITH deleted AS (DELETE FROM public.price_list_items WHERE price_list_id IN (SELECT price_list_id FROM _catalog_seed_price_lists) RETURNING 1)
INSERT INTO _catalog_cleanup_counts SELECT 'price_list_items', count(*) FROM deleted;
WITH deleted AS (DELETE FROM public.price_lists WHERE price_list_id IN (SELECT price_list_id FROM _catalog_seed_price_lists) RETURNING 1)
INSERT INTO _catalog_cleanup_counts SELECT 'price_lists', count(*) FROM deleted;

WITH deleted AS (DELETE FROM public.combo_items WHERE combo_product_id IN (SELECT product_id FROM _catalog_seed_products) RETURNING 1)
INSERT INTO _catalog_cleanup_counts SELECT 'combo_items', count(*) FROM deleted;
WITH deleted AS (DELETE FROM public.product_option_values WHERE product_id IN (SELECT product_id FROM _catalog_seed_products) RETURNING 1)
INSERT INTO _catalog_cleanup_counts SELECT 'product_option_values', count(*) FROM deleted;
WITH deleted AS (DELETE FROM public.product_option_groups WHERE product_id IN (SELECT product_id FROM _catalog_seed_products) RETURNING 1)
INSERT INTO _catalog_cleanup_counts SELECT 'product_option_groups', count(*) FROM deleted;
WITH deleted AS (DELETE FROM public.product_variants WHERE variant_id IN (SELECT variant_id FROM _catalog_seed_variants) RETURNING 1)
INSERT INTO _catalog_cleanup_counts SELECT 'product_variants', count(*) FROM deleted;
WITH deleted AS (DELETE FROM public.products WHERE product_id IN (SELECT product_id FROM _catalog_seed_products) RETURNING 1)
INSERT INTO _catalog_cleanup_counts SELECT 'products', count(*) FROM deleted;

-- The following six tables have NO seed ownership field. Their cleanup is opt-in.
-- Even in opt-in mode, retain rows referenced by other data.
WITH deleted AS (
  DELETE FROM public.option_values v USING public.option_groups g
  WHERE (SELECT delete_shared_references FROM _catalog_cleanup_settings)
    AND v.option_group_id = g.option_group_id
    AND ((g.code = 'SUGAR' AND v.code IN ('0','30','50','70','100'))
      OR (g.code = 'ICE' AND v.code IN ('NONE','LESS','NORMAL'))
      OR (g.code = 'TOPPING' AND v.code IN ('BLACK_PEARL','GOLDEN_PEARL','EGG_PUDDING','CHEESE_FOAM','ALOE')))
    AND NOT EXISTS (SELECT 1 FROM public.product_option_values x WHERE x.option_value_id = v.option_value_id)
    AND NOT EXISTS (SELECT 1 FROM public.price_list_items x WHERE x.option_value_id = v.option_value_id)
    AND NOT EXISTS (SELECT 1 FROM public.recipes x WHERE x.option_value_id = v.option_value_id)
    AND NOT EXISTS (SELECT 1 FROM public.branch_menu_locks x WHERE x.option_value_id = v.option_value_id)
  RETURNING 1
) INSERT INTO _catalog_cleanup_counts SELECT 'option_values', count(*) FROM deleted;

WITH deleted AS (
  DELETE FROM public.option_groups g
  WHERE (SELECT delete_shared_references FROM _catalog_cleanup_settings)
    AND g.code IN ('SUGAR','ICE','TOPPING')
    AND NOT EXISTS (SELECT 1 FROM public.option_values v WHERE v.option_group_id = g.option_group_id)
    AND NOT EXISTS (SELECT 1 FROM public.product_option_groups x WHERE x.option_group_id = g.option_group_id)
  RETURNING 1
) INSERT INTO _catalog_cleanup_counts SELECT 'option_groups', count(*) FROM deleted;

WITH deleted AS (
  DELETE FROM public.inventory_items i
  WHERE (SELECT delete_shared_references FROM _catalog_cleanup_settings)
    AND i.code IN ('NL-001','NL-002','NL-003','NL-004','NL-005','NL-006','NL-007','NL-008',
                   'NL-009','NL-010','NL-011','NL-012','NL-013','NL-014','NL-015',
                   'BTP-001','BTP-002','BTP-003','BTP-004','BTP-005','BTP-006','BTP-007','BTP-008','BTP-009','BB-001','BB-002')
    AND i.lock_version = 0
    AND NOT EXISTS (SELECT 1 FROM public.recipe_items x WHERE x.inventory_item_id = i.inventory_item_id)
    AND NOT EXISTS (SELECT 1 FROM public.recipes x WHERE x.output_item_id = i.inventory_item_id)
  RETURNING 1
) INSERT INTO _catalog_cleanup_counts SELECT 'inventory_items', count(*) FROM deleted;

WITH deleted AS (
  DELETE FROM public.units u
  WHERE (SELECT delete_shared_references FROM _catalog_cleanup_settings)
    AND u.code IN ('g','ml','piece')
    AND NOT EXISTS (SELECT 1 FROM public.inventory_items i WHERE i.base_unit_id = u.unit_id)
  RETURNING 1
) INSERT INTO _catalog_cleanup_counts SELECT 'units', count(*) FROM deleted;

WITH deleted AS (
  DELETE FROM public.categories c
  WHERE (SELECT delete_shared_references FROM _catalog_cleanup_settings)
    AND c.code IN ('milk-tea','fruit-tea','seasonal','combo')
    AND NOT EXISTS (SELECT 1 FROM public.products p WHERE p.category_id = c.category_id)
  RETURNING 1
) INSERT INTO _catalog_cleanup_counts SELECT 'categories', count(*) FROM deleted;

WITH deleted AS (
  DELETE FROM public.branches b
  WHERE (SELECT delete_shared_references FROM _catalog_cleanup_settings)
    AND b.code IN ('CN01','CN02','CN03','CN04','CN05','CN06','CN07','CN08','CN09','CN10','CN11','CN12')
    AND NOT EXISTS (SELECT 1 FROM public.staff_assignments x WHERE x.branch_id = b.branch_id)
    AND NOT EXISTS (SELECT 1 FROM public.warehouses x WHERE x.branch_id = b.branch_id)
    AND NOT EXISTS (SELECT 1 FROM public.pos_terminals x WHERE x.branch_id = b.branch_id)
    AND NOT EXISTS (SELECT 1 FROM public.delivery_zones x WHERE x.branch_id = b.branch_id)
    AND NOT EXISTS (SELECT 1 FROM public.price_lists x WHERE x.branch_id = b.branch_id)
    AND NOT EXISTS (SELECT 1 FROM public.branch_menu_locks x WHERE x.branch_id = b.branch_id)
  RETURNING 1
) INSERT INTO _catalog_cleanup_counts SELECT 'branches', count(*) FROM deleted;

-- Counts describe this attempted cleanup, NOT the original number of inserted rows.
SELECT table_name, deleted_rows AS would_delete_rows,
       (SELECT delete_shared_references FROM _catalog_cleanup_settings) AS shared_reference_cleanup_enabled
FROM _catalog_cleanup_counts ORDER BY table_name;

ROLLBACK; -- Preview only. Change THIS statement to COMMIT to persist the deletes.
