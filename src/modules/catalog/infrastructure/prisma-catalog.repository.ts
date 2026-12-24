import { Prisma, type PrismaClient } from "../../../generated/prisma/client.js";
import { AppError, notFound } from "../../../shared/application/errors.js";
import type {
  CatalogRepository,
  CatalogUnitOfWork,
  SubstitutionRecord,
  WriteGuard,
} from "../application/ports/catalog.repository.js";
import type {
  CategoryRecord,
  MenuLockRecord,
  OptionGroupRecord,
  OptionValueRecord,
  PriceListRecord,
  ProductRecord,
  RecipeHeader,
  RecipeRecord,
  RecipeTarget,
} from "../domain/admin.js";
import { toMilli, type ApprovedRecipe, type CatalogData } from "../domain/catalog.js";

type Database = PrismaClient | Prisma.TransactionClient;

const productInclude = {
  variants: { orderBy: { sortOrder: "asc" } },
  optionGroups: true,
  optionValues: { include: { value: { select: { optionGroupId: true } } } },
  comboItems: true,
} as const;
type ProductRow = Prisma.ProductGetPayload<{ include: typeof productInclude }>;

const recipeInclude = {
  items: {
    include: { inventoryItem: { include: { baseUnit: true } } },
    orderBy: { sortOrder: "asc" },
  },
  steps: { orderBy: { stepNo: "asc" } },
  variant: { select: { sku: true } },
  optionValue: { select: { code: true } },
  outputItem: { select: { code: true } },
} as const;
type RecipeRow = Prisma.RecipeGetPayload<{ include: typeof recipeInclude }>;

const lockInclude = {
  product: { select: { name: true } },
  variant: { select: { sku: true } },
  optionValue: { select: { name: true } },
} as const;
type LockRow = Prisma.BranchMenuLockGetPayload<{ include: typeof lockInclude }>;

const decimal = (value: Prisma.Decimal) => value.toFixed(3);

/** Drops undefined fields so a Patch<T> can be handed to Prisma. */
function defined<T extends object>(patch: T): { [K in keyof T]?: Exclude<T[K], undefined> } {
  return Object.fromEntries(Object.entries(patch).filter(([, value]) => value !== undefined)) as {
    [K in keyof T]?: Exclude<T[K], undefined>;
  };
}

