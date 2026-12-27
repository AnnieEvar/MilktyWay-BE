import { z } from "zod";
import {
  dataResponse,
  jsonSchema,
  operation,
  schemaRef,
  type ApiSchema,
} from "../../../shared/http/openapi.js";
import * as schemas from "./catalog.schema.js";

// --- Response shapes (mirror application/views.ts and domain/*) ---------------

const uuid = z.uuid();
const date = z.iso.datetime();
const decimal = z.string().describe('Decimal with up to 3 places, e.g. "112.500".');
const productType = z.enum(["DRINK", "COMBO", "FOOD"]);
const sizeCode = z.enum(["M", "L", "ONE"]);
const productTag = z.enum(["BEST_SELLER", "FAVORITE", "NEW", "SEASONAL", "REFRESHING", "SAVING"]);
const groupKind = z.enum(["SUGAR_LEVEL", "ICE_LEVEL", "TOPPING", "OTHER"]);
const selectionMode = z.enum(["SINGLE", "MULTIPLE"]);
const approvalStatus = z.enum(["DRAFT", "PENDING_APPROVAL", "APPROVED", "REJECTED"]);
const recipeStatus = z.enum([...approvalStatus.options, "SUPERSEDED"]);
const recipeTarget = z.enum(["VARIANT", "OPTION_VALUE", "INVENTORY_ITEM"]);
const scaleBy = z.enum(["NONE", "SUGAR_LEVEL", "ICE_LEVEL"]);
const recipeHeader = z.object({ id: uuid, code: z.string(), versionNo: z.number().int() });

const category = z.object({
  id: uuid,
  code: z.string(),
  name: z.string(),
  description: z.string().nullable(),
  sortOrder: z.number().int(),
  isActive: z.boolean(),
  createdAt: date,
  updatedAt: date,
});

const optionGroup = z.object({
  id: uuid,
  code: z.string(),
  name: z.string(),
  kind: groupKind,
  selectionMode,
  sortOrder: z.number().int(),
  isActive: z.boolean(),
  values: z.array(
    z.object({
      id: uuid,
      code: z.string(),
      name: z.string(),
      recipeFactor: decimal.nullable(),
      sortOrder: z.number().int(),
      isActive: z.boolean(),
    }),
  ),
});

const comboItem = z.object({
  variantId: uuid,
  sku: z.string(),
  productName: z.string(),
  quantity: z.number().int(),
});

const readiness = z.object({
  isReady: z.boolean(),
  problems: z.array(
    z.object({
      code: z.enum([
        "CATEGORY_INACTIVE",
        "NO_ACTIVE_VARIANT",
        "VARIANT_PRICE_MISSING",
        "VARIANT_RECIPE_MISSING",
        "OPTION_DEFAULT_MISSING",
        "OPTION_PRICE_MISSING",
        "OPTION_RECIPE_MISSING",
        "COMBO_EMPTY",
        "COMBO_COMPONENT_INVALID",
      ]),
      variantId: uuid.optional(),
      sku: z.string().optional(),
      optionGroupId: uuid.optional(),
      optionValueId: uuid.optional(),
    }),
  ),
});

const productBase = {
  id: uuid,
  code: z.string(),
  name: z.string(),
  type: productType,
  status: z.enum(["DRAFT", "ACTIVE", "INACTIVE"]),
  categoryId: uuid,
  imageUrl: z.string().nullable(),
  tags: z.array(productTag),
  isFeatured: z.boolean(),
  featuredRank: z.number().int().nullable(),
  sortOrder: z.number().int(),
  lockVersion: z.number().int(),
  createdAt: date,
  updatedAt: date,
};

const productSummary = z.object({
  ...productBase,
  priceFromVnd: z.number().int().nullable(),
  variants: z.array(
    z.object({
      id: uuid,
      sku: z.string(),
      sizeCode,
      displayName: z.string(),
      isActive: z.boolean(),
      currentPriceVnd: z.number().int().nullable(),
    }),
  ),
});

