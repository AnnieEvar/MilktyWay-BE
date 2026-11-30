import { describe, expect, it } from "vitest";
import {
  NO_LOCKS,
  type CatalogData,
  type Product,
} from "../../src/modules/catalog/domain/catalog.js";
import { buildCatalogContext } from "../../src/modules/catalog/domain/pricing.js";
import {
  activeProductsDependingOn,
  allowedFrom,
  approvedEffectiveFrom,
  assertReviewer,
  mergePriceItems,
  normalizeVariants,
  validateComboItems,
  validateLockTarget,
  validateOptionConfig,
  validatePriceItems,
  validateRecipeContent,
  validateRecipeTarget,
} from "../../src/modules/catalog/domain/rules.js";

// Write-side rules (BR-02..05, 12, 13, 15, 16) on a minimal catalog.
const NOW = new Date("2026-12-10T03:00:00Z");
const product = (
  id: string,
  type: Product["type"],
  sizes: Product["variants"][number]["sizeCode"][],
): Product => ({
  id,
  code: id.toUpperCase(),
  name: id,
  description: "",
  type,
  status: "ACTIVE",
  categoryId: "c1",
  imageUrl: null,
  tags: [],
  isFeatured: false,
  featuredRank: null,
  sortOrder: 1,
  variants: sizes.map((sizeCode, index) => ({
    id: `${id}-${sizeCode}`,
    productId: id,
    sku: `${id.toUpperCase()}-${sizeCode}`,
    sizeCode,
    displayName: sizeCode,
    isActive: true,
    sortOrder: index,
  })),
  optionGroups: [
    {
      optionGroupId: "g-sugar",
      isRequired: true,
      minSelect: 1,
      maxSelect: 1,
      maxQuantityPerValue: 1,
      sortOrder: 1,
      values: [{ optionValueId: "s50", isDefault: true, sortOrder: 1 }],
    },
  ],
  comboItems: [],
});
const data: CatalogData = {
  categories: [{ id: "c1", code: "milk-tea", name: "Trà sữa", sortOrder: 1, isActive: true }],
  groups: [
    {
      id: "g-sugar",
      code: "SUGAR",
      name: "Đường",
      kind: "SUGAR_LEVEL",
      selectionMode: "SINGLE",
      sortOrder: 1,
      isActive: true,
    },
    {
      id: "g-top",
      code: "TOPPING",
      name: "Topping",
      kind: "TOPPING",
      selectionMode: "MULTIPLE",
      sortOrder: 2,
      isActive: true,
    },
  ],
  values: [
    {
      id: "s50",
      optionGroupId: "g-sugar",
      code: "50",
      name: "50%",
      recipeFactorMilli: 500,
      sortOrder: 1,
      isActive: true,
    },
    {
      id: "s70",
      optionGroupId: "g-sugar",
      code: "70",
      name: "70%",
      recipeFactorMilli: 700,
      sortOrder: 2,
      isActive: true,
    },
    {
      id: "tBp",
      optionGroupId: "g-top",
      code: "BLACK_PEARL",
      name: "Trân châu",
      recipeFactorMilli: null,
      sortOrder: 1,
      isActive: true,
    },
  ],
  products: [product("ts01", "DRINK", ["M", "L"]), product("cb01", "COMBO", ["ONE"])],
  prices: [],
  locks: NO_LOCKS,
};
const ctx = buildCatalogContext(data, NOW);
const code = (fn: () => unknown) => {
  try {
    fn();
  } catch (error) {
    return (error as { code: string }).code;
  }
  return null;
};
const sugar = (overrides: Record<string, unknown> = {}) => ({
  optionGroupId: "g-sugar",
  isRequired: true,
  minSelect: 1,
  maxSelect: 1 as number | null,
  maxQuantityPerValue: 1,
  sortOrder: 1,
  values: [
    { optionValueId: "s50", isDefault: true, sortOrder: 1 },
    { optionValueId: "s70", isDefault: false, sortOrder: 2 },
  ],
  ...overrides,
});

