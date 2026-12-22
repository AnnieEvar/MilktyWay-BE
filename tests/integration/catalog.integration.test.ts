import { beforeAll, afterAll, describe, expect, it } from "vitest";
import request from "supertest";
import pino from "pino";
import { createApp } from "../../src/app.js";
import { loadConfig } from "../../src/config/env.js";
import { createContainer } from "../../src/bootstrap/container.js";
import { createPrismaClient } from "../../src/shared/infrastructure/database/prisma-client.js";

// Runs against the catalog seed loaded by scripts/test-integration.ts (doc/modules/catalog/04 §1).
const runtimeUrl = process.env.TEST_DATABASE_URL;
const adminUrl = process.env.TEST_ADMIN_DATABASE_URL;
if (!runtimeUrl || !adminUrl)
  throw new Error("Run npm run test:integration to create an isolated PostgreSQL instance.");
const runtime = createPrismaClient(runtimeUrl, 10);
const admin = createPrismaClient(adminUrl);
let app: ReturnType<typeof createApp>;
const branches: Record<string, string> = {};
const variants: Record<string, string> = {};
const values: Record<string, string> = {};

interface MenuProduct {
  code: string;
  isAvailable: boolean;
  unavailableReason: string | null;
  priceFromVnd: number | null;
  variants: { sku: string; priceVnd: number }[];
  optionGroups: {
    code: string;
    values: { code: string; isDefault: boolean; priceVnd: number }[];
  }[];
}

beforeAll(async () => {
  const config = loadConfig({
    NODE_ENV: "test",
    DATABASE_URL: runtimeUrl,
    ACCESS_TOKEN_SECRET: "e".repeat(64),
    OTP_HMAC_SECRET: "f".repeat(64),
    OTP_PROVIDER: "development",
  });
  const container = await createContainer(config, runtime, {
    clock: () => new Date("2026-12-10T03:00:00Z"),
  });
  app = createApp({
    config,
    service: container.service,
    branchService: container.branchService,
    catalogService: container.catalogService,
    orderService: container.orderService,
    promotionService: container.promotionService, reportServices: container.reportServices,
    operationsService: container.operationsService, inventoryService: container.inventoryService, paymentService: container.paymentService,
    logger: pino({ enabled: false }),
    ready: async () => {},
  });
  for (const branch of await admin.branch.findMany({
    where: { code: { in: ["CN01", "CN02", "CN03"] } },
  }))
    branches[branch.code] = branch.id;
  for (const variant of await admin.productVariant.findMany()) variants[variant.sku] = variant.id;
  for (const value of await admin.optionValue.findMany({ include: { group: true } }))
    values[`${value.group.code}:${value.code}`] = value.id;
});

afterAll(async () => {
  await runtime.$disconnect();
  await admin.$disconnect();
});

const quote = (branchId: string | undefined, lines: unknown[]) =>
  request(app).post("/api/v1/catalog/price-quotes").send({ branchId, lines });

describe("public catalog menu", () => {
  it("returns the seeded menu of a branch with prices and defaults", async () => {
    const response = await request(app)
      .get(`/api/v1/catalog/menu?branchId=${branches.CN03}`)
      .expect(200);
    expect(response.headers["cache-control"]).toBe("private, max-age=15");
    const menu = response.body.data;
    expect(menu.branch.code).toBe("CN03");
    expect(menu.categories.map((category: { code: string }) => category.code)).toEqual([
      "milk-tea",
      "fruit-tea",
      "seasonal",
      "combo",
    ]);
    expect(menu.optionGroups.map((group: { code: string }) => group.code)).toEqual([
      "SUGAR",
      "ICE",
      "TOPPING",
    ]);
    expect(menu.products).toHaveLength(14);
    const ts01: MenuProduct = menu.products.find((product: MenuProduct) => product.code === "TS01");
    expect(ts01.isAvailable).toBe(true);
    expect(ts01.priceFromVnd).toBe(39000);
    expect(ts01.variants.map((variant) => [variant.sku, variant.priceVnd])).toEqual([
      ["TS01-M", 39000],
      ["TS01-L", 45000],
    ]);
    const sugar = ts01.optionGroups.find((group) => group.code === "SUGAR");
    expect(sugar?.values.find((value) => value.isDefault)?.code).toBe("50");
    const toppings = ts01.optionGroups.find((group) => group.code === "TOPPING");
    expect(toppings?.values.map((value) => [value.code, value.priceVnd])).toEqual([
      ["BLACK_PEARL", 5000],
      ["GOLDEN_PEARL", 5000],
      ["EGG_PUDDING", 7000],
      ["CHEESE_FOAM", 10000],
      ["ALOE", 5000],
    ]);
    const combo: MenuProduct = menu.products.find(
      (product: MenuProduct) => product.code === "CB01",
    );
    expect(combo.optionGroups.map((group) => group.code)).toEqual(["SUGAR", "ICE"]);
  });

  it("AT-04 marks locked products and dependent combos at CN02", async () => {
    const response = await request(app)
      .get(`/api/v1/catalog/menu?branchId=${branches.CN02}`)
      .expect(200);
    const byCode = new Map<string, MenuProduct>(
      response.body.data.products.map((product: MenuProduct) => [product.code, product]),
    );
    expect(byCode.get("TS01")).toMatchObject({ isAvailable: false, unavailableReason: "LOCKED" });
    expect(byCode.get("TS06")).toMatchObject({ isAvailable: false, unavailableReason: "LOCKED" });
    expect(byCode.get("CB01")).toMatchObject({
      isAvailable: false,
      unavailableReason: "COMPONENT_UNAVAILABLE",
    });
    expect(byCode.get("CB02")?.isAvailable).toBe(true);
  });

  it("returns one menu product and 404 for unknown products", async () => {
    const productId = (await admin.product.findUniqueOrThrow({ where: { code: "TT01" } })).id;
    const response = await request(app)
      .get(`/api/v1/catalog/menu/products/${productId}?branchId=${branches.CN03}`)
      .expect(200);
    expect(response.body.data.code).toBe("TT01");
    await request(app)
      .get(
        `/api/v1/catalog/menu/products/00000000-0000-4000-8000-000000000999?branchId=${branches.CN03}`,
      )
      .expect(404);
  });

  it("AT-20 rejects unknown and inactive branches", async () => {
    const inactive = await admin.branch.create({
      data: { code: "CA-INACTIVE", name: "Inactive", isActive: false },
    });
    const response = await request(app)
      .get(`/api/v1/catalog/menu?branchId=${inactive.id}`)
      .expect(404);
    expect(response.body.error.code).toBe("CA_BRANCH_NOT_FOUND");
    await request(app)
      .get("/api/v1/catalog/menu?branchId=00000000-0000-4000-8000-000000000999")
      .expect(404);
    await request(app).get("/api/v1/catalog/menu?branchId=not-a-uuid").expect(422);
  });
});

