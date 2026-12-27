import { describe, expect, it } from "vitest";
import { recipeCost } from "../../src/modules/catalog/application/recipes.service.js";
import {
  NO_LOCKS,
  fromMilli,
  toMilli,
  type ApprovedRecipe,
  type BranchLocks,
  type CatalogData,
  type OptionValue,
  type PriceEntry,
  type Product,
} from "../../src/modules/catalog/domain/catalog.js";
import {
  buildCatalogContext,
  priceLine,
  priceLines,
  resolvePriceBook,
} from "../../src/modules/catalog/domain/pricing.js";
import { menuProduct, menuProducts } from "../../src/modules/catalog/domain/menu.js";
import { checkReadiness } from "../../src/modules/catalog/domain/readiness.js";
import {
  computeRequirements,
  type RecipeBook,
} from "../../src/modules/catalog/domain/requirements.js";

// Fixture mirroring a slice of the seed (doc/modules/catalog/04 §1).
const NOW = new Date("2026-12-10T03:00:00Z");
const LONG_AGO = new Date("2026-01-01T00:00:00+07:00");

const value = (
  id: string,
  group: string,
  code: string,
  factor: string | null,
  sortOrder: number,
): OptionValue => ({
  id,
  optionGroupId: group,
  code,
  name: code,
  recipeFactorMilli: factor === null ? null : toMilli(factor),
  sortOrder,
  isActive: true,
});
const values: OptionValue[] = [
  value("s0", "g-sugar", "0", "0", 1),
  value("s50", "g-sugar", "50", "0.5", 3),
  value("s70", "g-sugar", "70", "0.7", 4),
  value("iNone", "g-ice", "NONE", "0", 1),
  value("iLess", "g-ice", "LESS", "0.5", 2),
  value("iNormal", "g-ice", "NORMAL", "1", 3),
  value("tBp", "g-top", "BLACK_PEARL", null, 1),
  value("tPud", "g-top", "EGG_PUDDING", null, 2),
];
const sugarConfig = {
  optionGroupId: "g-sugar",
  isRequired: true,
  minSelect: 1,
  maxSelect: 1,
  maxQuantityPerValue: 1,
  sortOrder: 1,
  values: [
    { optionValueId: "s0", isDefault: false, sortOrder: 1 },
    { optionValueId: "s50", isDefault: true, sortOrder: 2 },
    { optionValueId: "s70", isDefault: false, sortOrder: 3 },
  ],
};
const iceConfig = {
  optionGroupId: "g-ice",
  isRequired: true,
  minSelect: 1,
  maxSelect: 1,
  maxQuantityPerValue: 1,
  sortOrder: 2,
  values: [
    { optionValueId: "iNone", isDefault: false, sortOrder: 1 },
    { optionValueId: "iLess", isDefault: false, sortOrder: 2 },
    { optionValueId: "iNormal", isDefault: true, sortOrder: 3 },
  ],
};
const toppingConfig = {
  optionGroupId: "g-top",
  isRequired: false,
  minSelect: 0,
  maxSelect: null,
  maxQuantityPerValue: 1,
  sortOrder: 3,
  values: [
    { optionValueId: "tBp", isDefault: false, sortOrder: 1 },
    { optionValueId: "tPud", isDefault: false, sortOrder: 2 },
  ],
};
const drink = (id: string, code: string, sizes: ("M" | "L")[]): Product => ({
  id,
  code,
  name: code,
  description: "",
  type: "DRINK",
  status: "ACTIVE",
  categoryId: "cat",
  imageUrl: null,
  tags: [],
  isFeatured: false,
  featuredRank: null,
  sortOrder: 1,
  variants: sizes.map((size, index) => ({
    id: `${code}-${size}`,
    productId: id,
    sku: `${code}-${size}`,
    sizeCode: size,
    displayName: `Size ${size}`,
    isActive: true,
    sortOrder: index + 1,
  })),
  optionGroups: [sugarConfig, iceConfig, toppingConfig],
  comboItems: [],
});
const ts01 = drink("p-ts01", "TS01", ["M", "L"]);
const ts03 = drink("p-ts03", "TS03", ["M", "L"]);
const ts07 = drink("p-ts07", "TS07", ["M"]);
const cb01: Product = {
  ...drink("p-cb01", "CB01", []),
  type: "COMBO",
  variants: [
    {
      id: "CB01-ONE",
      productId: "p-cb01",
      sku: "CB01-ONE",
      sizeCode: "ONE",
      displayName: "Combo",
      isActive: true,
      sortOrder: 1,
    },
  ],
  optionGroups: [sugarConfig, iceConfig],
  comboItems: [{ variantId: "TS01-M", quantity: 2 }],
};
const price = (
  target: Partial<PriceEntry>,
  priceVnd: number,
  effectiveFrom = LONG_AGO,
): PriceEntry => ({
  priceListId: "pl",
  variantId: null,
  optionValueId: null,
  productId: null,
  priceVnd,
  effectiveFrom,
  reviewedAt: effectiveFrom,
  ...target,
});
const basePrices: PriceEntry[] = [
  price({ variantId: "TS01-M" }, 39000),
  price({ variantId: "TS01-L" }, 45000),
  price({ variantId: "TS03-M" }, 45000),
  price({ variantId: "TS03-L" }, 51000),
  price({ variantId: "TS07-M" }, 42000),
  price({ variantId: "CB01-ONE" }, 69000),
  price({ optionValueId: "tBp" }, 5000),
  price({ optionValueId: "tPud" }, 7000),
];
function context(options: { locks?: BranchLocks; prices?: PriceEntry[]; at?: Date } = {}) {
  const data: CatalogData = {
    categories: [{ id: "cat", code: "milk-tea", name: "Trà sữa", sortOrder: 1, isActive: true }],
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
        id: "g-ice",
        code: "ICE",
        name: "Đá",
        kind: "ICE_LEVEL",
        selectionMode: "SINGLE",
        sortOrder: 2,
        isActive: true,
      },
      {
        id: "g-top",
        code: "TOPPING",
        name: "Topping",
        kind: "TOPPING",
        selectionMode: "MULTIPLE",
        sortOrder: 3,
        isActive: true,
      },
    ],
    values,
    products: [ts01, ts03, ts07, cb01],
    prices: options.prices ?? basePrices,
    locks: options.locks ?? NO_LOCKS,
  };
  return buildCatalogContext(data, options.at ?? NOW);
}
const locks = (partial: Partial<Record<keyof BranchLocks, string[]>>): BranchLocks => ({
  productIds: new Set(partial.productIds ?? []),
  variantIds: new Set(partial.variantIds ?? []),
  optionValueIds: new Set(partial.optionValueIds ?? []),
});
const codes = (line: ReturnType<typeof priceLine>) => line.errors.map((error) => error.code);