describe("sizes (BR-02)", () => {
  it("accepts M, L or both for drinks and exactly ONE otherwise", () => {
    expect(
      normalizeVariants("DRINK", "Trà", [{ sizeCode: "L" }]).map((v) => v.displayName),
    ).toEqual(["Size L"]);
    expect(normalizeVariants("FOOD", "Bánh", []).map((v) => [v.sizeCode, v.displayName])).toEqual([
      ["ONE", "Bánh"],
    ]);
    expect(code(() => normalizeVariants("DRINK", "x", []))).toBe("CA_INVALID_SIZE_SET");
    expect(
      code(() => normalizeVariants("DRINK", "x", [{ sizeCode: "M" }, { sizeCode: "M" }])),
    ).toBe("CA_INVALID_SIZE_SET");
    expect(code(() => normalizeVariants("COMBO", "x", [{ sizeCode: "M" }]))).toBe(
      "CA_INVALID_SIZE_SET",
    );
  });
});

describe("option configuration (BR-04/05)", () => {
  it("accepts a valid single-choice group with one default", () => {
    expect(code(() => validateOptionConfig(ctx, "DRINK", [sugar()]))).toBeNull();
  });
  it("rejects missing or multiple defaults, bad limits and wrong kinds", () => {
    const noDefault = sugar({ values: [{ optionValueId: "s50", isDefault: false, sortOrder: 1 }] });
    expect(code(() => validateOptionConfig(ctx, "DRINK", [noDefault]))).toBe(
      "CA_OPTION_CONFIG_INVALID",
    );
    expect(code(() => validateOptionConfig(ctx, "DRINK", [sugar({ maxSelect: 2 })]))).toBe(
      "CA_OPTION_CONFIG_INVALID",
    );
    expect(code(() => validateOptionConfig(ctx, "FOOD", [sugar()]))).toBe(
      "CA_OPTION_CONFIG_INVALID",
    );
    const topping = {
      ...sugar(),
      optionGroupId: "g-top",
      isRequired: false,
      minSelect: 0,
      maxSelect: null,
      values: [{ optionValueId: "tBp", isDefault: false, sortOrder: 1 }],
    };
    expect(code(() => validateOptionConfig(ctx, "COMBO", [topping]))).toBe(
      "CA_OPTION_CONFIG_INVALID",
    );
    const foreign = sugar({ values: [{ optionValueId: "tBp", isDefault: true, sortOrder: 1 }] });
    expect(code(() => validateOptionConfig(ctx, "DRINK", [foreign]))).toBe(
      "CA_OPTION_CONFIG_INVALID",
    );
    expect(code(() => validateOptionConfig(ctx, "DRINK", [sugar(), sugar()]))).toBe(
      "CA_OPTION_CONFIG_INVALID",
    );
  });
});

describe("option deactivation guard", () => {
  it("finds ACTIVE products whose required group or default value depends on the option", () => {
    // ts01 and cb01 both require SUGAR with default s50.
    expect(activeProductsDependingOn(ctx, { optionGroupId: "g-sugar" })).toEqual(["CB01", "TS01"]);
    expect(activeProductsDependingOn(ctx, { optionValueId: "s50" })).toEqual(["CB01", "TS01"]);
    expect(activeProductsDependingOn(ctx, { optionValueId: "s70" })).toEqual([]);
    expect(activeProductsDependingOn(ctx, { optionGroupId: "g-top" })).toEqual([]);
    const drafts = buildCatalogContext(
      { ...data, products: data.products.map((p) => ({ ...p, status: "DRAFT" as const })) },
      NOW,
    );
    expect(activeProductsDependingOn(drafts, { optionValueId: "s50" })).toEqual([]);
  });
});

