/**
 * Demo/test seed for the catalog module (doc/modules/catalog/04-seed-and-acceptance.md §1).
 * Idempotent: rows are upserted by business code; approved price lists, recipes and locks
 * are only created when absent. Never run against production.
 */
import type { PrismaClient } from "../../src/generated/prisma/client.js";
import { inventoryNameKey } from "../../src/modules/inventory/index.js";

/** Synthetic actor ids used when no real staff account exists (columns have no FK). */
export const SEED_CREATOR_ID = "00000000-0000-4000-8000-000000000001";
export const SEED_REVIEWER_ID = "00000000-0000-4000-8000-000000000002";

const BRANCHES = [
  ["CN01", "Bến Nghé"],
  ["CN02", "Bàn Cờ"],
  ["CN03", "Chợ Lớn"],
  ["CN04", "Tân Hưng"],
  ["CN05", "Hàng Xanh"],
  ["CN06", "Làng Đại Học"],
  ["CN07", "Bảy Hiền"],
  ["CN08", "Cityland"],
  ["CN09", "Phan Xích Long"],
  ["CN10", "Bắc Hải"],
  ["CN11", "Lãnh Binh Thăng"],
  ["CN12", "Kênh Nước Đen"],
] as const;

const CATEGORIES = [
  ["milk-tea", "Trà sữa"],
  ["fruit-tea", "Trà trái cây"],
  ["seasonal", "Theo mùa"],
  ["combo", "Combo"],
] as const;

const UNITS = [
  ["g", "Gram", "MASS"],
  ["ml", "Mililit", "VOLUME"],
  ["piece", "Cái", "COUNT"],
] as const;

type ItemKind = "RAW" | "PREPARED" | "PACKAGING";
const INVENTORY_ITEMS: [string, string, ItemKind, string][] = [
  ["NL-001", "Trà đen Assam", "RAW", "g"],
  ["NL-002", "Bột sữa", "RAW", "g"],
  ["NL-003", "Bột matcha", "RAW", "g"],
  ["NL-004", "Bột khoai môn", "RAW", "g"],
  ["NL-005", "Bột chocolate", "RAW", "g"],
  ["NL-006", "Sốt đường đen", "RAW", "ml"],
  ["NL-007", "Syrup đào", "RAW", "ml"],
  ["NL-008", "Syrup vải", "RAW", "ml"],
  ["NL-009", "Syrup chanh dây", "RAW", "ml"],
  ["NL-010", "Syrup xoài", "RAW", "ml"],
  ["NL-011", "Syrup dâu", "RAW", "ml"],
  ["NL-012", "Nhãn ngâm", "RAW", "ml"],
  ["NL-013", "Đá viên", "RAW", "g"],
  ["NL-014", "Trân châu đen khô", "RAW", "g"],
  ["NL-015", "Thạch nha đam", "RAW", "g"],
  ["BTP-001", "Cốt hồng trà", "PREPARED", "ml"],
  ["BTP-002", "Cốt trà ô long", "PREPARED", "ml"],
  ["BTP-003", "Cốt hibiscus", "PREPARED", "ml"],
  ["BTP-004", "Cốt trà sen", "PREPARED", "ml"],
  ["BTP-005", "Nước đường", "PREPARED", "ml"],
  ["BTP-006", "Trân châu đen đã nấu", "PREPARED", "g"],
  ["BTP-007", "Trân châu hoàng kim", "PREPARED", "g"],
  ["BTP-008", "Pudding trứng", "PREPARED", "g"],
  ["BTP-009", "Kem phô mai", "PREPARED", "g"],
  ["BB-001", "Ly nhựa 500 ml", "PACKAGING", "piece"],
  ["BB-002", "Màng ép miệng ly", "PACKAGING", "piece"],
];