describe("catalog pricing", () => {
  it("AT-01 prices a size L drink with toppings and applies sugar/ice defaults", () => {
    const line = priceLine(
      context(),
      {
        variantId: "TS01-L",
        quantity: 2,
        options: [{ optionValueId: "tBp" }, { optionValueId: "tPud" }],
      },
      0,
    );
    expect(line.status).toBe("OK");
    expect(line.snapshot?.unitPriceVnd).toBe(57000);
    expect(line.lineTotalVnd).toBe(114000);
    const defaults = line.snapshot?.options
      .filter((option) => option.isDefaultApplied)
      .map((option) => option.code);
    expect(defaults).toEqual(["50", "NORMAL"]);
    expect(line.snapshot?.options.map((option) => option.optionGroupCode)).toEqual([
      "SUGAR",
      "ICE",
      "TOPPING",
      "TOPPING",
    ]);
  });

  it("AT-02 prices a combo with sugar/ice only", () => {
    const line = priceLine(
      context(),
      {
        variantId: "CB01-ONE",
        quantity: 1,
        options: [{ optionValueId: "s70" }, { optionValueId: "iLess" }],
      },
      0,
    );
    expect(line.status).toBe("OK");
    expect(line.lineTotalVnd).toBe(69000);
    expect(line.snapshot?.comboItems).toEqual([
      { variantId: "TS01-M", sku: "TS01-M", productName: "TS01", quantity: 2 },
    ]);
  });

  it("AT-03 rejects toppings on a combo", () => {
    const line = priceLine(
      context(),
      { variantId: "CB01-ONE", quantity: 1, options: [{ optionValueId: "tBp" }] },
      0,
    );
    expect(line.status).toBe("INVALID");
    expect(codes(line)).toContain("CA_OPTION_NOT_ALLOWED");
  });

  it("AT-04 a locked product and the combos containing it are unavailable", () => {
    const ctx = context({ locks: locks({ productIds: ["p-ts01"] }) });
    expect(codes(priceLine(ctx, { variantId: "TS01-M", quantity: 1, options: [] }, 0))).toContain(
      "CA_PRODUCT_UNAVAILABLE",
    );
    expect(menuProduct(ctx, ts01).unavailableReason).toBe("LOCKED");
    expect(menuProduct(ctx, cb01).unavailableReason).toBe("COMPONENT_UNAVAILABLE");
    expect(codes(priceLine(ctx, { variantId: "CB01-ONE", quantity: 1, options: [] }, 0))).toContain(
      "CA_PRODUCT_UNAVAILABLE",
    );
  });

  it("AT-05/06 enforces per-value and per-group limits", () => {
    expect(
      codes(
        priceLine(
          context(),
          { variantId: "TS01-M", quantity: 1, options: [{ optionValueId: "tBp", quantity: 2 }] },
          0,
        ),
      ),
    ).toContain("CA_OPTION_LIMIT_EXCEEDED");
    expect(
      codes(
        priceLine(
          context(),
          {
            variantId: "TS01-M",
            quantity: 1,
            options: [{ optionValueId: "tBp" }, { optionValueId: "tBp" }],
          },
          0,
        ),
      ),
    ).toContain("CA_OPTION_LIMIT_EXCEEDED");
    expect(
      codes(
        priceLine(
          context(),
          {
            variantId: "TS01-M",
            quantity: 1,
            options: [{ optionValueId: "s0" }, { optionValueId: "s70" }],
          },
          0,
        ),
      ),
    ).toContain("CA_OPTION_LIMIT_EXCEEDED");
  });

  it("AT-07 a product may have only size M", () => {
    expect(menuProduct(context(), ts07).variants.map((variant) => variant.sku)).toEqual(["TS07-M"]);
    expect(
      codes(priceLine(context(), { variantId: "TS07-L", quantity: 1, options: [] }, 0)),
    ).toEqual(["CA_VARIANT_NOT_FOUND"]);
  });

  it("AT-08 future prices apply from effectiveFrom and report price changes", () => {
    const tomorrow = new Date("2026-12-11T00:00:00+07:00");
    const prices = [...basePrices, price({ variantId: "TS01-M" }, 41000, tomorrow)];
    const today = priceLine(
      context({ prices }),
      { variantId: "TS01-M", quantity: 1, options: [] },
      0,
    );
    expect(today.snapshot?.unitPriceVnd).toBe(39000);
    const later = priceLine(
      context({ prices, at: new Date("2026-12-11T02:00:00Z") }),
      { variantId: "TS01-M", quantity: 1, options: [], clientUnitPriceVnd: 39000 },
      0,
    );
    expect(later.snapshot?.unitPriceVnd).toBe(41000);
    expect(later.status).toBe("OK");
    expect(later.priceChanged).toBe(true);
    expect(codes(later)).toEqual(["CA_PRICE_CHANGED"]);
  });

  it("AT-09 per-product topping overrides win over the chain default", () => {
    const prices = [...basePrices, price({ optionValueId: "tBp", productId: "p-ts03" }, 7000)];
    const ctx = context({ prices });
    expect(
      priceLine(ctx, { variantId: "TS03-M", quantity: 1, options: [{ optionValueId: "tBp" }] }, 0)
        .snapshot?.unitPriceVnd,
    ).toBe(52000);
    expect(
      priceLine(ctx, { variantId: "TS01-M", quantity: 1, options: [{ optionValueId: "tBp" }] }, 0)
        .snapshot?.unitPriceVnd,
    ).toBe(44000);
  });

  it("AT-14 a locked topping is unavailable while others still work", () => {
    const ctx = context({ locks: locks({ optionValueIds: ["tBp"] }) });
    expect(
      codes(
        priceLine(
          ctx,
          { variantId: "TS01-M", quantity: 1, options: [{ optionValueId: "tBp" }] },
          0,
        ),
      ),
    ).toContain("CA_OPTION_UNAVAILABLE");
    expect(
      priceLine(ctx, { variantId: "TS01-M", quantity: 1, options: [{ optionValueId: "tPud" }] }, 0)
        .status,
    ).toBe("OK");
    const toppingGroup = menuProduct(ctx, ts01).optionGroups.find(
      (group) => group.code === "TOPPING",
    );
    expect(toppingGroup?.values.find((v) => v.code === "BLACK_PEARL")?.isAvailable).toBe(false);
  });

  it("locks a single size without hiding the product", () => {
    const ctx = context({ locks: locks({ variantIds: ["TS01-L"] }) });
    const view = menuProduct(ctx, ts01);
    expect(view.isAvailable).toBe(true);
    expect(view.variants.map((variant) => variant.isAvailable)).toEqual([true, false]);
    expect(codes(priceLine(ctx, { variantId: "TS01-L", quantity: 1, options: [] }, 0))).toContain(
      "CA_VARIANT_UNAVAILABLE",
    );
  });

  it("validates quantity, unknown options and missing prices", () => {
    expect(
      codes(priceLine(context(), { variantId: "TS01-M", quantity: 0, options: [] }, 0)),
    ).toContain("CA_QUANTITY_INVALID");
    expect(
      codes(
        priceLine(
          context(),
          { variantId: "TS01-M", quantity: 1, options: [{ optionValueId: "nope" }] },
          0,
        ),
      ),
    ).toContain("CA_OPTION_NOT_ALLOWED");
    const noTopPrice = context({
      prices: basePrices.filter((entry) => entry.optionValueId !== "tPud"),
    });
    expect(
      codes(
        priceLine(
          noTopPrice,
          { variantId: "TS01-M", quantity: 1, options: [{ optionValueId: "tPud" }] },
          0,
        ),
      ),
    ).toContain("CA_PRICE_NOT_FOUND");
  });

  it("sums only valid lines in a quote", () => {
    const quote = priceLines(context({ locks: locks({ productIds: ["p-ts03"] }) }), [
      { variantId: "TS01-M", quantity: 2, options: [] },
      { variantId: "TS03-M", quantity: 1, options: [] },
    ]);
    expect(quote.isValid).toBe(false);
    expect(quote.subtotalVnd).toBe(78000);
  });

  it("resolves price ties by latest review", () => {
    const book = resolvePriceBook(
      [
        { ...price({ variantId: "v" }, 1000), reviewedAt: new Date("2026-01-02") },
        { ...price({ variantId: "v" }, 2000), reviewedAt: new Date("2026-01-03") },
      ],
      NOW,
    );
    expect(book.variantPrice("v")).toBe(2000);
  });

  it("orders menu products and computes priceFromVnd", () => {
    const menu = menuProducts(context());
    expect(menu.find((product) => product.code === "TS01")?.priceFromVnd).toBe(39000);
    expect(menu.every((product) => product.isAvailable)).toBe(true);
  });
});

