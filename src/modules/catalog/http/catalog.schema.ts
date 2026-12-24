import { z } from "zod";

export const idSchema = z.uuid();

// --- Shared pieces ----------------------------------------------------------

const queryBoolean = z.enum(["true", "false"]).transform((value) => value === "true");
const page = {
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
};
const name = z.string().trim().min(1).max(120);
const note = z.string().trim().max(1000);
const sortOrder = z.number().int().min(0).max(100_000);
const lockVersion = z.number().int().min(0);
const dateTime = z.iso.datetime({ offset: true }).transform((value) => new Date(value));
const priceVnd = z.number().int().min(0).max(10_000_000);
/** Decimal with up to 3 decimals, as a string or number (e.g. "112.5"). */
const decimal = z
  .union([z.string().trim(), z.number().nonnegative()])
  .transform((value) => String(value))
  .pipe(z.string().regex(/^\d{1,9}(\.\d{1,3})?$/));

const productType = z.enum(["DRINK", "COMBO", "FOOD"]);
const productStatus = z.enum(["DRAFT", "ACTIVE", "INACTIVE"]);
const sizeCode = z.enum(["M", "L", "ONE"]);
const productTag = z.enum(["BEST_SELLER", "FAVORITE", "NEW", "SEASONAL", "REFRESHING", "SAVING"]);
const approvalStatus = z.enum(["DRAFT", "PENDING_APPROVAL", "APPROVED", "REJECTED"]);
const recipeStatus = z.enum(["DRAFT", "PENDING_APPROVAL", "APPROVED", "REJECTED", "SUPERSEDED"]);
const scaleBy = z.enum(["NONE", "SUGAR_LEVEL", "ICE_LEVEL"]);

// --- Public (P1–P3) and requirements (E10) ----------------------------------

export const menuQuerySchema = z.object({ branchId: z.uuid() }).strict();

const quoteLine = z
  .object({
    variantId: z.uuid(),
    quantity: z.number().int().min(1).max(999),
    options: z
      .array(
        z
          .object({ optionValueId: z.uuid(), quantity: z.number().int().min(1).max(10).optional() })
          .strict(),
      )
      .max(20)
      .default([]),
    clientUnitPriceVnd: z.number().int().min(0).max(100_000_000).optional(),
  })
  .strict();

export const priceQuoteSchema = z
  .object({ branchId: z.uuid(), lines: z.array(quoteLine).min(1).max(50) })
  .strict();

export const requirementsSchema = z
  .object({ branchId: z.uuid().optional(), lines: z.array(quoteLine).min(1).max(50) })
  .strict();

// --- Categories (C1–C3) ------------------------------------------------------

const categoryFields = {
  name,
  description: z.string().trim().max(1000).nullable(),
  sortOrder,
  isActive: z.boolean(),
};
export const categoryListSchema = z.object({ isActive: queryBoolean.optional() }).strict();
export const createCategorySchema = z
  .object({
    code: z
      .string()
      .trim()
      .toLowerCase()
      .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/)
      .max(60),
    ...categoryFields,
    description: categoryFields.description.default(null),
    sortOrder: sortOrder.default(0),
    isActive: z.boolean().default(true),
  })
  .strict();
export const updateCategorySchema = z.object(categoryFields).partial().strict();

// --- Option groups (G1–G5) ---------------------------------------------------

const recipeFactor = z
  .union([z.string().trim(), z.number().nonnegative()])
  .transform((value) => String(value))
  .pipe(z.string().regex(/^\d(\.\d{1,3})?$/))
  .nullable();
export const createOptionGroupSchema = z
  .object({
    code: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z][A-Z0-9_]*$/)
      .max(40),
    name,
    kind: z.enum(["SUGAR_LEVEL", "ICE_LEVEL", "TOPPING", "OTHER"]),
    selectionMode: z.enum(["SINGLE", "MULTIPLE"]),
    sortOrder: sortOrder.default(0),
  })
  .strict();
export const updateOptionGroupSchema = z
  .object({ name, sortOrder, isActive: z.boolean() })
  .partial()
  .strict();
export const createOptionValueSchema = z
  .object({
    code: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z0-9_]+$/)
      .max(40),
    name,
    recipeFactor: recipeFactor.optional(),
    sortOrder: sortOrder.default(0),
  })
  .strict();