const productDetail = z.object({
  ...productBase,
  description: z.string(),
  imageKey: z.string().nullable(),
  variants: z.array(
    z.object({
      id: uuid,
      sku: z.string(),
      sizeCode,
      displayName: z.string(),
      sortOrder: z.number().int(),
      isActive: z.boolean(),
      currentPriceVnd: z.number().int().nullable(),
      pendingPriceVnd: z.number().int().nullable(),
      approvedRecipe: recipeHeader.nullable(),
    }),
  ),
  optionGroups: z.array(
    z.object({
      optionGroupId: uuid,
      code: z.string(),
      name: z.string(),
      kind: groupKind.nullable(),
      selectionMode: selectionMode.nullable(),
      isRequired: z.boolean(),
      minSelect: z.number().int(),
      maxSelect: z.number().int().nullable(),
      maxQuantityPerValue: z.number().int(),
      sortOrder: z.number().int(),
      values: z.array(
        z.object({
          optionValueId: uuid,
          code: z.string(),
          name: z.string(),
          isDefault: z.boolean(),
          sortOrder: z.number().int(),
          isActive: z.boolean(),
          currentPriceVnd: z.number().int().nullable(),
          hasOverride: z.boolean(),
          approvedRecipe: recipeHeader.nullable(),
        }),
      ),
    }),
  ),
  comboItems: z.array(comboItem),
  readiness,
});

const menuProduct = z.object({
  id: uuid,
  code: z.string(),
  name: z.string(),
  description: z.string(),
  type: productType,
  categoryId: uuid,
  imageUrl: z.string().nullable(),
  tags: z.array(productTag),
  isFeatured: z.boolean(),
  featuredRank: z.number().int().nullable(),
  sortOrder: z.number().int(),
  isAvailable: z.boolean(),
  unavailableReason: z
    .enum(["LOCKED", "VARIANTS_UNAVAILABLE", "COMPONENT_UNAVAILABLE", "PRICE_MISSING"])
    .nullable(),
  priceFromVnd: z.number().int().nullable(),
  variants: z.array(
    z.object({
      id: uuid,
      sku: z.string(),
      sizeCode,
      displayName: z.string(),
      priceVnd: z.number().int().nullable(),
      isAvailable: z.boolean(),
    }),
  ),
  optionGroups: z.array(
    z.object({
      optionGroupId: uuid,
      code: z.string(),
      isRequired: z.boolean(),
      minSelect: z.number().int(),
      maxSelect: z.number().int().nullable(),
      maxQuantityPerValue: z.number().int(),
      values: z.array(
        z.object({
          optionValueId: uuid,
          code: z.string(),
          isDefault: z.boolean(),
          priceVnd: z.number().int().nullable(),
          isAvailable: z.boolean(),
        }),
      ),
    }),
  ),
  comboItems: z.array(comboItem),
});

const menu = z.object({
  branch: z.object({
    id: uuid,
    code: z.string(),
    name: z.string(),
    isActive: z.boolean(),
    acceptsOnline: z.boolean(),
  }),
  generatedAt: date,
  categories: z.array(
    z.object({ id: uuid, code: z.string(), name: z.string(), sortOrder: z.number().int() }),
  ),
  optionGroups: z.array(
    z.object({
      id: uuid,
      code: z.string(),
      name: z.string(),
      kind: groupKind,
      selectionMode,
      sortOrder: z.number().int(),
      values: z.array(
        z.object({ id: uuid, code: z.string(), name: z.string(), sortOrder: z.number().int() }),
      ),
    }),
  ),
  products: z.array(menuProduct),
});

const lineError = z.object({
  code: z.string().describe("CA_* line error code, e.g. CA_OPTION_REQUIRED or CA_PRICE_CHANGED."),
  message: z.string(),
  optionValueId: uuid.optional(),
  variantId: uuid.optional(),
});

const lineSnapshot = z
  .object({
    productId: uuid,
    productCode: z.string(),
    productName: z.string(),
    productType,
    variantId: uuid,
    sku: z.string(),
    sizeCode,
    options: z.array(
      z.object({
        optionGroupCode: z.string(),
        optionValueId: uuid,
        code: z.string(),
        name: z.string(),
        quantity: z.number().int(),
        unitPriceVnd: z.number().int(),
        isDefaultApplied: z.boolean(),
      }),
    ),
    comboItems: z.array(comboItem),
    basePriceVnd: z.number().int(),
    unitPriceVnd: z.number().int(),
  })
  .describe("Order line snapshot contract (D-B7): the order module stores this object as-is.");