describe("catalog readiness", () => {
  it("AT-12 reports a missing size price and recipe", () => {
    const ts08 = drink("p-ts08", "TS08", ["M", "L"]);
    const ctx = buildCatalogContext(
      {
        categories: [
          { id: "cat", code: "milk-tea", name: "Trà sữa", sortOrder: 1, isActive: true },
        ],
        groups: [
          {
            id: "g-top",
            code: "TOPPING",
            name: "Topping",
            kind: "TOPPING",
            selectionMode: "MULTIPLE",
            sortOrder: 1,
            isActive: true,
          },
        ],
        values,
        products: [{ ...ts08, optionGroups: [toppingConfig] }],
        prices: [
          price({ variantId: "TS08-M" }, 42000),
          price({ optionValueId: "tBp" }, 5000),
          price({ optionValueId: "tPud" }, 7000),
        ],
        locks: NO_LOCKS,
      },
      NOW,
    );
    const result = checkReadiness(
      ctx,
      ctx.products.get("p-ts08") as Product,
      new Set(["TS08-M", "tBp", "tPud"]),
    );
    expect(result.isReady).toBe(false);
    expect(result.problems).toEqual([
      { code: "VARIANT_PRICE_MISSING", variantId: "TS08-L", sku: "TS08-L" },
      { code: "VARIANT_RECIPE_MISSING", variantId: "TS08-L", sku: "TS08-L" },
    ]);
  });

  it("passes for a complete product and checks combo components", () => {
    const ctx = context();
    expect(checkReadiness(ctx, ts01, new Set(["TS01-M", "TS01-L", "tBp", "tPud"])).isReady).toBe(
      true,
    );
    expect(checkReadiness(ctx, cb01, new Set()).isReady).toBe(true);
    expect(checkReadiness(ctx, { ...cb01, comboItems: [] }, new Set()).problems).toEqual([
      { code: "COMBO_EMPTY" },
    ]);
  });

  it("requires the default of a required single-choice group to be in use", () => {
    const ctx = context();
    ctx.values.set("s50", { ...(ctx.values.get("s50") as OptionValue), isActive: false });
    expect(
      checkReadiness(ctx, ts01, new Set(["TS01-M", "TS01-L", "tBp", "tPud"])).problems,
    ).toEqual([{ code: "OPTION_DEFAULT_MISSING", optionGroupId: "g-sugar" }]);
  });
});

