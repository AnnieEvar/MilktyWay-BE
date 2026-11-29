import type { Prisma, PrismaClient } from "../../../generated/prisma/client.js";
import type { CatalogRepository } from "../application/ports/catalog.repository.js";
import { toMilli, type ApprovedRecipe, type CatalogData, type Product } from "../domain/catalog.js";

type Database = PrismaClient | Prisma.TransactionClient;

const productInclude = {
  variants: true,
  optionGroups: true,
  optionValues: { include: { value: { select: { optionGroupId: true } } } },
  comboItems: true,
} as const;
type ProductRecord = Prisma.ProductGetPayload<{ include: typeof productInclude }>;

const recipeInclude = {
  items: {
    include: { inventoryItem: { include: { baseUnit: true } } },
    orderBy: { sortOrder: "asc" },
  },
  steps: { orderBy: { stepNo: "asc" } },
} as const;
type RecipeRecord = Prisma.RecipeGetPayload<{ include: typeof recipeInclude }>;

function toProduct(record: ProductRecord): Product {
  return {
    id: record.id,
    code: record.code,
    name: record.name,
    description: record.description,
    type: record.type,
    status: record.status,
    categoryId: record.categoryId,
    imageUrl: record.imageUrl,
    tags: record.tags,
    isFeatured: record.isFeatured,
    featuredRank: record.featuredRank,
    sortOrder: record.sortOrder,
    variants: record.variants.map((variant) => ({
      id: variant.id,
      productId: variant.productId,
      sku: variant.sku,
      sizeCode: variant.sizeCode,
      displayName: variant.displayName,
      isActive: variant.isActive,
      sortOrder: variant.sortOrder,
    })),
    optionGroups: record.optionGroups.map((config) => ({
      optionGroupId: config.optionGroupId,
      isRequired: config.isRequired,
      minSelect: config.minSelect,
      maxSelect: config.maxSelect,
      maxQuantityPerValue: config.maxQuantityPerValue,
      sortOrder: config.sortOrder,
      values: record.optionValues
        .filter((link) => link.value.optionGroupId === config.optionGroupId)
        .map((link) => ({
          optionValueId: link.optionValueId,
          isDefault: link.isDefault,
          sortOrder: link.sortOrder,
        })),
    })),
    comboItems: record.comboItems.map((item) => ({
      variantId: item.componentVariantId,
      quantity: item.quantity,
    })),
  };
}

function toRecipe(record: RecipeRecord): ApprovedRecipe {
  return {
    id: record.id,
    yieldMilli: toMilli(record.yieldQuantity.toString()),
    steps: record.steps.map((step) => step.instruction),
    items: record.items.map((item) => ({
      inventoryItemId: item.inventoryItemId,
      itemCode: item.inventoryItem.code,
      itemName: item.inventoryItem.name,
      unitCode: item.inventoryItem.baseUnit.code,
      quantityMilli: toMilli(item.quantity.toString()),
      scaleBy: item.scaleBy,
    })),
  };
}

export function createPrismaCatalogRepository(db: Database): CatalogRepository {
  return {
    findBranch: (branchId) =>
      db.branch.findUnique({
        where: { id: branchId },
        select: { id: true, code: true, name: true, isActive: true, acceptsOnline: true },
      }),

    async loadCatalogData({ branchId, at }): Promise<CatalogData> {
      const [categories, groups, values, products, prices, locks] = await Promise.all([
        db.category.findMany(),
        db.optionGroup.findMany(),
        db.optionValue.findMany(),
        db.product.findMany({ where: { status: { not: "DRAFT" } }, include: productInclude }),
        db.priceListItem.findMany({
          where: {
            priceList: {
              status: "APPROVED",
              branchId: null,
              channel: null,
              effectiveFrom: { lte: at },
            },
          },
          include: { priceList: { select: { effectiveFrom: true, reviewedAt: true } } },
        }),
        branchId
          ? db.branchMenuLock.findMany({
              where: { branchId, releasedAt: null },
              select: { productId: true, variantId: true, optionValueId: true },
            })
          : Promise.resolve([]),
      ]);
      return {
        categories: categories.map(({ id, code, name, sortOrder, isActive }) => ({
          id,
          code,
          name,
          sortOrder,
          isActive,
        })),
        groups: groups.map(({ id, code, name, kind, selectionMode, sortOrder, isActive }) => ({
          id,
          code,
          name,
          kind,
          selectionMode,
          sortOrder,
          isActive,
        })),
        values: values.map((value) => ({
          id: value.id,
          optionGroupId: value.optionGroupId,
          code: value.code,
          name: value.name,
          recipeFactorMilli:
            value.recipeFactor === null ? null : toMilli(value.recipeFactor.toString()),
          sortOrder: value.sortOrder,
          isActive: value.isActive,
        })),
        products: products.map(toProduct),
        prices: prices.map((item) => ({
          priceListId: item.priceListId,
          variantId: item.variantId,
          optionValueId: item.optionValueId,
          productId: item.productId,
          priceVnd: item.priceVnd,
          effectiveFrom: item.priceList.effectiveFrom,
          reviewedAt: item.priceList.reviewedAt,
        })),
        locks: {
          productIds: new Set(
            locks.flatMap((lock) => (lock.productId && !lock.variantId ? [lock.productId] : [])),
          ),
          variantIds: new Set(locks.flatMap((lock) => (lock.variantId ? [lock.variantId] : []))),
          optionValueIds: new Set(
            locks.flatMap((lock) => (lock.optionValueId ? [lock.optionValueId] : [])),
          ),
        },
      };
    },

    async loadApprovedRecipes({ variantIds, optionValueIds }) {
      const records = await db.recipe.findMany({
        where: {
          status: "APPROVED",
          OR: [{ variantId: { in: variantIds } }, { optionValueId: { in: optionValueIds } }],
        },
        include: recipeInclude,
      });
      const byVariant = new Map<string, ApprovedRecipe>();
      const byOptionValue = new Map<string, ApprovedRecipe>();
      for (const record of records) {
        if (record.variantId) byVariant.set(record.variantId, toRecipe(record));
        if (record.optionValueId) byOptionValue.set(record.optionValueId, toRecipe(record));
      }
      return { byVariant, byOptionValue };
    },
  };
}