const SUGAR_VALUES = [
  ["0", "0%", "0"],
  ["30", "30%", "0.3"],
  ["50", "50%", "0.5"],
  ["70", "70%", "0.7"],
  ["100", "100%", "1"],
] as const;
const ICE_VALUES = [
  ["NONE", "Không đá", "0"],
  ["LESS", "Ít đá", "0.5"],
  ["NORMAL", "Vừa đá", "1"],
] as const;
/** code, name, chain price, recipe item, quantity per serving */
const TOPPINGS = [
  ["BLACK_PEARL", "Trân châu đen", 5000, "BTP-006", "30"],
  ["GOLDEN_PEARL", "Trân châu hoàng kim", 5000, "BTP-007", "30"],
  ["EGG_PUDDING", "Pudding trứng", 7000, "BTP-008", "40"],
  ["CHEESE_FOAM", "Kem phô mai", 10000, "BTP-009", "30"],
  ["ALOE", "Thạch nha đam", 5000, "NL-015", "30"],
] as const;

type Tag = "BEST_SELLER" | "FAVORITE" | "NEW" | "SEASONAL" | "REFRESHING" | "SAVING";
interface DrinkSeed {
  code: string;
  name: string;
  category: "milk-tea" | "fruit-tea" | "seasonal";
  priceM: number;
  tags: Tag[];
  featuredRank: number | null;
  description: string;
  image: string;
  teaBase: string;
  flavour: string | null;
}
const img = (id: string) =>
  `https://images.unsplash.com/photo-${id}?auto=format&fit=crop&w=720&q=85`;
const DRINKS: DrinkSeed[] = [
  {
    code: "TS01",
    name: "Trà sữa trân châu",
    category: "milk-tea",
    priceM: 39000,
    tags: ["BEST_SELLER"],
    featuredRank: 1,
    description: "Trà đậm vị kết hợp sữa tươi béo nhẹ và trân châu dai mềm.",
    image: img("1558857563-b371033873b8"),
    teaBase: "BTP-001",
    flavour: null,
  },
  {
    code: "TS02",
    name: "Trà sữa ô long",
    category: "milk-tea",
    priceM: 39000,
    tags: [],
    featuredRank: 2,
    description: "Hương ô long rang thơm dịu, hậu vị thanh.",
    image: img("1544145945-f90425340c7e"),
    teaBase: "BTP-002",
    flavour: null,
  },
  {
    code: "TS03",
    name: "Trà sữa matcha",
    category: "milk-tea",
    priceM: 45000,
    tags: ["FAVORITE"],
    featuredRank: null,
    description: "Matcha thơm dịu, cân bằng cùng sữa.",
    image: img("1515823064-d6e0c04616a7"),
    teaBase: "BTP-001",
    flavour: "NL-003",
  },
  {
    code: "TS04",
    name: "Trà sữa khoai môn",
    category: "milk-tea",
    priceM: 42000,
    tags: [],
    featuredRank: null,
    description: "Vị khoai môn bùi béo, ngọt dịu.",
    image: img("1572490122747-3968b75cc699"),
    teaBase: "BTP-001",
    flavour: "NL-004",
  },
  {
    code: "TS05",
    name: "Trà sữa chocolate",
    category: "milk-tea",
    priceM: 42000,
    tags: [],
    featuredRank: null,
    description: "Chocolate thơm đậm, dành cho tín đồ vị cacao.",
    image: img("1577805947697-89e18249d767"),
    teaBase: "BTP-001",
    flavour: "NL-005",
  },
  {
    code: "TS06",
    name: "Trà sữa đường đen",
    category: "milk-tea",
    priceM: 45000,
    tags: [],
    featuredRank: null,
    description: "Đường đen caramel thơm cùng sữa tươi.",
    image: img("1525385133512-2f3bdd039054"),
    teaBase: "BTP-001",
    flavour: "NL-006",
  },
  {
    code: "TT01",
    name: "Trà đào",
    category: "fruit-tea",
    priceM: 35000,
    tags: ["REFRESHING"],
    featuredRank: 3,
    description: "Trà thanh mát với hương đào dịu nhẹ.",
    image: img("1556679343-c7306c1976bc"),
    teaBase: "BTP-001",
    flavour: "NL-007",
  },
  {
    code: "TT02",
    name: "Trà vải",
    category: "fruit-tea",
    priceM: 35000,
    tags: [],
    featuredRank: 4,
    description: "Vị vải ngọt thanh và hương trà nhẹ.",
    image: img("1544145945-f90425340c7e"),
    teaBase: "BTP-001",
    flavour: "NL-008",
  },
  {
    code: "TT03",
    name: "Trà chanh dây",
    category: "fruit-tea",
    priceM: 35000,
    tags: [],
    featuredRank: null,
    description: "Chua ngọt tự nhiên, sảng khoái.",
    image: img("1513558161293-cfaf765edfd4"),
    teaBase: "BTP-001",
    flavour: "NL-009",
  },
  {
    code: "TT04",
    name: "Trà xoài",
    category: "fruit-tea",
    priceM: 39000,
    tags: [],
    featuredRank: 5,
    description: "Xoài thơm ngọt kết hợp trà thanh.",
    image: img("1546173159-315724a31696"),
    teaBase: "BTP-001",
    flavour: "NL-010",
  },
  {
    code: "MM01",
    name: "Trà dâu hibiscus",
    category: "seasonal",
    priceM: 42000,
    tags: ["SEASONAL"],
    featuredRank: null,
    description: "Hibiscus chua nhẹ cùng vị dâu.",
    image: img("1499636136210-6f4ee915583e"),
    teaBase: "BTP-003",
    flavour: "NL-011",
  },
  {
    code: "MM02",
    name: "Trà sen nhãn",
    category: "seasonal",
    priceM: 45000,
    tags: ["SEASONAL"],
    featuredRank: null,
    description: "Hương sen thanh tao kết hợp nhãn.",
    image: img("1547595628-c61a29f496f0"),
    teaBase: "BTP-004",
    flavour: "NL-012",
  },
];
const SIZE_L_SURCHARGE = 6000;
const SIZE_L_FACTOR = 1.25;

