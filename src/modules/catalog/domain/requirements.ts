import {
  fromMilli,
  type ApprovedRecipe,
  type InventoryItemKind,
  type RecipeLine,
} from "./catalog.js";
import {
  resolveSelection,
  type CatalogContext,
  type LineError,
  type QuoteLineInput,
} from "./pricing.js";

export interface RequirementItem {
  inventoryItemId: string;
  code: string;
  name: string;
  kind: InventoryItemKind;
  unitCode: string;
  quantity: string;
}

/** Approved recipes indexed by variant id and option value id. */
export interface RecipeBook {
  forVariant(variantId: string): ApprovedRecipe | undefined;
  forOptionValue(optionValueId: string): ApprovedRecipe | undefined;
}

type Totals = Map<string, { line: RecipeLine; milli: number }>;

function add(totals: Totals, line: RecipeLine, milli: number) {
  if (milli === 0) return;
  const current = totals.get(line.inventoryItemId);
  totals.set(line.inventoryItemId, { line, milli: (current?.milli ?? 0) + milli });
}

const toItems = (totals: Totals): RequirementItem[] =>
  [...totals.values()]
    .filter((entry) => entry.milli !== 0)
    .sort((a, b) => a.line.itemCode.localeCompare(b.line.itemCode))
    .map(({ line, milli }) => ({
      inventoryItemId: line.inventoryItemId,
      code: line.itemCode,
      name: line.itemName,
      kind: line.itemKind,
      unitCode: line.unitCode,
      quantity: fromMilli(milli),
    }));

/** quantityMilli × factorMilli / 1000 × servings, rounded half up to thousandths. */
const scaled = (quantityMilli: number, factorMilli: number, servings: number) =>
  Math.round((quantityMilli * factorMilli * servings) / 1000);

/** Ingredient requirements for order lines (BR-14). */
export function computeRequirements(
  ctx: CatalogContext,
  recipes: RecipeBook,
  lines: readonly QuoteLineInput[],
) {
  const grand: Totals = new Map();
  const results = lines.map((input, index) => {
    const entry = ctx.variants.get(input.variantId);
    const errors: (
      | LineError
      | { code: "CA_RECIPE_NOT_FOUND"; message: string; variantId?: string; optionValueId?: string }
    )[] = [];
    if (!entry)
      return {
        index,
        sku: null,
        quantity: input.quantity,
        recipeIds: [],
        steps: [],
        items: [],
        errors: [
          { code: "CA_VARIANT_NOT_FOUND" as const, message: "Món hoặc size không tồn tại." },
        ],
      };
    const { product, variant } = entry;
    const selection = resolveSelection(ctx, product, input.options);
    errors.push(...selection.errors.filter((error) => error.code !== "CA_OPTION_UNAVAILABLE"));
    const factors = new Map<string, number>();
    for (const option of selection.selected)
      if (option.value.recipeFactorMilli !== null)
        factors.set(option.group.kind, option.value.recipeFactorMilli);

    const totals: Totals = new Map();
    const recipeIds: string[] = [];
    let steps: string[] = [];
    const drinks =
      product.type === "COMBO"
        ? product.comboItems.map((component) => ({
            variantId: component.variantId,
            servings: component.quantity * input.quantity,
          }))
        : [{ variantId: variant.id, servings: input.quantity }];
    for (const drink of drinks) {
      const recipe = recipes.forVariant(drink.variantId);
      if (!recipe) {
        if (product.type !== "FOOD")
          errors.push({
            code: "CA_RECIPE_NOT_FOUND",
            message: "Món chưa có công thức đã duyệt.",
            variantId: drink.variantId,
          });
        continue;
      }
      recipeIds.push(recipe.id);
      if (steps.length === 0) steps = recipe.steps;
      for (const line of recipe.items) {
        const factor = line.scaleBy === "NONE" ? 1000 : (factors.get(line.scaleBy) ?? 1000);
        add(totals, line, scaled(line.quantityMilli, factor, drink.servings));
      }
    }
    for (const option of selection.selected) {
      if (option.group.kind !== "TOPPING") continue;
      const recipe = recipes.forOptionValue(option.value.id);
      if (!recipe) {
        errors.push({
          code: "CA_RECIPE_NOT_FOUND",
          message: "Topping chưa có công thức đã duyệt.",
          optionValueId: option.value.id,
        });
        continue;
      }
      recipeIds.push(recipe.id);
      for (const line of recipe.items)
        add(totals, line, scaled(line.quantityMilli, 1000, option.quantity * input.quantity));
    }
    for (const value of totals.values()) add(grand, value.line, value.milli);
    return {
      index,
      sku: variant.sku,
      quantity: input.quantity,
      recipeIds,
      steps,
      items: toItems(totals),
      errors,
    };
  });
  return { lines: results, totals: toItems(grand) };
}