const priceQuote = z.object({
  branchId: uuid,
  pricedAt: date,
  isValid: z.boolean(),
  subtotalVnd: z.number().int(),
  lines: z.array(
    z.object({
      index: z.number().int(),
      status: z.enum(["OK", "INVALID"]),
      errors: z.array(lineError),
      snapshot: lineSnapshot.nullable(),
      quantity: z.number().int(),
      lineTotalVnd: z.number().int().nullable(),
      priceChanged: z.boolean(),
    }),
  ),
});

const requirementItem = z.object({
  inventoryItemId: uuid,
  code: z.string(),
  name: z.string(),
  kind: z
    .enum(["RAW", "PREPARED", "PACKAGING"])
    .describe("RAW = F0 (used as bought), PREPARED = F1 (made in store)."),
  unitCode: z.string(),
  quantity: decimal,
});
const requirements = z.object({
  lines: z.array(
    z.object({
      index: z.number().int(),
      sku: z.string().nullable(),
      quantity: z.number().int(),
      recipeIds: z.array(uuid),
      steps: z.array(z.string()),
      items: z.array(requirementItem),
      errors: z.array(lineError),
    }),
  ),
  totals: z.array(requirementItem),
});

const actorRef = z.object({ id: uuid, fullName: z.string().nullable() });
const reviewFields = {
  createdById: uuid,
  submittedAt: date.nullable(),
  reviewedById: uuid.nullable(),
  reviewedAt: date.nullable(),
  reviewNote: z.string().nullable(),
  lockVersion: z.number().int(),
  createdAt: date,
  updatedAt: date,
};

const priceListSummary = z.object({
  id: uuid,
  code: z.string(),
  name: z.string(),
  branchId: uuid.nullable(),
  channel: z.string().nullable(),
  effectiveFrom: date,
  status: approvalStatus,
  note: z.string(),
  itemCount: z.number().int(),
  ...reviewFields,
});
const priceList = priceListSummary.extend({
  items: z.array(
    z.object({
      id: uuid,
      variantId: uuid.nullable(),
      sku: z.string().nullable(),
      optionValueId: uuid.nullable(),
      optionCode: z.string().nullable(),
      productId: uuid.nullable(),
      productCode: z.string().nullable(),
      priceVnd: z.number().int(),
      currentPriceVnd: z.number().int().nullable(),
    }),
  ),
});

const effectivePrices = z.object({
  productId: uuid,
  at: date,
  variants: z.array(
    z.object({
      variantId: uuid,
      sku: z.string(),
      priceVnd: z.number().int().nullable(),
      priceListId: uuid.nullable(),
    }),
  ),
  options: z.array(
    z.object({
      optionValueId: uuid,
      code: z.string(),
      priceVnd: z.number().int().nullable(),
      source: z.enum(["OVERRIDE", "DEFAULT"]).nullable(),
      priceListId: uuid.nullable(),
    }),
  ),
});

const recipeSummary = z.object({
  id: uuid,
  code: z.string(),
  targetType: recipeTarget,
  variantId: uuid.nullable(),
  optionValueId: uuid.nullable(),
  outputItemId: uuid.nullable(),
  versionNo: z.number().int(),
  yieldQuantity: decimal,
  status: recipeStatus,
  changeReason: z.string(),
  approvedAt: date.nullable(),
  priority: z
    .number()
    .int()
    .describe(
      "M05: 1 = core (P1) … 3 = low (P3). PATCH with priority alone changes it on any live version.",
    ),
  submittedById: uuid.nullable(),
  actors: z
    .object({
      createdBy: actorRef,
      submittedBy: actorRef.nullable(),
      reviewedBy: actorRef.nullable(),
    })
    .describe(
      "M03: names of the creator, submitter and reviewer; fullName null for an unknown id.",
    ),
  sku: z.string().nullable(),
  optionCode: z.string().nullable(),
  outputItemCode: z.string().nullable(),
  ...reviewFields,
});
const recipe = recipeSummary.extend({
  items: z.array(
    z.object({
      id: uuid,
      inventoryItemId: uuid,
      itemCode: z.string(),
      itemName: z.string(),
      unitCode: z.string(),
      quantity: decimal,
      scaleBy,
      note: z.string(),
    }),
  ),
  steps: z.array(z.object({ stepNo: z.number().int(), instruction: z.string() })),
});