const COMBOS = [
  {
    code: "CB01",
    name: "Combo đôi · 2 trà sữa M",
    price: 69000,
    tags: ["SAVING"] as Tag[],
    description: "Hai ly trà sữa cho một cuộc hẹn.",
    image: img("1525385133512-2f3bdd039054"),
    component: "TS01-M",
  },
  {
    code: "CB02",
    name: "Combo tươi mát · 2 trà đào M",
    price: 62000,
    tags: [] as Tag[],
    description: "Hai ly trà đào mát lạnh.",
    image: img("1556679343-c7306c1976bc"),
    component: "TT01-M",
  },
];

const MILK_TEA_STEPS = [
  "Đong cốt trà theo định mức.",
  "Hòa tan bột sữa và nguyên liệu tạo vị trong cốt trà.",
  "Thêm đường và đá theo tùy chọn, lắc đều 10 giây.",
  "Cho topping đã chọn vào ly, rót đồ uống, dập nắp và dán tem.",
];
const FRUIT_TEA_STEPS = [
  "Đong cốt trà theo định mức.",
  "Thêm nguyên liệu trái cây hoặc syrup theo món.",
  "Thêm đường và đá theo tùy chọn, lắc đều 10 giây.",
  "Cho topping đã chọn vào ly, rót đồ uống, dập nắp và dán tem.",
];

/** Branch code → locked product codes (mapped from the Customer FE seed). */
const LOCKS: Record<string, string[]> = {
  CN01: ["TS03", "TT02"],
  CN02: ["TS01", "TS06"],
  CN05: ["TT01", "MM02"],
};

const PRICE_LIST_CODE = "PL-2026-0001";
const PRICE_EFFECTIVE_FROM = new Date("2026-01-01T00:00:00+07:00");

const scale = (quantity: number) => (quantity * SIZE_L_FACTOR).toString();