describe("catalog requirements", () => {
  const line = (
    itemCode: string,
    quantity: string,
    scaleBy: "NONE" | "SUGAR_LEVEL" | "ICE_LEVEL" = "NONE",
  ) => ({
    inventoryItemId: itemCode,
    itemCode,
    itemName: itemCode,
    itemKind: "RAW" as const,
    unitCode: "u",
    quantityMilli: toMilli(quantity),
    scaleBy,
  });
  const ts01M: ApprovedRecipe = {
    id: "r-ts01m",
    yieldMilli: 1000,
    steps: ["Đong cốt trà theo định mức."],
    items: [
      line("BTP-001", "150"),
      line("NL-002", "35"),
      line("BTP-005", "25", "SUGAR_LEVEL"),
      line("NL-013", "180", "ICE_LEVEL"),
      line("BB-001", "1"),
      line("BB-002", "1"),
    ],
  };
  const pearl: ApprovedRecipe = {
    id: "r-bp",
    yieldMilli: 1000,
    steps: [],
    items: [line("BTP-006", "30")],
  };
  const book: RecipeBook = {
    forVariant: (id) => (id === "TS01-M" ? ts01M : undefined),
    forOptionValue: (id) => (id === "tBp" ? pearl : undefined),
  };
  const quantities = (items: { code: string; quantity: string }[]) =>
    Object.fromEntries(items.map((item) => [item.code, item.quantity]));

  it("AT-15 scales sugar/ice and adds toppings", () => {
    const result = computeRequirements(context(), book, [
      {
        variantId: "TS01-M",
        quantity: 2,
        options: [{ optionValueId: "s50" }, { optionValueId: "iLess" }, { optionValueId: "tBp" }],
      },
    ]);
    expect(result.lines[0]?.errors).toEqual([]);
    expect(quantities(result.totals)).toEqual({
      "BB-001": "2.000",
      "BB-002": "2.000",
      "BTP-001": "300.000",
      "BTP-005": "25.000",
      "BTP-006": "60.000",
      "NL-002": "70.000",
      "NL-013": "180.000",
    });
  });

  it("AT-16 expands combos and omits zero quantities", () => {
    const result = computeRequirements(context(), book, [
      {
        variantId: "CB01-ONE",
        quantity: 1,
        options: [{ optionValueId: "s0" }, { optionValueId: "iNone" }],
      },
    ]);
    expect(quantities(result.totals)).toEqual({
      "BB-001": "2.000",
      "BB-002": "2.000",
      "BTP-001": "300.000",
      "NL-002": "70.000",
    });
  });

  it("reports missing recipes", () => {
    const result = computeRequirements(context(), book, [
      { variantId: "TS01-L", quantity: 1, options: [] },
    ]);
    expect(result.lines[0]?.errors.map((error) => error.code)).toContain("CA_RECIPE_NOT_FOUND");
  });

  it("converts decimals without float drift", () => {
    expect(toMilli("187.5")).toBe(187500);
    expect(fromMilli(toMilli("43.75"))).toBe("43.750");
    expect(() => toMilli("1.2345")).toThrow();
  });
});

