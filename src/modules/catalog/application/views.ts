/** Response shapes of the staff endpoints (doc/modules/catalog/03-api-contract.md). */
import type {
  MenuLockRecord,
  OptionGroupRecord,
  PriceListRecord,
  ProductRecord,
  RecipeHeader,
  RecipeRecord,
} from "../domain/admin.js";
import { comboItemsView, isPricedKind, type CatalogContext } from "../domain/pricing.js";
import { checkReadiness } from "../domain/readiness.js";

export function optionGroupView(group: OptionGroupRecord) {
  return {
    id: group.id,
    code: group.code,
    name: group.name,
    kind: group.kind,
    selectionMode: group.selectionMode,
    sortOrder: group.sortOrder,
    isActive: group.isActive,
    values: group.values.map((value) => ({
      id: value.id,
      code: value.code,
      name: value.name,
      recipeFactor: value.recipeFactor,
      sortOrder: value.sortOrder,
      isActive: value.isActive,
    })),
  };
}

export function productSummary(ctx: CatalogContext, product: ProductRecord) {
  const variants = product.variants.map((variant) => ({
    id: variant.id,
    sku: variant.sku,
    sizeCode: variant.sizeCode,
    displayName: variant.displayName,
    isActive: variant.isActive,
    currentPriceVnd: ctx.prices.variantPrice(variant.id),
  }));
  const prices = variants.flatMap((variant) =>
    variant.isActive && variant.currentPriceVnd !== null ? [variant.currentPriceVnd] : [],
  );
  return {
    id: product.id,
    code: product.code,
    name: product.name,
    type: product.type,
    status: product.status,
    categoryId: product.categoryId,
    imageUrl: product.imageUrl,
    tags: product.tags,
    isFeatured: product.isFeatured,
    featuredRank: product.featuredRank,
    sortOrder: product.sortOrder,
    lockVersion: product.lockVersion,
    createdAt: product.createdAt,
    updatedAt: product.updatedAt,
    priceFromVnd: prices.length ? Math.min(...prices) : null,
    variants,
  };
}

export function productDetail(
  ctx: CatalogContext,
  product: ProductRecord,
  recipes: ReadonlyMap<string, RecipeHeader>,
  pendingPrices: ReadonlyMap<string, number>,
) {
  return {
    id: product.id,
    code: product.code,
    name: product.name,
    description: product.description,
    type: product.type,
    status: product.status,
    categoryId: product.categoryId,
    imageUrl: product.imageUrl,
    imageKey: product.imageKey,
    tags: product.tags,
    isFeatured: product.isFeatured,
    featuredRank: product.featuredRank,
    sortOrder: product.sortOrder,
    lockVersion: product.lockVersion,
    createdAt: product.createdAt,
    updatedAt: product.updatedAt,
    variants: product.variants.map((variant) => ({
      id: variant.id,
      sku: variant.sku,
      sizeCode: variant.sizeCode,
      displayName: variant.displayName,
      sortOrder: variant.sortOrder,
      isActive: variant.isActive,
      currentPriceVnd: ctx.prices.variantPrice(variant.id),
      pendingPriceVnd: pendingPrices.get(variant.id) ?? null,
      approvedRecipe: recipes.get(variant.id) ?? null,
    })),
    optionGroups: [...product.optionGroups]
      .sort((a, b) => a.sortOrder - b.sortOrder)
      .map((config) => {
        const group = ctx.groups.get(config.optionGroupId);
        const priced = group ? isPricedKind(group) : false;
        return {
          optionGroupId: config.optionGroupId,
          code: group?.code ?? "",
          name: group?.name ?? "",
          kind: group?.kind ?? null,
          selectionMode: group?.selectionMode ?? null,
          isRequired: config.isRequired,
          minSelect: config.minSelect,
          maxSelect: config.maxSelect,
          maxQuantityPerValue: config.maxQuantityPerValue,
          sortOrder: config.sortOrder,
          values: config.values.map((link) => {
            const value = ctx.values.get(link.optionValueId);
            const price = priced ? ctx.prices.optionEntry(link.optionValueId, product.id) : null;
            return {
              optionValueId: link.optionValueId,
              code: value?.code ?? "",
              name: value?.name ?? "",
              isDefault: link.isDefault,
              sortOrder: link.sortOrder,
              isActive: value?.isActive ?? false,
              currentPriceVnd: priced ? (price?.priceVnd ?? null) : 0,
              hasOverride: price?.source === "OVERRIDE",
              approvedRecipe: recipes.get(link.optionValueId) ?? null,
            };
          }),
        };
      }),
    comboItems: comboItemsView(ctx, product),
    readiness: checkReadiness(ctx, product, new Set(recipes.keys())),
  };
}

/** Chain-wide effective price of a price line's target ("*" = no product override). */
function currentPrice(ctx: CatalogContext, item: PriceListRecord["items"][number]) {
  if (item.variantId) return ctx.prices.variantPrice(item.variantId);
  const entry = ctx.prices.optionEntry(item.optionValueId as string, item.productId ?? "*");
  if (item.productId) return entry?.priceVnd ?? null;
  return entry?.source === "DEFAULT" ? entry.priceVnd : null;
}

export function priceListView(ctx: CatalogContext, list: PriceListRecord, withItems = true) {
  const { items, ...header } = list;
  if (!withItems) return header;
  const rows = items.map((item) => {
    const variant = item.variantId ? ctx.variants.get(item.variantId) : undefined;
    const value = item.optionValueId ? ctx.values.get(item.optionValueId) : undefined;
    return {
      id: item.id,
      variantId: item.variantId,
      sku: variant?.variant.sku ?? null,
      optionValueId: item.optionValueId,
      optionCode: value?.code ?? null,
      productId: item.productId,
      productCode: item.productId ? (ctx.products.get(item.productId)?.code ?? null) : null,
      priceVnd: item.priceVnd,
      currentPriceVnd: currentPrice(ctx, item),
    };
  });
  rows.sort((a, b) =>
    (a.sku ?? `~${a.optionCode}${a.productCode ?? ""}`).localeCompare(
      b.sku ?? `~${b.optionCode}${b.productCode ?? ""}`,
    ),
  );
  return { ...header, items: rows };
}

export function recipeSummary(recipe: RecipeRecord) {
  const summary: Partial<RecipeRecord> = { ...recipe };
  delete summary.items;
  delete summary.steps;
  return { ...summary, itemCount: recipe.items.length };
}

export function lockView(lock: MenuLockRecord) {
  return {
    id: lock.id,
    branchId: lock.branchId,
    target: {
      type: lock.optionValueId ? "OPTION_VALUE" : lock.variantId ? "VARIANT" : "PRODUCT",
      productId: lock.productId,
      productName: lock.productName,
      variantId: lock.variantId,
      sku: lock.sku,
      optionValueId: lock.optionValueId,
      optionName: lock.optionName,
    },
    reason: lock.reason,
    note: lock.note,
    lockedById: lock.lockedById,
    lockedAt: lock.lockedAt,
    releasedById: lock.releasedById,
    releasedAt: lock.releasedAt,
    releaseNote: lock.releaseNote,
    isActive: lock.releasedAt === null,
  };
}