export const updateOptionValueSchema = z
  .object({ name, recipeFactor, sortOrder, isActive: z.boolean() })
  .partial()
  .strict();

// --- Products (R1–R12) -------------------------------------------------------

const optionConfig = z
  .object({
    optionGroupId: z.uuid(),
    isRequired: z.boolean(),
    minSelect: z.number().int().min(0).max(50).default(0),
    maxSelect: z.number().int().min(1).max(50).nullable(),
    maxQuantityPerValue: z.number().int().min(1).max(10).default(1),
    sortOrder: sortOrder.optional(),
    values: z
      .array(
        z
          .object({
            optionValueId: z.uuid(),
            isDefault: z.boolean().optional(),
            sortOrder: sortOrder.optional(),
          })
          .strict(),
      )
      .max(50),
  })
  .strict();
const comboItem = z
  .object({ componentVariantId: z.uuid(), quantity: z.number().int().min(1).max(20) })
  .strict();
const recipeItem = z
  .object({
    inventoryItemId: z.uuid(),
    quantity: decimal,
    scaleBy: scaleBy.default("NONE"),
    note: z.string().trim().max(200).default(""),
  })
  .strict();
const steps = z.array(z.string().trim().min(1).max(500)).max(30).default([]);
const productFields = {
  name,
  description: z.string().trim().max(2000),
  categoryId: z.uuid(),
  tags: z.array(productTag).max(6),
  isFeatured: z.boolean(),
  featuredRank: z.number().int().min(1).max(1000).nullable(),
  sortOrder,
};

export const productListSchema = z
  .object({
    ...page,
    q: z.string().trim().min(1).max(100).optional(),
    categoryId: z.uuid().optional(),
    type: productType.optional(),
    status: productStatus.optional(),
    sort: z.enum(["sortOrder", "code", "name", "updatedAt", "createdAt"]).default("sortOrder"),
  })
  .strict();

export const createProductSchema = z
  .object({
    code: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z0-9-]{2,20}$/),
    type: productType,
    ...productFields,
    description: productFields.description.default(""),
    tags: productFields.tags.default([]),
    isFeatured: z.boolean().default(false),
    featuredRank: productFields.featuredRank.default(null),
    sortOrder: sortOrder.default(0),
    variants: z
      .array(
        z
          .object({
            sizeCode,
            displayName: z.string().trim().max(60).optional(),
            sortOrder: sortOrder.optional(),
          })
          .strict(),
      )
      .max(3)
      .default([]),
    optionGroups: z.array(optionConfig).max(20).default([]),
    comboItems: z.array(comboItem).max(20).default([]),
    initialPrices: z
      .object({
        effectiveFrom: dateTime,
        variants: z.array(z.object({ sizeCode, priceVnd }).strict()).max(3).default([]),
        optionOverrides: z
          .array(z.object({ optionValueId: z.uuid(), priceVnd }).strict())
          .max(50)
          .default([]),
      })
      .strict()
      .optional(),
    initialRecipes: z
      .array(
        z
          .object({
            sizeCode,
            changeReason: z.string().trim().min(1).max(500).default("Công thức ban đầu"),
            items: z.array(recipeItem).min(1).max(50),
            steps,
          })
          .strict(),
      )
      .max(3)
      .default([]),
  })
  .strict();

export const updateProductSchema = z
  .object(productFields)
  .partial()
  .extend({ lockVersion })
  .strict();
export const lockVersionSchema = z.object({ lockVersion }).strict();
export const deactivateSchema = z
  .object({ lockVersion, reason: z.string().trim().min(1).max(500) })
  .strict();
export const addVariantSchema = z
  .object({
    sizeCode,
    displayName: z.string().trim().max(60).optional(),
    sortOrder: sortOrder.optional(),
  })
  .strict();
export const updateVariantSchema = z
  .object({ displayName: z.string().trim().min(1).max(60), sortOrder, isActive: z.boolean() })
  .partial()
  .strict();
export const replaceOptionsSchema = z
  .object({ lockVersion, optionGroups: z.array(optionConfig).max(20) })
  .strict();
export const replaceComboItemsSchema = z
  .object({ lockVersion, items: z.array(comboItem).max(20) })
  .strict();

// --- Price lists (L1–L10) ----------------------------------------------------

const priceItem = z
  .object({
    variantId: z.uuid().nullable().optional(),
    optionValueId: z.uuid().nullable().optional(),
    productId: z.uuid().nullable().optional(),
    priceVnd,
  })
  .strict();