describe("public price quotes", () => {
  it("AT-01 prices size L with toppings and applies defaults", async () => {
    const response = await quote(branches.CN03, [
      {
        variantId: variants["TS01-L"],
        quantity: 2,
        options: [
          { optionValueId: values["TOPPING:BLACK_PEARL"] },
          { optionValueId: values["TOPPING:EGG_PUDDING"] },
        ],
      },
    ]).expect(200);
    const result = response.body.data;
    expect(result.isValid).toBe(true);
    expect(result.subtotalVnd).toBe(114000);
    const [line] = result.lines;
    expect(line.snapshot.unitPriceVnd).toBe(57000);
    expect(line.snapshot.sku).toBe("TS01-L");
    expect(
      line.snapshot.options
        .filter((option: { isDefaultApplied: boolean }) => option.isDefaultApplied)
        .map((option: { code: string }) => option.code),
    ).toEqual(["50", "NORMAL"]);
  });

  it("AT-02/03 prices combos and rejects toppings on them", async () => {
    const response = await quote(branches.CN03, [
      {
        variantId: variants["CB01-ONE"],
        quantity: 1,
        options: [{ optionValueId: values["SUGAR:70"] }, { optionValueId: values["ICE:LESS"] }],
      },
      {
        variantId: variants["CB01-ONE"],
        quantity: 1,
        options: [{ optionValueId: values["TOPPING:BLACK_PEARL"] }],
      },
    ]).expect(200);
    const [ok, invalid] = response.body.data.lines;
    expect(ok.lineTotalVnd).toBe(69000);
    expect(invalid.status).toBe("INVALID");
    expect(invalid.errors.map((error: { code: string }) => error.code)).toContain(
      "CA_OPTION_NOT_ALLOWED",
    );
    expect(response.body.data.isValid).toBe(false);
    expect(response.body.data.subtotalVnd).toBe(69000);
  });

  it("AT-04/05 reports locked products, option limits and price changes per line", async () => {
    const response = await quote(branches.CN02, [
      { variantId: variants["TS01-M"], quantity: 1, options: [] },
      {
        variantId: variants["TT01-M"],
        quantity: 1,
        options: [{ optionValueId: values["TOPPING:ALOE"], quantity: 2 }],
      },
      { variantId: variants["TT01-M"], quantity: 1, options: [], clientUnitPriceVnd: 30000 },
    ]).expect(200);
    const [locked, limited, changed] = response.body.data.lines;
    expect(locked.errors[0].code).toBe("CA_PRODUCT_UNAVAILABLE");
    expect(limited.errors.map((error: { code: string }) => error.code)).toContain(
      "CA_OPTION_LIMIT_EXCEEDED",
    );
    expect(changed).toMatchObject({ status: "OK", priceChanged: true, lineTotalVnd: 35000 });
    expect(changed.errors[0].code).toBe("CA_PRICE_CHANGED");
  });

  it("validates the payload", async () => {
    await quote(branches.CN03, []).expect(422);
    await quote(branches.CN03, [
      { variantId: variants["TS01-M"], quantity: 0, options: [] },
    ]).expect(422);
    await quote("00000000-0000-4000-8000-000000000999", [
      { variantId: variants["TS01-M"], quantity: 1 },
    ]).expect(404);
  });
});