function toProduct(record: ProductRow): ProductRecord {
  return {
    id: record.id,
    code: record.code,
    name: record.name,
    description: record.description,
    type: record.type,
    status: record.status,
    categoryId: record.categoryId,
    imageKey: record.imageKey,
    imageUrl: record.imageUrl,
    tags: record.tags,
    isFeatured: record.isFeatured,
    featuredRank: record.featuredRank,
    sortOrder: record.sortOrder,
    lockVersion: record.lockVersion,
    createdById: record.createdById,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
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
        .sort((a, b) => a.sortOrder - b.sortOrder)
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

function toApprovedRecipe(record: RecipeRow): ApprovedRecipe {
  return {
    id: record.id,
    yieldMilli: toMilli(decimal(record.yieldQuantity)),
    steps: record.steps.map((step) => step.instruction),
    items: record.items.map((item) => ({
      inventoryItemId: item.inventoryItemId,
      itemCode: item.inventoryItem.code,
      itemName: item.inventoryItem.name,
      itemKind: item.inventoryItem.kind,
      unitCode: item.inventoryItem.baseUnit.code,
      quantityMilli: toMilli(decimal(item.quantity)),
      scaleBy: item.scaleBy,
    })),
  };
}

type Actors = Map<string, string>;
const actor = (names: Actors, id: string) => ({ id, fullName: names.get(id) ?? null });

/** M03: names of the recipe's creator, submitter and reviewer (ids that match no user stay null). */
async function recipeActors(db: Database, records: readonly RecipeRow[]): Promise<Actors> {
  const ids = [
    ...new Set(
      records.flatMap((r) =>
        [r.createdById, r.submittedById, r.reviewedById].filter((id): id is string => !!id),
      ),
    ),
  ];
  if (ids.length === 0) return new Map();
  const users = await db.user.findMany({
    where: { id: { in: ids } },
    select: { id: true, fullName: true },
  });
  return new Map(users.map((user) => [user.id, user.fullName]));
}

const substitutionInclude = {
  fromItem: { select: { id: true, code: true, name: true } },
  toItem: { select: { id: true, code: true, name: true } },
} as const;
type SubstitutionRow = Prisma.RecipeSubstitutionGetPayload<{
  include: typeof substitutionInclude;
}>;

async function substitutionActors(db: Database, rows: readonly SubstitutionRow[]) {
  const ids = [...new Set(rows.flatMap((r) => (r.appliedById ? [r.appliedById] : [])))];
  if (ids.length === 0) return new Map<string, string>();
  const users = await db.user.findMany({
    where: { id: { in: ids } },
    select: { id: true, fullName: true },
  });
  return new Map(users.map((user) => [user.id, user.fullName]));
}

function toSubstitution(row: SubstitutionRow, names: Actors): SubstitutionRecord {
  return {
    id: row.id,
    status: row.status as SubstitutionRecord["status"],
    fromItemId: row.fromItemId,
    toItemId: row.toItemId,
    quantity: row.quantity,
    plan: row.plan as unknown as SubstitutionRecord["plan"],
    sourceRecipeIds: row.sourceRecipeIds,
    newRecipeIds: row.newRecipeIds,
    disposition: row.disposition,
    reason: row.reason,
    createdById: row.createdById,
    createdAt: row.createdAt,
    expiresAt: row.expiresAt,
    appliedById: row.appliedById,
    appliedAt: row.appliedAt,
    fromItem: row.fromItem,
    toItem: row.toItem,
    appliedBy: row.appliedById ? actor(names, row.appliedById) : null,
  };
}

function toRecipe(record: RecipeRow, names: Actors = new Map()): RecipeRecord {
  return {
    id: record.id,
    code: record.code,
    targetType: record.targetType,
    variantId: record.variantId,
    optionValueId: record.optionValueId,
    outputItemId: record.outputItemId,
    versionNo: record.versionNo,
    yieldQuantity: decimal(record.yieldQuantity),
    status: record.status,
    changeReason: record.changeReason,
    priority: record.priority,
    createdById: record.createdById,
    submittedById: record.submittedById,
    actors: {
      createdBy: actor(names, record.createdById),
      submittedBy: record.submittedById ? actor(names, record.submittedById) : null,
      reviewedBy: record.reviewedById ? actor(names, record.reviewedById) : null,
    },
    submittedAt: record.submittedAt,
    reviewedById: record.reviewedById,
    reviewedAt: record.reviewedAt,
    reviewNote: record.reviewNote,
    approvedAt: record.approvedAt,
    sku: record.variant?.sku ?? null,
    optionCode: record.optionValue?.code ?? null,
    outputItemCode: record.outputItem?.code ?? null,
    lockVersion: record.lockVersion,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    items: record.items.map((item) => ({
      id: item.id,
      inventoryItemId: item.inventoryItemId,
      itemCode: item.inventoryItem.code,
      itemName: item.inventoryItem.name,
      unitCode: item.inventoryItem.baseUnit.code,
      quantity: decimal(item.quantity),
      scaleBy: item.scaleBy,
      note: item.note,
    })),
    steps: record.steps.map(({ stepNo, instruction }) => ({ stepNo, instruction })),
  };
}

function toLock(record: LockRow): MenuLockRecord {
  return {
    id: record.id,
    branchId: record.branchId,
    productId: record.productId,
    productName: record.product?.name ?? null,
    variantId: record.variantId,
    sku: record.variant?.sku ?? null,
    optionValueId: record.optionValueId,
    optionName: record.optionValue?.name ?? null,
    reason: record.reason,
    note: record.note,
    lockedById: record.lockedById,
    lockedAt: record.lockedAt,
    releasedById: record.releasedById,
    releasedAt: record.releasedAt,
    releaseNote: record.releaseNote,
  };
}

function toPriceList(
  record: Prisma.PriceListGetPayload<{
    include: { items: true; _count: { select: { items: true } } };
  }>,
): PriceListRecord {
  return {
    id: record.id,
    code: record.code,
    name: record.name,
    branchId: record.branchId,
    channel: record.channel,
    effectiveFrom: record.effectiveFrom,
    status: record.status,
    note: record.note,
    createdById: record.createdById,
    submittedAt: record.submittedAt,
    reviewedById: record.reviewedById,
    reviewedAt: record.reviewedAt,
    reviewNote: record.reviewNote,
    lockVersion: record.lockVersion,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    itemCount: record._count.items,
    items: record.items.map((item) => ({
      id: item.id,
      variantId: item.variantId,
      optionValueId: item.optionValueId,
      productId: item.productId,
      priceVnd: item.priceVnd,
    })),
  };
}

const toCategory = (record: CategoryRecord): CategoryRecord => ({
  id: record.id,
  code: record.code,
  name: record.name,
  description: record.description,
  sortOrder: record.sortOrder,
  isActive: record.isActive,
  createdAt: record.createdAt,
  updatedAt: record.updatedAt,
});

function toOptionValue(record: Prisma.OptionValueGetPayload<object>): OptionValueRecord {
  const factor = record.recipeFactor === null ? null : decimal(record.recipeFactor);
  return {
    id: record.id,
    optionGroupId: record.optionGroupId,
    code: record.code,
    name: record.name,
    recipeFactor: factor,
    recipeFactorMilli: factor === null ? null : toMilli(factor),
    sortOrder: record.sortOrder,
    isActive: record.isActive,
  };
}

function toOptionGroup(
  record: Prisma.OptionGroupGetPayload<{ include: { values: true } }>,
): OptionGroupRecord {
  return {
    id: record.id,
    code: record.code,
    name: record.name,
    kind: record.kind,
    selectionMode: record.selectionMode,
    sortOrder: record.sortOrder,
    isActive: record.isActive,
    values: record.values.map(toOptionValue),
  };
}

const statusWhere = <S extends string>(guard: WriteGuard<S>) => ({
  status: { in: (Array.isArray(guard.status) ? guard.status : [guard.status]) as S[] },
  ...(guard.lockVersion === undefined ? {} : { lockVersion: guard.lockVersion }),
});

const targetWhere = (target: RecipeTarget) => ({
  targetType: target.targetType,
  variantId: target.variantId,
  optionValueId: target.optionValueId,
  outputItemId: target.outputItemId,
});

const priceListInclude = { items: true, _count: { select: { items: true } } } as const;

export function createPrismaCatalogRepository(db: Database): CatalogRepository {
  // A transaction runs on one connection: issue its queries one at a time (pg forbids overlap).
  const inTransaction = !("$transaction" in db);
  async function all<T extends readonly unknown[]>(tasks: {
    [K in keyof T]: () => Promise<T[K]>;
  }): Promise<T> {
    if (!inTransaction) return (await Promise.all(tasks.map((task) => task()))) as unknown as T;
    const results: unknown[] = [];
    for (const task of tasks) results.push(await task());
    return results as unknown as T;
  }
  async function replaceRecipeContent(
    recipeId: string,
    items:
      | {
          inventoryItemId: string;
          quantity: string;
          scaleBy: "NONE" | "SUGAR_LEVEL" | "ICE_LEVEL";
          note: string;
        }[]
      | undefined,
    steps: string[] | undefined,
  ) {
    if (items) {
      await db.recipeItem.deleteMany({ where: { recipeId } });
      await db.recipeItem.createMany({
        data: items.map((item, sortOrder) => ({ ...item, recipeId, sortOrder })),
      });
    }
    if (steps) {
      await db.recipeStep.deleteMany({ where: { recipeId } });
      if (steps.length)
        await db.recipeStep.createMany({
          data: steps.map((instruction, index) => ({ recipeId, stepNo: index + 1, instruction })),
        });
    }
  }

  return {
    // --- Read model ---------------------------------------------------------
    findBranch: (branchId) =>
      db.branch.findUnique({
        where: { id: branchId },
        select: { id: true, code: true, name: true, isActive: true, acceptsOnline: true },
      }),

    async loadCatalogData({ branchId, at, includeDrafts = false }): Promise<CatalogData> {
      const [categories, groups, values, products, prices, locks] = await all([
        () => db.category.findMany(),
        () => db.optionGroup.findMany(),
        () => db.optionValue.findMany(),
        () =>
          db.product.findMany({
            where: includeDrafts ? {} : { status: { not: "DRAFT" } },
            include: productInclude,
          }),
        () =>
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
        () =>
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
        values: values.map(toOptionValue),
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
        if (record.variantId) byVariant.set(record.variantId, toApprovedRecipe(record));
        if (record.optionValueId) byOptionValue.set(record.optionValueId, toApprovedRecipe(record));
      }
      return { byVariant, byOptionValue };
    },

    async approvedRecipeHeaders({ variantIds, optionValueIds }) {
      const records = await db.recipe.findMany({
        where: {
          status: "APPROVED",
          OR: [{ variantId: { in: variantIds } }, { optionValueId: { in: optionValueIds } }],
        },
        select: { id: true, code: true, versionNo: true, variantId: true, optionValueId: true },
      });
      const headers = new Map<string, RecipeHeader>();
      for (const { id, code, versionNo, variantId, optionValueId } of records)
        headers.set((variantId ?? optionValueId) as string, { id, code, versionNo });
      return headers;
    },

    // --- Categories ---------------------------------------------------------
    async listCategories({ isActive }) {
      const records = await db.category.findMany({
        where: isActive === undefined ? {} : { isActive },
        orderBy: [{ sortOrder: "asc" }, { code: "asc" }],
      });
      return records.map(toCategory);
    },
    async findCategory(id) {
      const record = await db.category.findUnique({ where: { id } });
      return record ? toCategory(record) : null;
    },
    categoryCodeExists: async (code) => (await db.category.count({ where: { code } })) > 0,
    createCategory: async (input) => toCategory(await db.category.create({ data: input })),
    updateCategory: async (id, patch) =>
      toCategory(await db.category.update({ where: { id }, data: defined(patch) })),

    // --- Option groups ------------------------------------------------------
    async listOptionGroups() {
      const records = await db.optionGroup.findMany({
        include: { values: { orderBy: [{ sortOrder: "asc" }, { code: "asc" }] } },
        orderBy: [{ sortOrder: "asc" }, { code: "asc" }],
      });
      return records.map(toOptionGroup);
    },
    async findOptionGroup(id) {
      const record = await db.optionGroup.findUnique({
        where: { id },
        include: { values: { orderBy: [{ sortOrder: "asc" }, { code: "asc" }] } },
      });
      if (!record) return null;
      return toOptionGroup(record);
    },
    optionGroupCodeExists: async (code) => (await db.optionGroup.count({ where: { code } })) > 0,
    createOptionGroup: async (input) => (await db.optionGroup.create({ data: input })).id,
    async updateOptionGroup(id, patch) {
      await db.optionGroup.update({ where: { id }, data: defined(patch) });
    },
    async findOptionValue(id) {
      const record = await db.optionValue.findUnique({ where: { id } });
      return record ? toOptionValue(record) : null;
    },
    optionValueCodeExists: async (optionGroupId, code) =>
      (await db.optionValue.count({ where: { optionGroupId, code } })) > 0,
    createOptionValue: async (optionGroupId, input) =>
      (await db.optionValue.create({ data: { ...input, optionGroupId } })).id,
    async updateOptionValue(id, patch) {
      await db.optionValue.update({ where: { id }, data: defined(patch) });
    },

    // --- Products -----------------------------------------------------------
    async listProducts({ q, categoryId, type, status, sort, page, pageSize }) {
      const where: Prisma.ProductWhereInput = {
        ...(categoryId ? { categoryId } : {}),
        ...(type ? { type } : {}),
        ...(status ? { status } : {}),
        ...(q
          ? {
              OR: [
                { code: { contains: q, mode: "insensitive" } },
                { name: { contains: q, mode: "insensitive" } },
              ],
            }
          : {}),
      };
      const orderBy: Prisma.ProductOrderByWithRelationInput[] =
        sort === "updatedAt"
          ? [{ updatedAt: "desc" }, { code: "asc" }]
          : sort === "createdAt"
            ? [{ createdAt: "desc" }, { code: "asc" }]
            : sort === "sortOrder"
              ? [{ sortOrder: "asc" }, { code: "asc" }]
              : sort === "name"
                ? [{ name: "asc" }, { code: "asc" }]
                : [{ code: "asc" }];
      const [records, total] = await all([
        () =>
          db.product.findMany({
            where,
            include: productInclude,
            orderBy,
            skip: (page - 1) * pageSize,
            take: pageSize,
          }),
        () => db.product.count({ where }),
      ]);
      return { items: records.map(toProduct), total };
    },
    async findProduct(id) {
      const record = await db.product.findUnique({ where: { id }, include: productInclude });
      return record ? toProduct(record) : null;
    },
    productCodeExists: async (code) => (await db.product.count({ where: { code } })) > 0,
    async createProduct(input) {
      const product = await db.product.create({
        data: {
          code: input.code,
          name: input.name,
          description: input.description,
          type: input.type,
          categoryId: input.categoryId,
          tags: input.tags,
          isFeatured: input.isFeatured,
          featuredRank: input.featuredRank,
          sortOrder: input.sortOrder,
          createdById: input.createdById,
          variants: {
            create: input.variants.map((variant) => ({
              ...variant,
              sku: `${input.code}-${variant.sizeCode}`,
            })),
          },
          comboItems: {
            create: input.comboItems.map((item) => ({
              componentVariantId: item.variantId,
              quantity: item.quantity,
            })),
          },
        },
      });
      if (input.optionGroups.length) {
        await db.productOptionGroup.createMany({
          data: input.optionGroups.map(({ values: _values, ...config }) => ({
            ...config,
            productId: product.id,
          })),
        });
        await db.productOptionValue.createMany({
          data: input.optionGroups.flatMap((config) =>
            config.values.map((value) => ({ ...value, productId: product.id })),
          ),
        });
      }
      return product.id;
    },
    async updateProduct(id, guard, patch) {
      const result = await db.product.updateMany({
        where: {
          id,
          ...(guard.lockVersion === undefined ? {} : { lockVersion: guard.lockVersion }),
        },
        data: { ...defined(patch), lockVersion: { increment: 1 } },
      });
      return result.count > 0;
    },
    async productUsage(id) {
      const variantOrOverride = { OR: [{ variant: { productId: id } }, { productId: id }] };
      const [prices, recipes, combos, locks] = await all([
        () =>
          db.priceListItem.count({
            where: { ...variantOrOverride, priceList: { status: { not: "DRAFT" } } },
          }),
        () => db.recipe.count({ where: { variant: { productId: id }, status: { not: "DRAFT" } } }),
        () => db.comboItem.count({ where: { component: { productId: id } } }),
        () => db.branchMenuLock.count({ where: { productId: id } }),
      ]);
      return {
        blocking: [
          ...(prices ? ["PRICE_LIST"] : []),
          ...(recipes ? ["RECIPE"] : []),
          ...(combos ? ["COMBO"] : []),
          ...(locks ? ["MENU_LOCK"] : []),
        ],
      };
    },
    async deleteProduct(id) {
      await db.priceListItem.deleteMany({
        where: { OR: [{ variant: { productId: id } }, { productId: id }] },
      });
      await db.recipe.deleteMany({ where: { variant: { productId: id } } });
      await db.comboItem.deleteMany({ where: { comboProductId: id } });
      await db.productVariant.deleteMany({ where: { productId: id } });
      await db.product.delete({ where: { id } });
    },
    async findVariant(id) {
      const record = await db.productVariant.findUnique({
        where: { id },
        include: { product: { select: { type: true, status: true } } },
      });
      if (!record) return null;
      return {
        id: record.id,
        productId: record.productId,
        sku: record.sku,
        sizeCode: record.sizeCode,
        displayName: record.displayName,
        isActive: record.isActive,
        sortOrder: record.sortOrder,
        productType: record.product.type,
        productStatus: record.product.status,
      };
    },
    addVariant: async (productId, sku, input) =>
      (await db.productVariant.create({ data: { ...input, productId, sku } })).id,
    async updateVariant(id, patch) {
      await db.productVariant.update({ where: { id }, data: defined(patch) });
    },
    async replaceOptionConfig(productId, configs) {
      await db.productOptionValue.deleteMany({ where: { productId } });
      await db.productOptionGroup.deleteMany({ where: { productId } });
      if (!configs.length) return;
      await db.productOptionGroup.createMany({
        data: configs.map(({ values: _values, ...config }) => ({ ...config, productId })),
      });
      await db.productOptionValue.createMany({
        data: configs.flatMap((config) => config.values.map((value) => ({ ...value, productId }))),
      });
    },
    async replaceComboItems(productId, items) {
      await db.comboItem.deleteMany({ where: { comboProductId: productId } });
      if (items.length)
        await db.comboItem.createMany({
          data: items.map((item) => ({
            comboProductId: productId,
            componentVariantId: item.variantId,
            quantity: item.quantity,
          })),
        });
    },
    async pendingVariantPrices(variantIds) {
      const records = await db.priceListItem.findMany({
        where: {
          variantId: { in: variantIds },
          priceList: { status: { in: ["DRAFT", "PENDING_APPROVAL"] } },
        },
        select: { variantId: true, priceVnd: true },
        orderBy: { priceList: { updatedAt: "desc" } },
      });
      const prices = new Map<string, number>();
      for (const record of records)
        if (record.variantId && !prices.has(record.variantId))
          prices.set(record.variantId, record.priceVnd);
      return prices;
    },

    // --- Price lists --------------------------------------------------------
    async listPriceLists({ status, page, pageSize }) {
      const where = status ? { status } : {};
      const [records, total] = await all([
        () =>
          db.priceList.findMany({
            where,
            include: { items: { take: 0 }, _count: { select: { items: true } } },
            orderBy: [{ createdAt: "desc" }, { id: "asc" }],
            skip: (page - 1) * pageSize,
            take: pageSize,
          }),
        () => db.priceList.count({ where }),
      ]);
      return { items: records.map(toPriceList), total };
    },
    async findPriceList(id) {
      const record = await db.priceList.findUnique({ where: { id }, include: priceListInclude });
      return record ? toPriceList(record) : null;
    },
    async nextPriceListCode(year) {
      const prefix = `PL-${year}-`;
      const codes = await db.priceList.findMany({
        where: { code: { startsWith: prefix } },
        select: { code: true },
      });
      const max = codes.reduce(
        (top, { code }) => Math.max(top, Number(code.slice(prefix.length)) || 0),
        0,
      );
      return `${prefix}${String(max + 1).padStart(4, "0")}`;
    },
    async createPriceList({ items, ...input }) {
      const record = await db.priceList.create({
        data: { ...input, items: { create: items } },
      });
      return record.id;
    },
    async updatePriceList(id, guard, { items, ...patch }) {
      const result = await db.priceList.updateMany({
        where: { id, ...statusWhere(guard) },
        data: { ...defined(patch), lockVersion: { increment: 1 } },
      });
      if (!result.count) return false;
      if (items) {
        await db.priceListItem.deleteMany({ where: { priceListId: id } });
        if (items.length)
          await db.priceListItem.createMany({
            data: items.map((item) => ({ ...item, priceListId: id })),
          });
      }
      return true;
    },
    async deletePriceList(id, guard) {
      return (await db.priceList.deleteMany({ where: { id, ...statusWhere(guard) } })).count > 0;
    },

    // --- Recipes ------------------------------------------------------------
    async listRecipes({
      targetType,
      productId,
      optionValueId,
      outputItemId,
      status,
      page,
      pageSize,
    }) {
      const where: Prisma.RecipeWhereInput = {
        ...(targetType ? { targetType } : {}),
        ...(productId ? { variant: { productId } } : {}),
        ...(optionValueId ? { optionValueId } : {}),
        ...(outputItemId ? { outputItemId } : {}),
        ...(status ? { status } : {}),
      };
      const [records, total] = await all([
        () =>
          db.recipe.findMany({
            where,
            include: recipeInclude,
            orderBy: [{ code: "asc" }],
            skip: (page - 1) * pageSize,
            take: pageSize,
          }),
        () => db.recipe.count({ where }),
      ]);
      const names = await recipeActors(db, records);
      return { items: records.map((record) => toRecipe(record, names)), total };
    },
    async findRecipe(id) {
      const record = await db.recipe.findUnique({ where: { id }, include: recipeInclude });
      return record ? toRecipe(record, await recipeActors(db, [record])) : null;
    },
    async maxRecipeVersion(target) {
      const result = await db.recipe.aggregate({
        where: targetWhere(target),
        _max: { versionNo: true },
      });
      return result._max.versionNo ?? 0;
    },
    async findApprovedRecipeId(target, excludeId) {
      const record = await db.recipe.findFirst({
        where: { ...targetWhere(target), status: "APPROVED", id: { not: excludeId } },
        select: { id: true },
      });
      return record?.id ?? null;
    },
    async createRecipe({ items, steps, ...input }) {
      const record = await db.recipe.create({ data: input });
      await replaceRecipeContent(record.id, items, steps);
      return record.id;
    },
    async updateRecipe(id, guard, { items, steps, ...patch }) {
      const result = await db.recipe.updateMany({
        where: { id, ...statusWhere(guard) },
        data: { ...defined(patch), lockVersion: { increment: 1 } },
      });
      if (!result.count) return false;
      await replaceRecipeContent(id, items, steps);
      return true;
    },
    async deleteRecipe(id, guard) {
      return (await db.recipe.deleteMany({ where: { id, ...statusWhere(guard) } })).count > 0;
    },
    async itemUnitCosts(ids) {
      if (ids.length === 0) return new Map();
      const rows = await db.$queryRaw<{ id: string; cost: unknown }[]>`
        SELECT inventory_item_id::text AS id,
               sum(quantity * unit_cost) / nullif(sum(quantity), 0) AS cost
        FROM inventory_lots
        WHERE inventory_item_id = ANY(${ids}::uuid[]) AND quality = 'PASS' AND quantity > 0
        GROUP BY 1`;
      return new Map(
        rows.filter((r) => r.cost !== null).map((r) => [r.id, Number(r.cost)] as const),
      );
    },
    async variantProductNames(variantIds) {
      if (variantIds.length === 0) return new Map();
      const rows = await db.productVariant.findMany({
        where: { id: { in: variantIds } },
        select: { id: true, product: { select: { name: true } } },
      });
      return new Map(rows.map((row) => [row.id, row.product.name]));
    },
    async createSubstitution({ plan, ...input }) {
      const row = await db.recipeSubstitution.create({
        data: { ...input, plan: plan as unknown as Prisma.InputJsonValue },
        select: { id: true },
      });
      return row.id;
    },
    async findSubstitution(id) {
      const row = await db.recipeSubstitution.findUnique({ where: { id }, include: substitutionInclude });
      return row ? toSubstitution(row, await substitutionActors(db, [row])) : null;
    },
    async markSubstitutionApplied(id, { newRecipeIds, disposition, reason, appliedById, at }) {
      const result = await db.recipeSubstitution.updateMany({
        where: { id, status: "PREVIEW" },
        data: { status: "APPLIED", newRecipeIds, disposition, reason, appliedById, appliedAt: at },
      });
      return result.count === 1;
    },
    async substitutionsOf(recipeId) {
      const rows = await db.recipeSubstitution.findMany({
        where: {
          status: "APPLIED",
          OR: [{ sourceRecipeIds: { has: recipeId } }, { newRecipeIds: { has: recipeId } }],
        },
        include: substitutionInclude,
        orderBy: [{ appliedAt: "desc" }, { id: "asc" }],
      });
      const names = await substitutionActors(db, rows);
      return rows.map((row) => toSubstitution(row, names));
    },
    async findInventoryItems(ids) {
      const records = await db.inventoryItem.findMany({
        where: { id: { in: ids } },
        include: { baseUnit: { select: { code: true } } },
      });
      return records.map((record) => ({
        id: record.id,
        code: record.code,
        name: record.name,
        kind: record.kind,
        isActive: record.isActive,
        unitCode: record.baseUnit.code,
      }));
    },

    // --- Menu locks ---------------------------------------------------------
    async listLocks({ branchId, active }) {
      const records = await db.branchMenuLock.findMany({
        where: {
          branchId,
          ...(active === undefined
            ? {}
            : active
              ? { releasedAt: null }
              : { releasedAt: { not: null } }),
        },
        include: lockInclude,
        orderBy: [{ lockedAt: "desc" }, { id: "asc" }],
        take: 500,
      });
      return records.map(toLock);
    },
    async findLock(id) {
      const record = await db.branchMenuLock.findUnique({ where: { id }, include: lockInclude });
      return record ? toLock(record) : null;
    },
    async hasActiveLock(branchId, target) {
      return (
        (await db.branchMenuLock.count({ where: { branchId, ...target, releasedAt: null } })) > 0
      );
    },
    createLock: async (input) => (await db.branchMenuLock.create({ data: input })).id,
    async releaseLock(id, input) {
      const result = await db.branchMenuLock.updateMany({
        where: { id, releasedAt: null },
        data: input,
      });
      return result.count > 0;
    },

    // --- Audit --------------------------------------------------------------
    async audit(entry) {
      await db.auditLog.create({
        data: { ...entry, details: entry.details as Prisma.InputJsonValue },
      });
    },
  };
}

export function createPrismaCatalogUnitOfWork(prisma: PrismaClient): CatalogUnitOfWork {
  return {
    async run(work) {
      for (let attempt = 0; ; attempt += 1) {
        try {
          return await prisma.$transaction((tx) => work(createPrismaCatalogRepository(tx)), {
            isolationLevel: "Serializable",
            timeout: 15_000,
          });
        } catch (error) {
          if (error instanceof Prisma.PrismaClientKnownRequestError) {
            if (error.code === "P2034" && attempt < 3) continue;
            if (error.code === "P2034")
              throw new AppError(
                409,
                "CA_CONCURRENT_UPDATE",
                "Dữ liệu đang được cập nhật đồng thời. Vui lòng thử lại.",
              );
            if (error.code === "P2002")
              throw new AppError(409, "CA_CONFLICT", "Dữ liệu bị trùng với bản ghi đã có.");
            if (error.code === "P2003")
              throw new AppError(409, "CA_IN_USE", "Dữ liệu đang được tham chiếu ở nơi khác.");
            if (error.code === "P2025") throw notFound();
          }
          throw error;
        }
      }
    },
  };
}