const recipeCost = z
  .object({
    basis: z.literal("AVERAGE_PASS_LOT"),
    pricedAt: date,
    totalVnd: z.number().int().nullable(),
    perYieldUnitVnd: z.number().int().nullable(),
    missingItems: z.array(z.object({ inventoryItemId: uuid, itemCode: z.string() })),
    lines: z.array(
      z.object({
        inventoryItemId: uuid,
        itemCode: z.string(),
        quantity: decimal,
        unitCostVnd: z.number().nullable(),
        costVnd: z.number().int().nullable(),
      }),
    ),
  })
  .describe(
    "M05: estimated cost priced now from the average PASS lot cost of each item, at the standard quantity (sugar/ice 100%). A VARIANT recipe is one size. totalVnd is never partial: null when any item has no priced lot (listed in missingItems).",
  );

const menuLock = z.object({
  id: uuid,
  branchId: uuid,
  target: z.object({
    type: z.enum(["PRODUCT", "VARIANT", "OPTION_VALUE"]),
    productId: uuid.nullable(),
    productName: z.string().nullable(),
    variantId: uuid.nullable(),
    sku: z.string().nullable(),
    optionValueId: uuid.nullable(),
    optionName: z.string().nullable(),
  }),
  reason: z.enum(["OUT_OF_STOCK", "EQUIPMENT_ISSUE", "QUALITY_ISSUE", "OTHER"]),
  note: z.string(),
  lockedById: uuid,
  lockedAt: date,
  releasedById: uuid.nullable(),
  releasedAt: date.nullable(),
  releaseNote: z.string().nullable(),
  isActive: z.boolean(),
});

// --- Operation helpers ----------------------------------------------------------

const pathId = (name: string): ApiSchema => ({
  name,
  in: "path",
  required: true,
  schema: { type: "string", format: "uuid" },
});
const data = (name: string) => dataResponse(schemaRef(name));
const list = (name: string) => dataResponse({ type: "array", items: schemaRef(name) });
const page = (name: string) => dataResponse(schemaRef(name), true);

const catalogOperation = operation.bind(undefined, "CA - Catalog");
type Options = NonNullable<Parameters<typeof operation>[3]>;
/** Staff write: needs Bearer, X-Requested-With and an allowlisted Origin. */
const write = (id: string, summary: string, options: Options = {}) =>
  catalogOperation(id, summary, { browser: true, ...options });
/** Public route, rate limited per IP. */
const open = (id: string, summary: string, options: Options = {}) =>
  catalogOperation(id, summary, { public: true, ...options });

const PRODUCT = [pathId("productId")];
const PRICE_LIST = [pathId("priceListId")];
const RECIPE = [pathId("recipeId")];
const BRANCH = [pathId("branchId")];

