-- M03, M05, RCP-01–03 (doc/modules/catalog/08-recipe-operations.md).
ALTER TABLE "recipes" ADD COLUMN "priority" INTEGER NOT NULL DEFAULT 2;
ALTER TABLE "recipes" ADD COLUMN "submitted_by" UUID;
ALTER TABLE recipes ADD CONSTRAINT recipes_priority_check CHECK (priority BETWEEN 1 AND 3);

-- A bulk ingredient substitution: previewed first, then applied as new recipe versions.
CREATE TABLE "recipe_substitutions" (
    "substitution_id" UUID NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PREVIEW',
    "from_item_id" UUID NOT NULL,
    "to_item_id" UUID NOT NULL,
    "quantity" TEXT,
    "plan" JSONB NOT NULL,
    "source_recipe_ids" UUID[] NOT NULL,
    "new_recipe_ids" UUID[] NOT NULL DEFAULT ARRAY[]::UUID[],
    "disposition" TEXT,
    "reason" TEXT,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "applied_by" UUID,
    "applied_at" TIMESTAMPTZ(3),
    CONSTRAINT "recipe_substitutions_pkey" PRIMARY KEY ("substitution_id")
);
CREATE INDEX "recipe_substitutions_status_created_at_idx" ON "recipe_substitutions"("status", "created_at");
CREATE INDEX recipe_substitutions_source_idx ON recipe_substitutions USING GIN (source_recipe_ids);
CREATE INDEX recipe_substitutions_new_idx ON recipe_substitutions USING GIN (new_recipe_ids);
ALTER TABLE "recipe_substitutions" ADD CONSTRAINT "recipe_substitutions_from_item_id_fkey" FOREIGN KEY ("from_item_id") REFERENCES "inventory_items"("inventory_item_id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "recipe_substitutions" ADD CONSTRAINT "recipe_substitutions_to_item_id_fkey" FOREIGN KEY ("to_item_id") REFERENCES "inventory_items"("inventory_item_id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE recipe_substitutions ADD CONSTRAINT recipe_substitutions_values_check CHECK (
  status IN ('PREVIEW', 'APPLIED') AND from_item_id <> to_item_id
  AND cardinality(source_recipe_ids) BETWEEN 1 AND 50
  AND (disposition IS NULL OR disposition IN ('SELL_THROUGH', 'DISCARD_REMAKE'))
  AND ((status = 'APPLIED') = (applied_at IS NOT NULL AND applied_by IS NOT NULL
       AND disposition IS NOT NULL AND length(btrim(coalesce(reason, ''))) > 0)));

DO $block$
DECLARE api_role text;
BEGIN
  EXECUTE 'REVOKE ALL ON TABLE recipe_substitutions FROM PUBLIC';
  FOREACH api_role IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = api_role) THEN EXECUTE format('REVOKE ALL ON TABLE recipe_substitutions FROM %I', api_role); END IF;
  END LOOP;
END $block$;
