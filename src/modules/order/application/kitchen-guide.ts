/** KDS measuring guide: what one cup of each kitchen line needs, from the APPROVED recipes. */
import { buildCatalogContext } from "../../catalog/domain/pricing.js";
import { computeRequirements, type RequirementItem } from "../../catalog/domain/requirements.js";
import type { OrderRecord, OrderRepository } from "./ports/order.repository.js";

export interface CupGuide {
  /** Ingredients of ONE serving, sugar/ice factors and toppings applied; multiply by cups made. */
  perCup: RequirementItem[];
  steps: string[];
  /** false when a drink or topping of the line has no APPROVED recipe (guide is partial). */
  complete: boolean;
}

/** Guides keyed by order item id. Recipes are read as they are now, not as at order time. */
export async function kitchenGuides(
  repository: OrderRepository,
  branchId: string,
  orders: readonly OrderRecord[],
  at: Date,
): Promise<Map<string, CupGuide>> {
  const items = orders.flatMap((order) => order.items);
  if (items.length === 0) return new Map();
  const ctx = buildCatalogContext(await repository.loadCatalog(branchId, at), at);
  const variantIds = new Set<string>();
  for (const item of items) {
    variantIds.add(item.variantId);
    for (const component of ctx.variants.get(item.variantId)?.product.comboItems ?? [])
      variantIds.add(component.variantId);
  }
  const recipes = await repository.loadApprovedRecipes({
    variantIds: [...variantIds],
    optionValueIds: [...new Set(items.flatMap((item) => item.options.map((o) => o.optionValueId)))],
  });
  const { lines } = computeRequirements(
    ctx,
    {
      forVariant: (id) => recipes.byVariant.get(id),
      forOptionValue: (id) => recipes.byOptionValue.get(id),
    },
    items.map((item) => ({
      variantId: item.variantId,
      quantity: 1,
      options: item.options.map((option) => ({
        optionValueId: option.optionValueId,
        quantity: option.quantity,
      })),
    })),
  );
  const guides = new Map<string, CupGuide>();
  items.forEach((item, index) => {
    const line = lines[index];
    guides.set(item.id, {
      perCup: line?.items ?? [],
      steps: line?.steps ?? [],
      complete: line !== undefined && line.errors.length === 0,
    });
  });
  return guides;
}