export const priceListListSchema = z
  .object({ ...page, status: approvalStatus.optional() })
  .strict();
export const createPriceListSchema = z
  .object({
    name,
    effectiveFrom: dateTime,
    note: note.default(""),
    copyFromCurrent: z.boolean().default(false),
    copyFromPriceListId: z.uuid().optional(),
    branchId: z.uuid().nullable().optional(),
    channel: z.string().nullable().optional(),
    items: z.array(priceItem).max(2000).default([]),
  })
  .strict();
export const updatePriceListSchema = z
  .object({
    lockVersion,
    name: name.optional(),
    effectiveFrom: dateTime.optional(),
    note: note.optional(),
    items: z.array(priceItem).max(2000).optional(),
  })
  .strict();
export const approveSchema = z.object({ note: note.default("") }).strict();
/** Apply = submit + approve of a DRAFT in one step. */
export const applySchema = z.object({ lockVersion, note: note.default("") }).strict();
export const rejectSchema = z.object({ note: z.string().trim().min(1).max(1000) }).strict();
export const effectivePricesSchema = z
  .object({ productId: z.uuid(), at: dateTime.optional() })
  .strict();

// --- Recipes (E1–E9) ---------------------------------------------------------

export const recipeListSchema = z
  .object({
    ...page,
    targetType: z.enum(["VARIANT", "OPTION_VALUE", "INVENTORY_ITEM"]).optional(),
    productId: z.uuid().optional(),
    optionValueId: z.uuid().optional(),
    outputItemId: z.uuid().optional(),
    status: recipeStatus.optional(),
  })
  .strict();
const changeReason = z.string().trim().min(1).max(500);
/** M05: 1 = core (P1), 2 = normal (P2), 3 = low (P3). */
const priority = z.number().int().min(1).max(3);
export const createRecipeSchema = z.union([
  z.object({ fromRecipeId: z.uuid(), changeReason, priority: priority.optional() }).strict(),
  z
    .object({
      targetType: z.enum(["VARIANT", "OPTION_VALUE", "INVENTORY_ITEM"]),
      variantId: z.uuid().nullable().default(null),
      optionValueId: z.uuid().nullable().default(null),
      outputItemId: z.uuid().nullable().default(null),
      yieldQuantity: decimal.default("1"),
      changeReason,
      items: z.array(recipeItem).min(1).max(50),
      steps,
      priority: priority.optional(),
    })
    .strict(),
]);
export const updateRecipeSchema = z
  .object({
    lockVersion,
    yieldQuantity: decimal.optional(),
    changeReason: changeReason.optional(),
    items: z.array(recipeItem).min(1).max(50).optional(),
    steps: z.array(z.string().trim().min(1).max(500)).max(30).optional(),
    priority: priority.optional(),
  })
  .strict();

// --- RCP-01–03 bulk ingredient substitution ----------------------------------------

export const substitutionPreviewSchema = z
  .object({
    fromInventoryItemId: z.uuid(),
    toInventoryItemId: z.uuid(),
    /** New quantity per replaced line, base unit of the new item; omitted = keep each line's. */
    quantity: decimal.optional(),
    recipeIds: z.array(z.uuid()).min(1).max(50),
  })
  .strict();
export const substitutionApplySchema = z
  .object({
    previewId: z.uuid(),
    reason: z.string().trim().min(1).max(500),
    disposition: z.enum(["SELL_THROUGH", "DISCARD_REMAKE"]),
  })
  .strict();

// --- Menu locks (B1–B3) ------------------------------------------------------

export const lockListSchema = z.object({ active: queryBoolean.optional() }).strict();
export const createLockSchema = z
  .object({
    productId: z.uuid().nullable().optional(),
    variantId: z.uuid().nullable().optional(),
    optionValueId: z.uuid().nullable().optional(),
    reason: z.enum(["OUT_OF_STOCK", "EQUIPMENT_ISSUE", "QUALITY_ISSUE", "OTHER"]),
    note: z.string().trim().max(500).default(""),
  })
  .strict()
  .refine((lock) => lock.reason !== "OTHER" || lock.note.length > 0, {
    path: ["note"],
    message: "note is required when reason is OTHER",
  });
export const releaseLockSchema = z
  .object({ note: z.string().trim().max(500).default("") })
  .strict();
