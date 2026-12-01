-- CreateEnum
CREATE TYPE "product_type" AS ENUM ('DRINK', 'COMBO', 'FOOD');

-- CreateEnum
CREATE TYPE "product_status" AS ENUM ('DRAFT', 'ACTIVE', 'INACTIVE');

-- CreateEnum
CREATE TYPE "size_code" AS ENUM ('M', 'L', 'ONE');

-- CreateEnum
CREATE TYPE "product_tag" AS ENUM ('BEST_SELLER', 'FAVORITE', 'NEW', 'SEASONAL', 'REFRESHING', 'SAVING');

-- CreateEnum
CREATE TYPE "option_group_kind" AS ENUM ('SUGAR_LEVEL', 'ICE_LEVEL', 'TOPPING', 'OTHER');

-- CreateEnum
CREATE TYPE "option_selection_mode" AS ENUM ('SINGLE', 'MULTIPLE');

-- CreateEnum
CREATE TYPE "price_list_status" AS ENUM ('DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'REJECTED');

-- CreateEnum
CREATE TYPE "sales_channel" AS ENUM ('COUNTER', 'TAKEAWAY', 'ONLINE');

-- CreateEnum
CREATE TYPE "recipe_target_type" AS ENUM ('VARIANT', 'OPTION_VALUE', 'INVENTORY_ITEM');

-- CreateEnum
CREATE TYPE "recipe_status" AS ENUM ('DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'REJECTED', 'SUPERSEDED');

-- CreateEnum
CREATE TYPE "recipe_scale_by" AS ENUM ('NONE', 'SUGAR_LEVEL', 'ICE_LEVEL');

-- CreateEnum
CREATE TYPE "menu_lock_reason" AS ENUM ('OUT_OF_STOCK', 'EQUIPMENT_ISSUE', 'QUALITY_ISSUE', 'OTHER');

-- CreateEnum
CREATE TYPE "inventory_item_kind" AS ENUM ('RAW', 'PREPARED', 'PACKAGING');

-- CreateEnum
CREATE TYPE "unit_dimension" AS ENUM ('MASS', 'VOLUME', 'COUNT');

-- CreateTable
CREATE TABLE "categories" (
    "category_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "categories_pkey" PRIMARY KEY ("category_id")
);

-- CreateTable
CREATE TABLE "products" (
    "product_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "type" "product_type" NOT NULL,
    "status" "product_status" NOT NULL DEFAULT 'DRAFT',
    "category_id" UUID NOT NULL,
    "image_key" TEXT,
    "image_url" TEXT,
    "tags" "product_tag"[] DEFAULT ARRAY[]::"product_tag"[],
    "is_featured" BOOLEAN NOT NULL DEFAULT false,
    "featured_rank" INTEGER,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "lock_version" INTEGER NOT NULL DEFAULT 0,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "products_pkey" PRIMARY KEY ("product_id")
);

-- CreateTable
CREATE TABLE "product_variants" (
    "variant_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "size_code" "size_code" NOT NULL,
    "sku" TEXT NOT NULL,
    "display_name" TEXT NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "product_variants_pkey" PRIMARY KEY ("variant_id")
);

-- CreateTable
CREATE TABLE "option_groups" (
    "option_group_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "kind" "option_group_kind" NOT NULL,
    "selection_mode" "option_selection_mode" NOT NULL,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "option_groups_pkey" PRIMARY KEY ("option_group_id")
);

-- CreateTable
CREATE TABLE "option_values" (
    "option_value_id" UUID NOT NULL,
    "option_group_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "recipe_factor" DECIMAL(4,3),
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "option_values_pkey" PRIMARY KEY ("option_value_id")
);

-- CreateTable
CREATE TABLE "product_option_groups" (
    "product_id" UUID NOT NULL,
    "option_group_id" UUID NOT NULL,
    "is_required" BOOLEAN NOT NULL,
    "min_select" INTEGER NOT NULL DEFAULT 0,
    "max_select" INTEGER,
    "max_quantity_per_value" INTEGER NOT NULL DEFAULT 1,
    "sort_order" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "product_option_groups_pkey" PRIMARY KEY ("product_id","option_group_id")
);

-- CreateTable
CREATE TABLE "product_option_values" (
    "product_id" UUID NOT NULL,
    "option_value_id" UUID NOT NULL,
    "is_default" BOOLEAN NOT NULL DEFAULT false,
    "sort_order" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "product_option_values_pkey" PRIMARY KEY ("product_id","option_value_id")
);

-- CreateTable
CREATE TABLE "combo_items" (
    "combo_item_id" UUID NOT NULL,
    "combo_product_id" UUID NOT NULL,
    "component_variant_id" UUID NOT NULL,
    "quantity" INTEGER NOT NULL,

    CONSTRAINT "combo_items_pkey" PRIMARY KEY ("combo_item_id")
);

-- CreateTable
CREATE TABLE "price_lists" (
    "price_list_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "branch_id" UUID,
    "channel" "sales_channel",
    "effective_from" TIMESTAMPTZ(3) NOT NULL,
    "status" "price_list_status" NOT NULL DEFAULT 'DRAFT',
    "note" TEXT NOT NULL DEFAULT '',
    "created_by" UUID NOT NULL,
    "submitted_at" TIMESTAMPTZ(3),
    "reviewed_by" UUID,
    "reviewed_at" TIMESTAMPTZ(3),
    "review_note" TEXT,
    "lock_version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "price_lists_pkey" PRIMARY KEY ("price_list_id")
);

-- CreateTable
CREATE TABLE "price_list_items" (
    "price_list_item_id" UUID NOT NULL,
    "price_list_id" UUID NOT NULL,
    "variant_id" UUID,
    "option_value_id" UUID,
    "product_id" UUID,
    "price_vnd" INTEGER NOT NULL,

    CONSTRAINT "price_list_items_pkey" PRIMARY KEY ("price_list_item_id")
);

-- CreateTable
CREATE TABLE "recipes" (
    "recipe_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "target_type" "recipe_target_type" NOT NULL,
    "variant_id" UUID,
    "option_value_id" UUID,
    "output_item_id" UUID,
    "version_no" INTEGER NOT NULL,
    "yield_quantity" DECIMAL(12,3) NOT NULL,
    "status" "recipe_status" NOT NULL DEFAULT 'DRAFT',
    "change_reason" TEXT NOT NULL,
    "created_by" UUID NOT NULL,
    "submitted_at" TIMESTAMPTZ(3),
    "reviewed_by" UUID,
    "reviewed_at" TIMESTAMPTZ(3),
    "review_note" TEXT,
    "approved_at" TIMESTAMPTZ(3),
    "lock_version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "recipes_pkey" PRIMARY KEY ("recipe_id")
);

-- CreateTable
CREATE TABLE "recipe_items" (
    "recipe_item_id" UUID NOT NULL,
    "recipe_id" UUID NOT NULL,
    "inventory_item_id" UUID NOT NULL,
    "quantity" DECIMAL(12,3) NOT NULL,
    "scale_by" "recipe_scale_by" NOT NULL DEFAULT 'NONE',
    "note" TEXT NOT NULL DEFAULT '',
    "sort_order" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "recipe_items_pkey" PRIMARY KEY ("recipe_item_id")
);

-- CreateTable
CREATE TABLE "recipe_steps" (
    "recipe_step_id" UUID NOT NULL,
    "recipe_id" UUID NOT NULL,
    "step_no" INTEGER NOT NULL,
    "instruction" TEXT NOT NULL,

    CONSTRAINT "recipe_steps_pkey" PRIMARY KEY ("recipe_step_id")
);

-- CreateTable
CREATE TABLE "branch_menu_locks" (
    "lock_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "product_id" UUID,
    "variant_id" UUID,
    "option_value_id" UUID,
    "reason" "menu_lock_reason" NOT NULL,
    "note" TEXT NOT NULL DEFAULT '',
    "locked_by" UUID NOT NULL,
    "locked_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "released_by" UUID,
    "released_at" TIMESTAMPTZ(3),
    "release_note" TEXT,

    CONSTRAINT "branch_menu_locks_pkey" PRIMARY KEY ("lock_id")
);

-- CreateTable
CREATE TABLE "units" (
    "unit_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "dimension" "unit_dimension" NOT NULL,

    CONSTRAINT "units_pkey" PRIMARY KEY ("unit_id")
);

-- CreateTable
CREATE TABLE "inventory_items" (
    "inventory_item_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "kind" "inventory_item_kind" NOT NULL,
    "base_unit_id" UUID NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "inventory_items_pkey" PRIMARY KEY ("inventory_item_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "categories_code_key" ON "categories"("code");

-- CreateIndex
CREATE UNIQUE INDEX "products_code_key" ON "products"("code");

-- CreateIndex
CREATE INDEX "products_category_id_status_idx" ON "products"("category_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "product_variants_sku_key" ON "product_variants"("sku");

-- CreateIndex
CREATE UNIQUE INDEX "product_variants_product_id_size_code_key" ON "product_variants"("product_id", "size_code");

-- CreateIndex
CREATE UNIQUE INDEX "option_groups_code_key" ON "option_groups"("code");

-- CreateIndex
CREATE UNIQUE INDEX "option_values_option_group_id_code_key" ON "option_values"("option_group_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "combo_items_combo_product_id_component_variant_id_key" ON "combo_items"("combo_product_id", "component_variant_id");

-- CreateIndex
CREATE UNIQUE INDEX "price_lists_code_key" ON "price_lists"("code");

-- CreateIndex
CREATE INDEX "price_lists_status_effective_from_idx" ON "price_lists"("status", "effective_from");

-- CreateIndex
CREATE INDEX "price_list_items_variant_id_idx" ON "price_list_items"("variant_id");

-- CreateIndex
CREATE INDEX "price_list_items_option_value_id_product_id_idx" ON "price_list_items"("option_value_id", "product_id");

-- CreateIndex
CREATE UNIQUE INDEX "recipes_code_key" ON "recipes"("code");

-- CreateIndex
CREATE INDEX "recipes_status_idx" ON "recipes"("status");

-- CreateIndex
CREATE UNIQUE INDEX "recipe_items_recipe_id_inventory_item_id_key" ON "recipe_items"("recipe_id", "inventory_item_id");

-- CreateIndex
CREATE UNIQUE INDEX "recipe_steps_recipe_id_step_no_key" ON "recipe_steps"("recipe_id", "step_no");

-- CreateIndex
CREATE INDEX "branch_menu_locks_branch_id_released_at_idx" ON "branch_menu_locks"("branch_id", "released_at");

-- CreateIndex
CREATE UNIQUE INDEX "units_code_key" ON "units"("code");

-- CreateIndex
CREATE UNIQUE INDEX "inventory_items_code_key" ON "inventory_items"("code");

-- AddForeignKey
ALTER TABLE "products" ADD CONSTRAINT "products_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "categories"("category_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_variants" ADD CONSTRAINT "product_variants_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("product_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "option_values" ADD CONSTRAINT "option_values_option_group_id_fkey" FOREIGN KEY ("option_group_id") REFERENCES "option_groups"("option_group_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_option_groups" ADD CONSTRAINT "product_option_groups_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("product_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_option_groups" ADD CONSTRAINT "product_option_groups_option_group_id_fkey" FOREIGN KEY ("option_group_id") REFERENCES "option_groups"("option_group_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_option_values" ADD CONSTRAINT "product_option_values_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("product_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_option_values" ADD CONSTRAINT "product_option_values_option_value_id_fkey" FOREIGN KEY ("option_value_id") REFERENCES "option_values"("option_value_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "combo_items" ADD CONSTRAINT "combo_items_combo_product_id_fkey" FOREIGN KEY ("combo_product_id") REFERENCES "products"("product_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "combo_items" ADD CONSTRAINT "combo_items_component_variant_id_fkey" FOREIGN KEY ("component_variant_id") REFERENCES "product_variants"("variant_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "price_lists" ADD CONSTRAINT "price_lists_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("branch_id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "price_list_items" ADD CONSTRAINT "price_list_items_price_list_id_fkey" FOREIGN KEY ("price_list_id") REFERENCES "price_lists"("price_list_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "price_list_items" ADD CONSTRAINT "price_list_items_variant_id_fkey" FOREIGN KEY ("variant_id") REFERENCES "product_variants"("variant_id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "price_list_items" ADD CONSTRAINT "price_list_items_option_value_id_fkey" FOREIGN KEY ("option_value_id") REFERENCES "option_values"("option_value_id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "price_list_items" ADD CONSTRAINT "price_list_items_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("product_id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recipes" ADD CONSTRAINT "recipes_variant_id_fkey" FOREIGN KEY ("variant_id") REFERENCES "product_variants"("variant_id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recipes" ADD CONSTRAINT "recipes_option_value_id_fkey" FOREIGN KEY ("option_value_id") REFERENCES "option_values"("option_value_id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recipes" ADD CONSTRAINT "recipes_output_item_id_fkey" FOREIGN KEY ("output_item_id") REFERENCES "inventory_items"("inventory_item_id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recipe_items" ADD CONSTRAINT "recipe_items_recipe_id_fkey" FOREIGN KEY ("recipe_id") REFERENCES "recipes"("recipe_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recipe_items" ADD CONSTRAINT "recipe_items_inventory_item_id_fkey" FOREIGN KEY ("inventory_item_id") REFERENCES "inventory_items"("inventory_item_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recipe_steps" ADD CONSTRAINT "recipe_steps_recipe_id_fkey" FOREIGN KEY ("recipe_id") REFERENCES "recipes"("recipe_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "branch_menu_locks" ADD CONSTRAINT "branch_menu_locks_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("branch_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "branch_menu_locks" ADD CONSTRAINT "branch_menu_locks_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("product_id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "branch_menu_locks" ADD CONSTRAINT "branch_menu_locks_variant_id_fkey" FOREIGN KEY ("variant_id") REFERENCES "product_variants"("variant_id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "branch_menu_locks" ADD CONSTRAINT "branch_menu_locks_option_value_id_fkey" FOREIGN KEY ("option_value_id") REFERENCES "option_values"("option_value_id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_items" ADD CONSTRAINT "inventory_items_base_unit_id_fkey" FOREIGN KEY ("base_unit_id") REFERENCES "units"("unit_id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Catalog invariants not expressed by the Prisma schema (doc/modules/catalog/02-data-model.md section 5).
-- products / variants / options / combos
ALTER TABLE products ADD CONSTRAINT products_featured_rank_check CHECK (featured_rank IS NULL OR featured_rank > 0);
ALTER TABLE product_option_groups ADD CONSTRAINT product_option_groups_limits_check CHECK (
  min_select >= 0 AND max_quantity_per_value >= 1
  AND (max_select IS NULL OR (max_select >= 1 AND max_select >= min_select)));
ALTER TABLE option_values ADD CONSTRAINT option_values_recipe_factor_check CHECK (recipe_factor IS NULL OR recipe_factor BETWEEN 0 AND 2);
ALTER TABLE combo_items ADD CONSTRAINT combo_items_quantity_check CHECK (quantity BETWEEN 1 AND 20);

-- price lists
ALTER TABLE price_list_items ADD CONSTRAINT price_list_items_target_check CHECK (
  (variant_id IS NOT NULL) <> (option_value_id IS NOT NULL)
  AND (product_id IS NULL OR option_value_id IS NOT NULL));
ALTER TABLE price_list_items ADD CONSTRAINT price_list_items_price_check CHECK (price_vnd BETWEEN 0 AND 10000000);
CREATE UNIQUE INDEX price_list_items_variant_key ON price_list_items (price_list_id, variant_id) WHERE variant_id IS NOT NULL;
CREATE UNIQUE INDEX price_list_items_option_key ON price_list_items (price_list_id, option_value_id, product_id) NULLS NOT DISTINCT WHERE option_value_id IS NOT NULL;

-- recipes
ALTER TABLE recipes ADD CONSTRAINT recipes_target_check CHECK (
  (target_type = 'VARIANT'        AND variant_id IS NOT NULL AND option_value_id IS NULL AND output_item_id IS NULL) OR
  (target_type = 'OPTION_VALUE'   AND option_value_id IS NOT NULL AND variant_id IS NULL AND output_item_id IS NULL) OR
  (target_type = 'INVENTORY_ITEM' AND output_item_id IS NOT NULL AND variant_id IS NULL AND option_value_id IS NULL));
ALTER TABLE recipes ADD CONSTRAINT recipes_numbers_check CHECK (version_no >= 1 AND yield_quantity > 0);
CREATE UNIQUE INDEX recipes_target_version_key ON recipes (target_type, COALESCE(variant_id, option_value_id, output_item_id), version_no);
CREATE UNIQUE INDEX recipes_one_approved_per_target ON recipes (target_type, COALESCE(variant_id, option_value_id, output_item_id)) WHERE status = 'APPROVED';
ALTER TABLE recipe_items ADD CONSTRAINT recipe_items_quantity_check CHECK (quantity > 0);
ALTER TABLE recipe_steps ADD CONSTRAINT recipe_steps_step_no_check CHECK (step_no >= 1);

-- branch menu locks
ALTER TABLE branch_menu_locks ADD CONSTRAINT branch_menu_locks_target_check CHECK (
  num_nonnulls(product_id, option_value_id) = 1
  AND (variant_id IS NULL OR product_id IS NOT NULL));
CREATE UNIQUE INDEX branch_menu_locks_active_key ON branch_menu_locks (branch_id, product_id, variant_id, option_value_id) NULLS NOT DISTINCT WHERE released_at IS NULL;

-- Business data is accessed through Express, matching the AU/BR migrations.
DO $block$
DECLARE api_role text;
BEGIN
  FOREACH api_role IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = api_role) THEN
      EXECUTE format('REVOKE ALL ON TABLE categories, products, product_variants, option_groups, option_values, product_option_groups, product_option_values, combo_items, price_lists, price_list_items, recipes, recipe_items, recipe_steps, branch_menu_locks, units, inventory_items FROM %I', api_role);
    END IF;
  END LOOP;
END $block$;