export const catalogOpenApi = {
  schemas: {
    Category: jsonSchema(category),
    OptionGroup: jsonSchema(optionGroup),
    ProductSummary: jsonSchema(productSummary),
    ProductDetail: jsonSchema(productDetail),
    ProductReadiness: jsonSchema(readiness),
    MenuProduct: jsonSchema(menuProduct),
    Menu: jsonSchema(menu),
    LineSnapshot: jsonSchema(lineSnapshot),
    PriceQuote: jsonSchema(priceQuote),
    Requirements: jsonSchema(requirements),
    PriceListSummary: jsonSchema(priceListSummary),
    PriceList: jsonSchema(priceList),
    EffectivePrices: jsonSchema(effectivePrices),
    RecipeSummary: jsonSchema(
      recipeSummary.extend({
        estimatedCostVnd: z
          .number()
          .int()
          .nullable()
          .describe(
            "M05: cost.totalVnd of GET /catalog/recipes/{id}; null when a price is missing.",
          ),
      }),
    ),
    Recipe: jsonSchema(recipe),
    RecipeDetail: jsonSchema(recipe.extend({ cost: recipeCost })),
    RecipeApproval: jsonSchema(z.object({ recipe, supersededRecipeId: uuid.nullable() })),
    MenuLock: jsonSchema(menuLock),
  },
  paths: {
    // --- Public (P1–P3) ---------------------------------------------------------
    "/api/v1/catalog/menu": {
      get: open("getMenu", "Get the menu of a branch", {
        query: schemas.menuQuerySchema,
        response: data("Menu"),
        description:
          "ACTIVE products of active categories. Unsellable products stay listed with isAvailable=false. Rate limited (120/min/IP). 404 CA_BRANCH_NOT_FOUND for a missing or inactive branch.",
      }),
    },
    "/api/v1/catalog/menu/products/{productId}": {
      get: open("getMenuProduct", "Get a menu product of a branch", {
        query: schemas.menuQuerySchema,
        parameters: PRODUCT,
        response: data("MenuProduct"),
        description: "Same shape as an element of P1 products. 404 if the product is not ACTIVE.",
      }),
    },
    "/api/v1/catalog/price-quotes": {
      post: open("quotePrices", "Quote prices for cart or POS lines", {
        body: schemas.priceQuoteSchema,
        response: data("PriceQuote"),
        description:
          "A well-formed payload always returns 200; problems are reported per line in lines[].errors. isValid=false if any line is INVALID; subtotalVnd sums only valid lines. CA_PRICE_CHANGED marks a line whose clientUnitPriceVnd differs.",
      }),
    },

    // --- Categories (C1–C3) -----------------------------------------------------
    "/api/v1/catalog/categories": {
      get: catalogOperation("listCategories", "List categories", {
        query: schemas.categoryListSchema,
        response: list("Category"),
      }),
      post: write("createCategory", "Create a category (ADMIN)", {
        body: schemas.createCategorySchema,
        status: 201,
        response: data("Category"),
      }),
    },
    "/api/v1/catalog/categories/{categoryId}": {
      patch: write("updateCategory", "Update a category (ADMIN)", {
        parameters: [pathId("categoryId")],
        body: schemas.updateCategorySchema,
        response: data("Category"),
        description:
          "409 CA_CATEGORY_IN_USE when `isActive: false` would turn off a category that still holds ACTIVE products; `details.products` lists their codes.",
      }),
    },

    // --- Products (R1–R14) ------------------------------------------------------
    "/api/v1/catalog/products": {
      get: catalogOperation("listProducts", "List products", {
        query: schemas.productListSchema,
        response: page("ProductSummary"),
      }),
      post: write("createProduct", "Create a draft product (ADMIN)", {
        body: schemas.createProductSchema,
        status: 201,
        response: dataResponse({
          allOf: [
            schemaRef("ProductDetail"),
            {
              type: "object",
              properties: {
                createdPriceListId: { type: ["string", "null"], format: "uuid" },
                createdRecipeIds: { type: "array", items: { type: "string", format: "uuid" } },
              },
            },
          ],
        }),
        description:
          "initialPrices creates a DRAFT price list; each initialRecipes entry creates a DRAFT recipe, in the same transaction. Upload the image separately (R13).",
      }),
    },
    "/api/v1/catalog/products/{productId}": {
      get: catalogOperation("getProduct", "Get a product", {
        parameters: PRODUCT,
        response: data("ProductDetail"),
      }),
      patch: write("updateProduct", "Update a product (ADMIN)", {
        parameters: PRODUCT,
        body: schemas.updateProductSchema,
        response: data("ProductDetail"),
        description: "code and type cannot change. 409 CA_VERSION_CONFLICT on a stale lockVersion.",
      }),
      delete: write("deleteProduct", "Delete a draft product (ADMIN)", {
        parameters: PRODUCT,
        status: 204,
      }),
    },
    "/api/v1/catalog/products/{productId}/readiness": {
      get: catalogOperation("getProductReadiness", "Get product activation readiness", {
        parameters: PRODUCT,
        response: data("ProductReadiness"),
      }),
    },
    "/api/v1/catalog/products/{productId}/activate": {
      post: write("activateProduct", "Activate a product (ADMIN)", {
        parameters: PRODUCT,
        body: schemas.lockVersionSchema,
        response: data("ProductDetail"),
        description:
          "DRAFT/INACTIVE → ACTIVE. 409 CA_PRODUCT_NOT_READY with details.problems when readiness fails.",
      }),
    },
    "/api/v1/catalog/products/{productId}/deactivate": {
      post: write("deactivateProduct", "Deactivate a product (ADMIN)", {
        parameters: PRODUCT,
        body: schemas.deactivateSchema,
        response: data("ProductDetail"),
      }),
    },
    "/api/v1/catalog/products/{productId}/variants": {
      post: write("addVariant", "Add a product size (ADMIN)", {
        parameters: PRODUCT,
        body: schemas.addVariantSchema,
        status: 201,
        response: data("ProductDetail"),
        description:
          "On an ACTIVE product the new size starts inactive until it has a price and a recipe.",
      }),
    },
    "/api/v1/catalog/variants/{variantId}": {
      patch: write("updateVariant", "Update a product size (ADMIN)", {
        parameters: [pathId("variantId")],
        body: schemas.updateVariantSchema,
        response: data("ProductDetail"),
        description:
          "Enabling a size on an ACTIVE product must pass readiness (409 CA_PRODUCT_NOT_READY).",
      }),
    },
    "/api/v1/catalog/products/{productId}/options": {
      put: write("replaceProductOptions", "Replace all product option groups (ADMIN)", {
        parameters: PRODUCT,
        body: schemas.replaceOptionsSchema,
        response: data("ProductDetail"),
      }),
    },
    "/api/v1/catalog/products/{productId}/combo-items": {
      put: write("replaceComboItems", "Replace all combo items (ADMIN)", {
        parameters: PRODUCT,
        body: schemas.replaceComboItemsSchema,
        response: data("ProductDetail"),
      }),
    },
    "/api/v1/catalog/products/{productId}/image": {
      put: {
        ...write("uploadProductImage", "Upload a product image (ADMIN)", {
          parameters: PRODUCT,
          response: dataResponse(
            jsonSchema(z.object({ imageUrl: z.string(), lockVersion: z.number().int() })),
          ),
          description:
            "Body is the raw image bytes (not multipart), max R2_MAX_IMAGE_BYTES. 422 CA_IMAGE_INVALID, 503 CA_IMAGE_STORAGE_DISABLED, 502 MEDIA_UPLOAD_FAILED.",
        }),
        requestBody: {
          required: true,
          content: Object.fromEntries(
            ["image/jpeg", "image/png", "image/webp"].map((type) => [
              type,
              { schema: { type: "string", format: "binary" } },
            ]),
          ),
        },
      },
      delete: write("deleteProductImage", "Delete a product image (ADMIN)", {
        parameters: PRODUCT,
        status: 204,
      }),
    },

    // --- Option groups (G1–G5) --------------------------------------------------
    "/api/v1/catalog/option-groups": {
      get: catalogOperation("listOptionGroups", "List option groups and values", {
        response: list("OptionGroup"),
      }),
      post: write("createOptionGroup", "Create an option group (ADMIN)", {
        body: schemas.createOptionGroupSchema,
        status: 201,
        response: data("OptionGroup"),
        description: "SUGAR_LEVEL and ICE_LEVEL groups must be SINGLE.",
      }),
    },
    "/api/v1/catalog/option-groups/{optionGroupId}": {
      patch: write("updateOptionGroup", "Update an option group (ADMIN)", {
        parameters: [pathId("optionGroupId")],
        body: schemas.updateOptionGroupSchema,
        response: data("OptionGroup"),
        description:
          "409 CA_OPTION_IN_USE when deactivating a group required by an ACTIVE product.",
      }),
    },
    "/api/v1/catalog/option-groups/{optionGroupId}/values": {
      post: write("createOptionValue", "Add an option value (ADMIN)", {
        parameters: [pathId("optionGroupId")],
        body: schemas.createOptionValueSchema,
        status: 201,
        response: data("OptionGroup"),
      }),
    },
    "/api/v1/catalog/option-values/{optionValueId}": {
      patch: write("updateOptionValue", "Update an option value (ADMIN)", {
        parameters: [pathId("optionValueId")],
        body: schemas.updateOptionValueSchema,
        response: data("OptionGroup"),
        description: "Changing recipeFactor writes audit CATALOG_OPTION_FACTOR_CHANGED.",
      }),
    },

    // --- Price lists (L1–L11) ---------------------------------------------------
    "/api/v1/catalog/price-lists": {
      get: catalogOperation("listPriceLists", "List price lists", {
        query: schemas.priceListListSchema,
        response: page("PriceListSummary"),
      }),
      post: write("createPriceList", "Create a draft price list (ADMIN)", {
        body: schemas.createPriceListSchema,
        status: 201,
        response: data("PriceList"),
        description:
          "copyFromCurrent pre-fills every current price; copyFromPriceListId copies another list. Sent items override or add by target. branchId/channel → 422 CA_PRICE_SCOPE_NOT_SUPPORTED.",
      }),
    },
    "/api/v1/catalog/price-lists/{priceListId}": {
      get: catalogOperation("getPriceList", "Get a price list", {
        parameters: PRICE_LIST,
        response: data("PriceList"),
      }),
      patch: write("updatePriceList", "Update a draft price list (ADMIN)", {
        parameters: PRICE_LIST,
        body: schemas.updatePriceListSchema,
        response: data("PriceList"),
        description: "Sending items replaces all lines.",
      }),
      delete: write("deletePriceList", "Delete a draft price list (ADMIN)", {
        parameters: PRICE_LIST,
        status: 204,
      }),
    },
    "/api/v1/catalog/price-lists/{priceListId}/submit": {
      post: write("submitPriceList", "Submit a price list for approval (ADMIN)", {
        parameters: PRICE_LIST,
        body: schemas.lockVersionSchema,
        response: data("PriceList"),
      }),
    },
    "/api/v1/catalog/price-lists/{priceListId}/withdraw": {
      post: write("withdrawPriceList", "Withdraw a submitted price list (ADMIN)", {
        parameters: PRICE_LIST,
        body: schemas.lockVersionSchema,
        response: data("PriceList"),
      }),
    },
    "/api/v1/catalog/price-lists/{priceListId}/approve": {
      post: write("approvePriceList", "Approve a price list (ADMIN)", {
        parameters: PRICE_LIST,
        body: schemas.approveSchema,
        response: data("PriceList"),
        description: "Returns the final effectiveFrom (BR-12).",
      }),
    },
    "/api/v1/catalog/price-lists/{priceListId}/reject": {
      post: write("rejectPriceList", "Reject a price list (ADMIN)", {
        parameters: PRICE_LIST,
        body: schemas.rejectSchema,
        response: data("PriceList"),
      }),
    },
    "/api/v1/catalog/price-lists/{priceListId}/apply": {
      post: write("applyPriceList", "Apply a draft price list in one step (ADMIN)", {
        parameters: PRICE_LIST,
        body: schemas.applySchema,
        response: data("PriceList"),
        description:
          "Single-owner flow: runs the submit and approve checks in one transaction (audit details.direct=true). Needs catalog.manage and catalog.approve.",
      }),
    },
    "/api/v1/catalog/prices": {
      get: catalogOperation("getEffectivePrices", "Get effective prices of a product", {
        query: schemas.effectivePricesSchema,
        response: data("EffectivePrices"),
        description: "at defaults to now.",
      }),
    },

    // --- Recipes (E1–E11) -------------------------------------------------------
    "/api/v1/catalog/recipes/substitutions/preview": {
      post: write("previewRecipeSubstitution", "Preview a bulk ingredient substitution (RCP-01)", {
        body: schemas.substitutionPreviewSchema,
        status: 201,
        response: dataResponse({ type: "object" }),
        description: [
          "catalog.manage. Nothing changes: for each APPROVED recipe returns the lines before/after, the next version number, the product, the cost of the changed lines from the average PASS lot cost (null when a price is missing, never 0) and problems (NOT_APPROVED, NOT_IN_RECIPE, ALREADY_USES_TARGET, UNIT_MISMATCH when the base units differ and no quantity is given, INVALID_RESULT).",
          "Returns previewId, valid for 30 minutes, and applicable = no recipe has a problem.",
        ].join("\n\n"),
      }),
    },
    "/api/v1/catalog/recipes/substitutions": {
      post: write("applyRecipeSubstitution", "Apply a previewed substitution (RCP-02)", {
        body: schemas.substitutionApplySchema,
        status: 201,
        response: dataResponse({ type: "object" }),
        description: [
          "catalog.manage. Creates the next version of every previewed recipe with the ingredient replaced and submits it for approval (PENDING_APPROVAL); the live version keeps selling until approved. disposition records how existing batches are handled (SELL_THROUGH or DISCARD_REMAKE); batch history is never rewritten.",
          "409 CA_SUBSTITUTION_STALE when a recipe changed after the preview (preview again), CA_SUBSTITUTION_EXPIRED, CA_SUBSTITUTION_APPLIED. All or nothing.",
        ].join("\n\n"),
      }),
    },
    "/api/v1/catalog/recipes/{recipeId}/substitutions": {
      get: catalogOperation(
        "listRecipeSubstitutions",
        "Substitution history of a recipe (RCP-03)",
        {
          parameters: RECIPE,
          response: dataResponse({ type: "array", items: { type: "object" } }),
          description:
            "catalog.read. Applied substitutions where this recipe was the source or the new version, newest first: who, when, from/to item, quantity, disposition, reason.",
        },
      ),
    },
    "/api/v1/catalog/recipes": {
      get: catalogOperation("listRecipes", "List recipes", {
        query: schemas.recipeListSchema,
        response: page("RecipeSummary"),
      }),
      post: write("createRecipe", "Create a draft recipe (ADMIN)", {
        body: schemas.createRecipeSchema,
        status: 201,
        response: data("Recipe"),
        description:
          "Either a new recipe (targetType + target id + items) or { fromRecipeId, changeReason } to copy a version into the next versionNo.",
      }),
    },
    "/api/v1/catalog/recipes/{recipeId}": {
      get: catalogOperation("getRecipe", "Get a recipe", {
        parameters: RECIPE,
        response: data("RecipeDetail"),
      }),
      patch: write("updateRecipe", "Update a draft recipe (ADMIN)", {
        parameters: RECIPE,
        body: schemas.updateRecipeSchema,
        response: data("Recipe"),
      }),
      delete: write("deleteRecipe", "Delete a draft or rejected recipe (ADMIN)", {
        parameters: RECIPE,
        status: 204,
      }),
    },
    "/api/v1/catalog/recipes/{recipeId}/submit": {
      post: write("submitRecipe", "Submit a recipe for approval (ADMIN)", {
        parameters: RECIPE,
        body: schemas.lockVersionSchema,
        response: data("Recipe"),
      }),
    },
    "/api/v1/catalog/recipes/{recipeId}/withdraw": {
      post: write("withdrawRecipe", "Withdraw a submitted recipe (ADMIN)", {
        parameters: RECIPE,
        body: schemas.lockVersionSchema,
        response: data("Recipe"),
      }),
    },
    "/api/v1/catalog/recipes/{recipeId}/approve": {
      post: write("approveRecipe", "Approve a recipe (ADMIN)", {
        parameters: RECIPE,
        body: schemas.approveSchema,
        response: dataResponse(schemaRef("RecipeApproval")),
      }),
    },
    "/api/v1/catalog/recipes/{recipeId}/reject": {
      post: write("rejectRecipe", "Reject a recipe (ADMIN)", {
        parameters: RECIPE,
        body: schemas.rejectSchema,
        response: data("Recipe"),
      }),
    },
    "/api/v1/catalog/recipes/{recipeId}/apply": {
      post: write("applyRecipe", "Apply a draft recipe in one step (ADMIN)", {
        parameters: RECIPE,
        body: schemas.applySchema,
        response: dataResponse(schemaRef("RecipeApproval")),
        description: "Single-owner flow; the previous APPROVED version becomes SUPERSEDED.",
      }),
    },
    "/api/v1/catalog/requirements": {
      post: catalogOperation("computeRequirements", "Compute ingredient requirements", {
        body: schemas.requirementsSchema,
        response: data("Requirements"),
        description:
          "Read-only computation: Bearer token only (orders.kitchen or inventory.read), no X-Requested-With. Line error CA_RECIPE_NOT_FOUND when a size/topping has no approved recipe.",
      }),
    },

    // --- Branch menu locks (B1–B3) ----------------------------------------------
    "/api/v1/catalog/branches/{branchId}/menu-locks": {
      get: catalogOperation("listMenuLocks", "List menu locks of a branch", {
        parameters: BRANCH,
        query: schemas.lockListSchema,
        response: list("MenuLock"),
        description: "ADMIN or BRANCH_MANAGER assigned to the branch.",
      }),
      post: write("createMenuLock", "Lock a menu item (ADMIN or assigned BRANCH_MANAGER)", {
        parameters: BRANCH,
        body: schemas.createLockSchema,
        status: 201,
        response: data("MenuLock"),
        description:
          "Exactly one of productId (optionally with variantId) or optionValueId. note is required when reason is OTHER. 409 CA_LOCK_ALREADY_ACTIVE.",
      }),
    },
    "/api/v1/catalog/menu-locks/{lockId}/release": {
      post: write("releaseMenuLock", "Release a menu lock (ADMIN or assigned BRANCH_MANAGER)", {
        parameters: [pathId("lockId")],
        body: schemas.releaseLockSchema,
        response: data("MenuLock"),
      }),
    },
  },
};
