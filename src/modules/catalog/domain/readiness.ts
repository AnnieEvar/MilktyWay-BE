import type { Product } from "./catalog.js";
import { isPricedKind, type CatalogContext } from "./pricing.js";

export type ReadinessProblemCode =
  | "CATEGORY_INACTIVE"
  | "NO_ACTIVE_VARIANT"
  | "VARIANT_PRICE_MISSING"
  | "VARIANT_RECIPE_MISSING"
  | "OPTION_DEFAULT_MISSING"
  | "OPTION_PRICE_MISSING"
  | "OPTION_RECIPE_MISSING"
  | "COMBO_EMPTY"
  | "COMBO_COMPONENT_INVALID";

export interface ReadinessProblem {
  code: ReadinessProblemCode;
  variantId?: string;
  sku?: string;
  optionGroupId?: string;
  optionValueId?: string;
}

/**
 * Checklist a product must pass to become ACTIVE (BR-10).
 * `approvedRecipeTargets` holds variant ids and option value ids that have an APPROVED recipe.
 */
export function checkReadiness(
  ctx: CatalogContext,
  product: Product,
  approvedRecipeTargets: ReadonlySet<string>,
) {
  const problems: ReadinessProblem[] = [];
  if (!ctx.categories.get(product.categoryId)?.isActive)
    problems.push({ code: "CATEGORY_INACTIVE" });

  const activeVariants = product.variants.filter((variant) => variant.isActive);
  if (activeVariants.length === 0) problems.push({ code: "NO_ACTIVE_VARIANT" });
  for (const variant of activeVariants) {
    if (ctx.prices.variantPrice(variant.id) === null)
      problems.push({ code: "VARIANT_PRICE_MISSING", variantId: variant.id, sku: variant.sku });
    if (product.type === "DRINK" && !approvedRecipeTargets.has(variant.id))
      problems.push({ code: "VARIANT_RECIPE_MISSING", variantId: variant.id, sku: variant.sku });
  }

  for (const config of product.optionGroups) {
    const group = ctx.groups.get(config.optionGroupId);
    if (!group) continue;
    if (config.isRequired && group.selectionMode === "SINGLE") {
      // Quotes apply the default automatically, so it must exist and still be in use.
      const defaults = config.values.filter((v) => v.isDefault);
      const defaultValue = defaults[0] ? ctx.values.get(defaults[0].optionValueId) : undefined;
      if (defaults.length !== 1 || !defaultValue?.isActive)
        problems.push({ code: "OPTION_DEFAULT_MISSING", optionGroupId: group.id });
    }
    if (!isPricedKind(group)) continue;
    for (const link of config.values) {
      if (ctx.prices.optionPrice(link.optionValueId, product.id) === null)
        problems.push({ code: "OPTION_PRICE_MISSING", optionValueId: link.optionValueId });
      if (
        product.type === "DRINK" &&
        group.kind === "TOPPING" &&
        !approvedRecipeTargets.has(link.optionValueId)
      )
        problems.push({ code: "OPTION_RECIPE_MISSING", optionValueId: link.optionValueId });
    }
  }

  if (product.type === "COMBO") {
    if (product.comboItems.length === 0) problems.push({ code: "COMBO_EMPTY" });
    for (const component of product.comboItems) {
      const entry = ctx.variants.get(component.variantId);
      if (
        !entry ||
        entry.product.type === "COMBO" ||
        entry.product.status !== "ACTIVE" ||
        !entry.variant.isActive
      )
        problems.push({ code: "COMBO_COMPONENT_INVALID", variantId: component.variantId });
    }
  }
  return { isReady: problems.length === 0, problems };
}
