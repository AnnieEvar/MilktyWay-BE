import type { Product } from "./catalog.js";
import {
  comboItemsView,
  isOptionValueAvailable,
  optionPriceFor,
  productUnavailableReason,
  variantUnavailableReason,
  type CatalogContext,
} from "./pricing.js";

/** Public menu view of one product at one branch (API contract P1). */
export function menuProduct(ctx: CatalogContext, product: Product) {
  const variants = product.variants
    .filter((variant) => variant.isActive)
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map((variant) => ({
      id: variant.id,
      sku: variant.sku,
      sizeCode: variant.sizeCode,
      displayName: variant.displayName,
      priceVnd: ctx.prices.variantPrice(variant.id),
      isAvailable: variantUnavailableReason(ctx, product, variant) === null,
    }));
  const available = variants.filter((variant) => variant.isAvailable && variant.priceVnd !== null);
  const priced = variants.filter((variant) => variant.priceVnd !== null);
  const priceFromVnd = Math.min(
    ...(available.length ? available : priced).map((v) => v.priceVnd as number),
  );

  const optionGroups = [...product.optionGroups]
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .flatMap((config) => {
      const group = ctx.groups.get(config.optionGroupId);
      if (!group?.isActive) return [];
      const values = [...config.values]
        .sort((a, b) => a.sortOrder - b.sortOrder)
        .flatMap((link) => {
          const value = ctx.values.get(link.optionValueId);
          if (!value?.isActive) return [];
          const priceVnd = product.type === "COMBO" ? 0 : optionPriceFor(ctx, product, value);
          return [
            {
              optionValueId: value.id,
              code: value.code,
              isDefault: link.isDefault,
              priceVnd,
              isAvailable: isOptionValueAvailable(ctx, value) && priceVnd !== null,
            },
          ];
        });
      return [
        {
          optionGroupId: group.id,
          code: group.code,
          isRequired: config.isRequired,
          minSelect: config.minSelect,
          maxSelect: group.selectionMode === "SINGLE" ? 1 : config.maxSelect,
          maxQuantityPerValue: config.maxQuantityPerValue,
          values,
        },
      ];
    });

  const unavailableReason = productUnavailableReason(ctx, product);
  return {
    id: product.id,
    code: product.code,
    name: product.name,
    description: product.description,
    type: product.type,
    categoryId: product.categoryId,
    imageUrl: product.imageUrl,
    tags: product.tags,
    isFeatured: product.isFeatured,
    featuredRank: product.featuredRank,
    sortOrder: product.sortOrder,
    isAvailable: unavailableReason === null,
    unavailableReason,
    priceFromVnd: Number.isFinite(priceFromVnd) ? priceFromVnd : null,
    variants,
    optionGroups,
    comboItems: comboItemsView(ctx, product),
  };
}

/** ACTIVE products of active categories, ordered for display. */
export function menuProducts(ctx: CatalogContext) {
  return [...ctx.products.values()]
    .filter(
      (product) => product.status === "ACTIVE" && ctx.categories.get(product.categoryId)?.isActive,
    )
    .sort((a, b) => a.sortOrder - b.sortOrder || a.code.localeCompare(b.code))
    .map((product) => menuProduct(ctx, product));
}

export function menuOptionGroups(ctx: CatalogContext) {
  return [...ctx.groups.values()]
    .filter((group) => group.isActive)
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map((group) => ({
      id: group.id,
      code: group.code,
      name: group.name,
      kind: group.kind,
      selectionMode: group.selectionMode,
      sortOrder: group.sortOrder,
      values: [...ctx.values.values()]
        .filter((value) => value.optionGroupId === group.id && value.isActive)
        .sort((a, b) => a.sortOrder - b.sortOrder)
        .map((value) => ({
          id: value.id,
          code: value.code,
          name: value.name,
          sortOrder: value.sortOrder,
        })),
    }));
}

export function menuCategories(ctx: CatalogContext) {
  return [...ctx.categories.values()]
    .filter((category) => category.isActive)
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map((category) => ({
      id: category.id,
      code: category.code,
      name: category.name,
      sortOrder: category.sortOrder,
    }));
}