describe("combos", () => {
  it("only allows sizes of drinks/food, without duplicates or nesting", () => {
    expect(
      code(() => validateComboItems(ctx, "COMBO", [{ variantId: "ts01-M", quantity: 2 }])),
    ).toBeNull();
    expect(
      code(() => validateComboItems(ctx, "COMBO", [{ variantId: "cb01-ONE", quantity: 1 }])),
    ).toBe("CA_COMBO_INVALID");
    expect(
      code(() =>
        validateComboItems(ctx, "COMBO", [
          { variantId: "ts01-M", quantity: 1 },
          { variantId: "ts01-M", quantity: 1 },
        ]),
      ),
    ).toBe("CA_COMBO_INVALID");
    expect(
      code(() => validateComboItems(ctx, "DRINK", [{ variantId: "ts01-M", quantity: 1 }])),
    ).toBe("CA_COMBO_INVALID");
  });
});

describe("price lists (BR-07, BR-12, BR-15)", () => {
  it("validates price line targets", () => {
    const line = (item: Record<string, unknown>) => ({
      variantId: null,
      optionValueId: null,
      productId: null,
      priceVnd: 1000,
      ...item,
    });
    expect(
      code(() =>
        validatePriceItems(ctx, [
          line({ variantId: "ts01-M" }),
          line({ optionValueId: "tBp", productId: "ts01" }),
        ]),
      ),
    ).toBeNull();
    expect(code(() => validatePriceItems(ctx, [line({ optionValueId: "s50" })]))).toBe(
      "CA_PRICE_TARGET_INVALID",
    );
    expect(
      code(() => validatePriceItems(ctx, [line({ variantId: "ts01-M", optionValueId: "tBp" })])),
    ).toBe("CA_PRICE_TARGET_INVALID");
    expect(
      code(() =>
        validatePriceItems(ctx, [line({ variantId: "ts01-M" }), line({ variantId: "ts01-M" })]),
      ),
    ).toBe("CA_PRICE_TARGET_INVALID");
    expect(
      code(() => validatePriceItems(ctx, [line({ variantId: "ts01-M", priceVnd: 10_000_001 })])),
    ).toBe("CA_PRICE_TARGET_INVALID");
  });
  it("merges copied lines by target and never back-dates approval", () => {
    const base = [{ variantId: "ts01-M", optionValueId: null, productId: null, priceVnd: 39000 }];
    const merged = mergePriceItems(base, [
      { variantId: "ts01-M", optionValueId: null, productId: null, priceVnd: 41000 },
    ]);
    expect(merged.map((item) => item.priceVnd)).toEqual([41000]);
    expect(approvedEffectiveFrom(new Date("2026-01-01"), NOW)).toEqual(NOW);
    const future = new Date("2027-01-01");
    expect(approvedEffectiveFrom(future, NOW)).toEqual(future);
  });
  it("applies (submit + approve) only from DRAFT", () => {
    expect(allowedFrom("apply")).toEqual(["DRAFT"]);
    expect(allowedFrom("approve")).toEqual(["PENDING_APPROVAL"]);
  });

  it("blocks self-approval only when separation is required", () => {
    expect(code(() => assertReviewer("u1", "u1", true))).toBe("CA_SELF_APPROVAL_FORBIDDEN");
    expect(code(() => assertReviewer("u1", "u1", false))).toBeNull();
    expect(code(() => assertReviewer("u1", "u2", true))).toBeNull();
  });
});