describe("M05 recipeCost", () => {
  const items = [
    { inventoryItemId: "a", itemCode: "TRA", quantity: "0.150" },
    { inventoryItemId: "b", itemCode: "SUA", quantity: "0.040" },
  ] as unknown as Parameters<typeof recipeCost>[0]["items"];
  const at = new Date("2026-12-27T00:00:00Z");

  it("sums exact line costs per yield unit", () => {
    const cost = recipeCost(
      { yieldQuantity: "2", items },
      new Map([
        ["a", 1000.5],
        ["b", 333.33],
      ]),
      at,
    );
    expect(cost).toMatchObject({
      totalVnd: 163,
      perYieldUnitVnd: 82,
      missingItems: [],
      pricedAt: at,
    });
    expect(cost.lines.map((line) => line.costVnd)).toEqual([150, 13]);
  });

  it("never gives a partial total", () => {
    const cost = recipeCost({ yieldQuantity: "1", items }, new Map([["a", 1000]]), at);
    expect(cost).toMatchObject({
      totalVnd: null,
      perYieldUnitVnd: null,
      missingItems: [{ inventoryItemId: "b", itemCode: "SUA" }],
    });
    expect(cost.lines[1]).toMatchObject({ unitCostVnd: null, costVnd: null });
  });
});