export async function seedCatalog(
  prisma: PrismaClient,
  options: { seedBranches?: boolean; seedLocks?: boolean } = {},
) {
  const { seedBranches = true, seedLocks = true } = options;

  if (seedBranches) {
    for (const [code, name] of BRANCHES) {
      await prisma.branch.upsert({ where: { code }, update: {}, create: { code, name } });
    }
  }

  const categories = new Map<string, string>();
  for (const [index, [code, name]] of CATEGORIES.entries()) {
    const row = await prisma.category.upsert({
      where: { code },
      update: { name, sortOrder: index + 1 },
      create: { code, name, sortOrder: index + 1 },
    });
    categories.set(code, row.id);
  }

  const units = new Map<string, string>();
  for (const [code, name, dimension] of UNITS) {
    const row = await prisma.unit.upsert({
      where: { code },
      update: { name, dimension },
      create: { code, name, dimension },
    });
    units.set(code, row.id);
  }
  const items = new Map<string, string>();
  for (const [code, name, kind, unit] of INVENTORY_ITEMS) {
    const baseUnitId = units.get(unit) as string;
    const row = await prisma.inventoryItem.upsert({
      where: { code },
      update: { name, nameKey: inventoryNameKey(name), kind, baseUnitId },
      create: {
        code,
        name,
        nameKey: inventoryNameKey(name),
        kind,
        baseUnitId,
        group:
          kind === "PREPARED" || kind === "PACKAGING"
            ? kind
            : code === "NL-001"
              ? "TEA"
              : ["NL-002", "NL-003", "NL-004", "NL-005"].includes(code)
                ? "DAIRY"
                : ["NL-006", "NL-007", "NL-008", "NL-009", "NL-010", "NL-011"].includes(code)
                  ? "SYRUP"
                  : ["NL-012", "NL-014", "NL-015"].includes(code)
                    ? "TOPPING"
                    : null,
      },
    });
    items.set(code, row.id);
  }
  const item = (code: string) => {
    const id = items.get(code);
    if (!id) throw new Error(`Unknown seed inventory item ${code}`);
    return id;
  };

  async function group(
    code: string,
    name: string,
    kind: "SUGAR_LEVEL" | "ICE_LEVEL" | "TOPPING",
    selectionMode: "SINGLE" | "MULTIPLE",
    sortOrder: number,
  ) {
    return prisma.optionGroup.upsert({
      where: { code },
      update: { name, kind, selectionMode, sortOrder },
      create: { code, name, kind, selectionMode, sortOrder },
    });
  }
  async function value(
    optionGroupId: string,
    code: string,
    name: string,
    recipeFactor: string | null,
    sortOrder: number,
  ) {
    return prisma.optionValue.upsert({
      where: { optionGroupId_code: { optionGroupId, code } },
      update: { name, recipeFactor, sortOrder },
      create: { optionGroupId, code, name, recipeFactor, sortOrder },
    });
  }
  const sugar = await group("SUGAR", "Lượng đường", "SUGAR_LEVEL", "SINGLE", 1);
  const ice = await group("ICE", "Lượng đá", "ICE_LEVEL", "SINGLE", 2);
  const topping = await group("TOPPING", "Topping", "TOPPING", "MULTIPLE", 3);
  const sugarValues = new Map<string, string>();
  for (const [index, [code, name, factor]] of SUGAR_VALUES.entries())
    sugarValues.set(code, (await value(sugar.id, code, name, factor, index + 1)).id);
  const iceValues = new Map<string, string>();
  for (const [index, [code, name, factor]] of ICE_VALUES.entries())
    iceValues.set(code, (await value(ice.id, code, name, factor, index + 1)).id);
  const toppingValues = new Map<string, string>();
  for (const [index, [code, name]] of TOPPINGS.entries())
    toppingValues.set(code, (await value(topping.id, code, name, null, index + 1)).id);

  async function configureOptions(productId: string, withToppings: boolean) {
    const groups: [string, boolean, number, number | null, Map<string, string>, string | null][] = [
      [sugar.id, true, 1, 1, sugarValues, "50"],
      [ice.id, true, 1, 1, iceValues, "NORMAL"],
    ];
    if (withToppings) groups.push([topping.id, false, 0, null, toppingValues, null]);
    for (const [
      sortOrder,
      [optionGroupId, isRequired, minSelect, maxSelect, values, defaultCode],
    ] of groups.entries()) {
      await prisma.productOptionGroup.upsert({
        where: { productId_optionGroupId: { productId, optionGroupId } },
        update: {
          isRequired,
          minSelect,
          maxSelect,
          maxQuantityPerValue: 1,
          sortOrder: sortOrder + 1,
        },
        create: {
          productId,
          optionGroupId,
          isRequired,
          minSelect,
          maxSelect,
          maxQuantityPerValue: 1,
          sortOrder: sortOrder + 1,
        },
      });
      let valueOrder = 1;
      for (const [code, optionValueId] of values) {
        const isDefault = code === defaultCode;
        await prisma.productOptionValue.upsert({
          where: { productId_optionValueId: { productId, optionValueId } },
          update: { isDefault, sortOrder: valueOrder },
          create: { productId, optionValueId, isDefault, sortOrder: valueOrder },
        });
        valueOrder += 1;
      }
    }
  }

  const variants = new Map<string, string>();
  const variantPrices = new Map<string, number>();
  async function upsertProduct(input: {
    code: string;
    name: string;
    type: "DRINK" | "COMBO";
    category: string;
    tags: Tag[];
    featuredRank: number | null;
    description: string;
    image: string;
    sortOrder: number;
  }) {
    const data = {
      name: input.name,
      type: input.type,
      status: "ACTIVE" as const,
      categoryId: categories.get(input.category) as string,
      tags: input.tags,
      isFeatured: input.featuredRank !== null,
      featuredRank: input.featuredRank,
      description: input.description,
      imageUrl: input.image,
      sortOrder: input.sortOrder,
    };
    return prisma.product.upsert({
      where: { code: input.code },
      update: data,
      create: { ...data, code: input.code, createdById: SEED_CREATOR_ID },
    });
  }
  async function upsertVariant(
    productId: string,
    productCode: string,
    sizeCode: "M" | "L" | "ONE",
    displayName: string,
    sortOrder: number,
    price: number,
  ) {
    const sku = `${productCode}-${sizeCode}`;
    const row = await prisma.productVariant.upsert({
      where: { sku },
      update: { displayName, sortOrder },
      create: { productId, sizeCode, sku, displayName, sortOrder },
    });
    variants.set(sku, row.id);
    variantPrices.set(sku, price);
    return row;
  }

  for (const [index, drink] of DRINKS.entries()) {
    const product = await upsertProduct({ ...drink, type: "DRINK", sortOrder: index + 1 });
    await upsertVariant(product.id, drink.code, "M", "Size M", 1, drink.priceM);
    await upsertVariant(product.id, drink.code, "L", "Size L", 2, drink.priceM + SIZE_L_SURCHARGE);
    await configureOptions(product.id, true);
  }
  for (const [index, combo] of COMBOS.entries()) {
    const product = await upsertProduct({
      ...combo,
      type: "COMBO",
      category: "combo",
      featuredRank: null,
      sortOrder: DRINKS.length + index + 1,
    });
    await upsertVariant(product.id, combo.code, "ONE", "Combo", 1, combo.price);
    await configureOptions(product.id, false);
    const componentVariantId = variants.get(combo.component) as string;
    await prisma.comboItem.upsert({
      where: {
        comboProductId_componentVariantId: { comboProductId: product.id, componentVariantId },
      },
      update: { quantity: 2 },
      create: { comboProductId: product.id, componentVariantId, quantity: 2 },
    });
  }

  if (!(await prisma.priceList.findUnique({ where: { code: PRICE_LIST_CODE } }))) {
    await prisma.priceList.create({
      data: {
        code: PRICE_LIST_CODE,
        name: "Bảng giá khởi tạo",
        effectiveFrom: PRICE_EFFECTIVE_FROM,
        status: "APPROVED",
        createdById: SEED_CREATOR_ID,
        submittedAt: PRICE_EFFECTIVE_FROM,
        reviewedById: SEED_REVIEWER_ID,
        reviewedAt: PRICE_EFFECTIVE_FROM,
        items: {
          create: [
            ...[...variantPrices].map(([sku, priceVnd]) => ({
              variantId: variants.get(sku) as string,
              priceVnd,
            })),
            ...TOPPINGS.map(([code, , priceVnd]) => ({
              optionValueId: toppingValues.get(code) as string,
              priceVnd,
            })),
          ],
        },
      },
    });
  }

  async function approvedRecipe(
    target: { variantId: string } | { optionValueId: string } | { outputItemId: string },
    code: string,
    yieldQuantity: string,
    lines: [string, string, "NONE" | "SUGAR_LEVEL" | "ICE_LEVEL"][],
    steps: string[],
  ) {
    if (await prisma.recipe.findUnique({ where: { code } })) return;
    const targetType =
      "variantId" in target
        ? "VARIANT"
        : "optionValueId" in target
          ? "OPTION_VALUE"
          : "INVENTORY_ITEM";
    await prisma.recipe.create({
      data: {
        ...target,
        code,
        targetType,
        versionNo: 1,
        yieldQuantity,
        status: "APPROVED",
        changeReason: "Công thức khởi tạo",
        createdById: SEED_CREATOR_ID,
        submittedAt: PRICE_EFFECTIVE_FROM,
        reviewedById: SEED_REVIEWER_ID,
        reviewedAt: PRICE_EFFECTIVE_FROM,
        approvedAt: PRICE_EFFECTIVE_FROM,
        items: {
          create: lines.map(([itemCode, quantity, scaleBy], sortOrder) => ({
            inventoryItemId: item(itemCode),
            quantity,
            scaleBy,
            sortOrder,
          })),
        },
        steps: { create: steps.map((instruction, index) => ({ stepNo: index + 1, instruction })) },
      },
    });
  }

  for (const drink of DRINKS) {
    const isMilkTea = drink.category === "milk-tea";
    for (const size of ["M", "L"] as const) {
      const q = (base: number) => (size === "M" ? base.toString() : scale(base));
      const lines: [string, string, "NONE" | "SUGAR_LEVEL" | "ICE_LEVEL"][] = [
        [drink.teaBase, q(150), "NONE"],
      ];
      if (isMilkTea) lines.push(["NL-002", q(35), "NONE"]);
      if (drink.flavour) lines.push([drink.flavour, q(25), "NONE"]);
      lines.push(
        ["BTP-005", q(25), "SUGAR_LEVEL"],
        ["NL-013", q(180), "ICE_LEVEL"],
        ["BB-001", "1", "NONE"],
        ["BB-002", "1", "NONE"],
      );
      const sku = `${drink.code}-${size}`;
      await approvedRecipe(
        { variantId: variants.get(sku) as string },
        `RC-${sku}-V1`,
        "1",
        lines,
        isMilkTea ? MILK_TEA_STEPS : FRUIT_TEA_STEPS,
      );
    }
  }
  for (const [code, , , itemCode, quantity] of TOPPINGS) {
    await approvedRecipe(
      { optionValueId: toppingValues.get(code) as string },
      `RC-${code}-V1`,
      "1",
      [[itemCode, quantity, "NONE"]],
      [],
    );
  }
  await approvedRecipe(
    { outputItemId: item("BTP-001") },
    "RC-BTP-001-V1",
    "10000",
    [["NL-001", "800", "NONE"]],
    ["Ủ trà đen với nước nóng, lọc lấy cốt."],
  );
  await approvedRecipe(
    { outputItemId: item("BTP-006") },
    "RC-BTP-006-V1",
    "5000",
    [["NL-014", "2000", "NONE"]],
    ["Luộc trân châu khô, ngâm đường."],
  );

  if (seedLocks) {
    for (const [branchCode, productCodes] of Object.entries(LOCKS)) {
      const branch = await prisma.branch.findUnique({ where: { code: branchCode } });
      if (!branch) continue;
      for (const productCode of productCodes) {
        const product = await prisma.product.findUniqueOrThrow({ where: { code: productCode } });
        const active = await prisma.branchMenuLock.findFirst({
          where: { branchId: branch.id, productId: product.id, variantId: null, releasedAt: null },
        });
        if (!active)
          await prisma.branchMenuLock.create({
            data: {
              branchId: branch.id,
              productId: product.id,
              reason: "OUT_OF_STOCK",
              note: "Seed từ FE Customer",
              lockedById: SEED_CREATOR_ID,
            },
          });
      }
    }
  }
}