describe("recipes (BR-13)", () => {
  const inventory = new Map([
    [
      "i1",
      {
        id: "i1",
        code: "NL-001",
        name: "Trà",
        kind: "RAW" as const,
        isActive: true,
        unitCode: "g",
      },
    ],
    [
      "i2",
      {
        id: "i2",
        code: "BTP-001",
        name: "Cốt",
        kind: "PREPARED" as const,
        isActive: true,
        unitCode: "ml",
      },
    ],
    [
      "i3",
      {
        id: "i3",
        code: "NL-099",
        name: "Cũ",
        kind: "RAW" as const,
        isActive: false,
        unitCode: "g",
      },
    ],
  ]);
  const variantTarget = {
    targetType: "VARIANT" as const,
    variantId: "ts01-M",
    optionValueId: null,
    outputItemId: null,
  };
  const item = (overrides: Record<string, unknown> = {}) => ({
    inventoryItemId: "i1",
    quantity: "150",
    scaleBy: "NONE" as const,
    note: "",
    ...overrides,
  });

  it("allows sugar scaling only for groups the product has", () => {
    const kinds = validateRecipeTarget(ctx, variantTarget, null);
    expect([...kinds]).toEqual(["SUGAR_LEVEL"]);
    expect(
      code(() =>
        validateRecipeContent(
          variantTarget,
          "1",
          [item({ scaleBy: "SUGAR_LEVEL" })],
          inventory,
          kinds,
        ),
      ),
    ).toBeNull();
    expect(
      code(() =>
        validateRecipeContent(
          variantTarget,
          "1",
          [item({ scaleBy: "ICE_LEVEL" })],
          inventory,
          kinds,
        ),
      ),
    ).toBe("CA_RECIPE_INVALID");
  });
  it("rejects bad yields, quantities, duplicates and inactive items", () => {
    const kinds = new Set<string>();
    expect(code(() => validateRecipeContent(variantTarget, "2", [item()], inventory, kinds))).toBe(
      "CA_RECIPE_INVALID",
    );
    expect(
      code(() =>
        validateRecipeContent(variantTarget, "1", [item({ quantity: "0" })], inventory, kinds),
      ),
    ).toBe("CA_RECIPE_INVALID");
    expect(
      code(() => validateRecipeContent(variantTarget, "1", [item(), item()], inventory, kinds)),
    ).toBe("CA_RECIPE_INVALID");
    expect(
      code(() =>
        validateRecipeContent(
          variantTarget,
          "1",
          [item({ inventoryItemId: "i3" })],
          inventory,
          kinds,
        ),
      ),
    ).toBe("CA_RECIPE_INVALID");
    expect(code(() => validateRecipeContent(variantTarget, "1", [], inventory, kinds))).toBe(
      "CA_RECIPE_INVALID",
    );
  });
  it("checks recipe targets", () => {
    const combo = { ...variantTarget, variantId: "cb01-ONE" };
    expect(code(() => validateRecipeTarget(ctx, combo, null))).toBe("CA_RECIPE_TARGET_INVALID");
    const sugarValue = {
      targetType: "OPTION_VALUE" as const,
      variantId: null,
      optionValueId: "s50",
      outputItemId: null,
    };
    expect(code(() => validateRecipeTarget(ctx, sugarValue, null))).toBe(
      "CA_RECIPE_TARGET_INVALID",
    );
    const raw = {
      targetType: "INVENTORY_ITEM" as const,
      variantId: null,
      optionValueId: null,
      outputItemId: "i1",
    };
    expect(code(() => validateRecipeTarget(ctx, raw, inventory.get("i1") ?? null))).toBe(
      "CA_RECIPE_TARGET_INVALID",
    );
  });
});

describe("menu locks (BR-16)", () => {
  it("targets exactly one product (optionally a size) or one priced option", () => {
    const target = (t: Record<string, unknown>) => ({
      productId: null,
      variantId: null,
      optionValueId: null,
      ...t,
    });
    expect(
      code(() => validateLockTarget(ctx, target({ productId: "ts01", variantId: "ts01-L" }))),
    ).toBeNull();
    expect(code(() => validateLockTarget(ctx, target({ optionValueId: "tBp" })))).toBeNull();
    expect(
      code(() => validateLockTarget(ctx, target({ productId: "ts01", variantId: "cb01-ONE" }))),
    ).toBe("CA_LOCK_TARGET_INVALID");
    expect(
      code(() => validateLockTarget(ctx, target({ productId: "ts01", optionValueId: "tBp" }))),
    ).toBe("CA_LOCK_TARGET_INVALID");
    expect(code(() => validateLockTarget(ctx, target({ optionValueId: "s50" })))).toBe(
      "CA_LOCK_TARGET_INVALID",
    );
    expect(code(() => validateLockTarget(ctx, target({})))).toBe("CA_LOCK_TARGET_INVALID");
  });
});
