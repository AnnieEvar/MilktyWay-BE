import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import pino from "pino";
import { createApp } from "../../src/app.js";
import { loadConfig } from "../../src/config/env.js";
import { createContainer } from "../../src/bootstrap/container.js";
import { createPrismaClient } from "../../src/shared/infrastructure/database/prisma-client.js";
import { createCatalogService } from "../../src/modules/catalog/index.js";
import {
  createPrismaCatalogRepository,
  createPrismaCatalogUnitOfWork,
} from "../../src/modules/catalog/infrastructure/prisma-catalog.repository.js";
import type { ImageStorage } from "../../src/shared/application/image-storage.js";

// Staff side of the catalog on top of the seed (doc/modules/catalog/04 §2, AT-07..AT-25).
// New products live in a test category that is deactivated afterwards, so the public
// menu assertions of catalog.integration.test.ts hold whatever the file order is.
const runtimeUrl = process.env.TEST_DATABASE_URL;
const adminUrl = process.env.TEST_ADMIN_DATABASE_URL;
if (!runtimeUrl || !adminUrl)
  throw new Error("Run npm run test:integration to create an isolated PostgreSQL instance.");
const runtime = createPrismaClient(runtimeUrl, 10);
const db = createPrismaClient(adminUrl);
const browser = { Origin: "http://localhost:1800", "X-Requested-With": "MilktyWay" };
const DAY = 24 * 60 * 60 * 1000;
const START = new Date("2026-12-20T03:00:00Z");
let now = START;

const uploads: string[] = [];
const deletions: string[] = [];
const images: ImageStorage = {
  async uploadImage({ data, contentType }) {
    const key = `images/${randomUUID()}.png`;
    uploads.push(key);
    return { key, url: `https://img.test/${key}`, contentType, sizeBytes: data.byteLength };
  },
  async deleteImage(key) {
    deletions.push(key);
  },
  close() {},
};

let app: ReturnType<typeof createApp>;
/** Same database and tokens, but without the separate-approver rule: the single-owner setup. */
let ownerApp: ReturnType<typeof createApp>;
const as: Record<"admin" | "admin2" | "manager" | "pos" | "warehouse", Record<string, string>> = {
  admin: {},
  admin2: {},
  manager: {},
  pos: {},
  warehouse: {},
};
const branches: Record<string, string> = {};
const variants: Record<string, string> = {};
const values: Record<string, string> = {};
const groups: Record<string, string> = {};
const products: Record<string, string> = {};
const items: Record<string, string> = {};
let testCategoryId = "";
const createdGroupIds: string[] = [];

const api = (path: string) => `/api/v1/catalog${path}`;
const quote = (branchId: string, lines: unknown[]) =>
  request(app).post(api("/price-quotes")).send({ branchId, lines });
const detail = async (productId: string) =>
  (
    await request(app)
      .get(api(`/products/${productId}`))
      .set(as.admin)
      .expect(200)
  ).body.data;

/** ADMIN creates and submits a price list, ADMIN2 approves it. */
async function approvedPriceList(body: Record<string, unknown>) {
  const created = await request(app).post(api("/price-lists")).set(as.admin).send(body).expect(201);
  const { id, lockVersion } = created.body.data;
  await request(app)
    .post(api(`/price-lists/${id}/submit`))
    .set(as.admin)
    .send({ lockVersion })
    .expect(200);
  return (
    await request(app)
      .post(api(`/price-lists/${id}/approve`))
      .set(as.admin2)
      .send({})
      .expect(200)
  ).body.data;
}

async function approveRecipe(id: string) {
  const recipe = (
    await request(app)
      .get(api(`/recipes/${id}`))
      .set(as.admin)
      .expect(200)
  ).body.data;
  await request(app)
    .post(api(`/recipes/${id}/submit`))
    .set(as.admin)
    .send({ lockVersion: recipe.lockVersion })
    .expect(200);
  return (
    await request(app)
      .post(api(`/recipes/${id}/approve`))
      .set(as.admin2)
      .send({})
      .expect(200)
  ).body.data;
}

const drinkOptions = () => [
  {
    optionGroupId: groups.SUGAR,
    isRequired: true,
    minSelect: 1,
    maxSelect: 1,
    values: [
      { optionValueId: values["SUGAR:0"] },
      { optionValueId: values["SUGAR:50"], isDefault: true },
    ],
  },
  {
    optionGroupId: groups.ICE,
    isRequired: true,
    minSelect: 1,
    maxSelect: 1,
    values: [{ optionValueId: values["ICE:NORMAL"], isDefault: true }],
  },
  {
    optionGroupId: groups.TOPPING,
    isRequired: false,
    minSelect: 0,
    maxSelect: null,
    values: [{ optionValueId: values["TOPPING:BLACK_PEARL"] }],
  },
];

beforeAll(async () => {
  const config = loadConfig({
    NODE_ENV: "test",
    DATABASE_URL: runtimeUrl,
    ACCESS_TOKEN_SECRET: "g".repeat(64),
    OTP_HMAC_SECRET: "h".repeat(64),
    OTP_PROVIDER: "development",
    CATALOG_REQUIRE_SEPARATE_APPROVER: "true",
  });
  const container = await createContainer(config, runtime);
  // The catalog runs on its own clock so effective dates can move; auth keeps real time.
  const catalogService = createCatalogService({
    repository: createPrismaCatalogRepository(runtime),
    unitOfWork: createPrismaCatalogUnitOfWork(runtime),
    identity: container.service,
    clock: () => now,
    images,
    settings: { requireSeparateApprover: true, maxImageBytes: config.R2_MAX_IMAGE_BYTES },
  });
  app = createApp({
    config,
    service: container.service,
    branchService: container.branchService,
    catalogService,
    orderService: container.orderService,
    promotionService: container.promotionService, reportServices: container.reportServices,
    operationsService: container.operationsService, inventoryService: container.inventoryService, paymentService: container.paymentService,
    logger: pino({ enabled: false }),
    ready: async () => {},
  });
  ownerApp = createApp({
    config,
    service: container.service,
    branchService: container.branchService,
    operationsService: container.operationsService, inventoryService: container.inventoryService, paymentService: container.paymentService,
    catalogService: createCatalogService({
      repository: createPrismaCatalogRepository(runtime),
      unitOfWork: createPrismaCatalogUnitOfWork(runtime),
      identity: container.service,
      clock: () => now,
      images,
      settings: { requireSeparateApprover: false, maxImageBytes: config.R2_MAX_IMAGE_BYTES },
    }),
    orderService: container.orderService,
    promotionService: container.promotionService, reportServices: container.reportServices,
    logger: pino({ enabled: false }),
    ready: async () => {},
  });
  await db.rateLimitBucket.deleteMany();
  for (const [key, email] of [
    ["admin", "admin@example.test"],
    ["admin2", "admin2@example.test"],
    ["manager", "manager1@example.test"],
    ["pos", "pos1@example.test"],
    ["warehouse", "warehouse@example.test"],
  ] as const) {
    const response = await request(app)
      .post("/api/v1/auth/login")
      .set(browser)
      .send({ email, password: "Test-password-2026!" })
      .expect(200);
    as[key] = { ...browser, Authorization: `Bearer ${response.body.data.accessToken as string}` };
  }
  for (const branch of await db.branch.findMany({
    where: { code: { in: ["CN01", "CN02", "CN03"] } },
  }))
    branches[branch.code] = branch.id;
  for (const variant of await db.productVariant.findMany()) variants[variant.sku] = variant.id;
  for (const value of await db.optionValue.findMany({ include: { group: true } }))
    values[`${value.group.code}:${value.code}`] = value.id;
  for (const group of await db.optionGroup.findMany()) groups[group.code] = group.id;
  for (const product of await db.product.findMany()) products[product.code] = product.id;
  for (const item of await db.inventoryItem.findMany()) items[item.code] = item.id;
});

afterAll(async () => {
  if (testCategoryId)
    await db.category.update({ where: { id: testCategoryId }, data: { isActive: false } });
  if (createdGroupIds.length)
    await db.optionGroup.updateMany({
      where: { id: { in: createdGroupIds } },
      data: { isActive: false },
    });
  await runtime.$disconnect();
  await db.$disconnect();
});

describe("catalog permissions", () => {
  it("AT-23 lets POS staff read but not manage the catalog", async () => {
    const forbidden = await request(app)
      .post(api("/price-lists"))
      .set(as.pos)
      .send({ name: "x", effectiveFrom: "2026-12-21T00:00:00+07:00" })
      .expect(403);
    expect(forbidden.body.error.code).toBe("AUTH_FORBIDDEN");
    const list = await request(app)
      .get(api("/products?pageSize=5&sort=code"))
      .set(as.pos)
      .expect(200);
    expect(list.body.meta).toMatchObject({ page: 1, pageSize: 5 });
    expect(list.body.data).toHaveLength(5);
    // The list carries the creation date so the admin screen can filter "new in 30 days".
    const newest = await request(app)
      .get(api("/products?pageSize=50&sort=createdAt"))
      .set(as.pos)
      .expect(200);
    const created = (newest.body.data as { createdAt: string }[]).map((p) => p.createdAt);
    expect(created.every((value) => typeof value === "string")).toBe(true);
    expect([...created].sort().reverse()).toEqual(created);
    await request(app).get(api("/products")).expect(401);
    // Writes also require the browser boundary headers.
    await request(app)
      .post(api("/categories"))
      .set({ Authorization: as.admin.Authorization as string })
      .send({ code: "x", name: "x" })
      .expect(403);
  });
});

describe("categories and option groups", () => {
  it("creates, rejects duplicate codes and updates categories", async () => {
    const created = await request(app)
      .post(api("/categories"))
      .set(as.admin)
      .send({ code: "ca-test", name: "Danh mục test", sortOrder: 99 })
      .expect(201);
    testCategoryId = created.body.data.id;
    const duplicate = await request(app)
      .post(api("/categories"))
      .set(as.admin)
      .send({ code: "ca-test", name: "Trùng" })
      .expect(409);
    expect(duplicate.body.error.code).toBe("CA_CATEGORY_CODE_TAKEN");
    const updated = await request(app)
      .patch(api(`/categories/${testCategoryId}`))
      .set(as.admin)
      .send({ name: "Danh mục kiểm thử" })
      .expect(200);
    expect(updated.body.data.name).toBe("Danh mục kiểm thử");
    const list = await request(app).get(api("/categories?isActive=true")).set(as.pos).expect(200);
    expect(list.body.data.map((c: { code: string }) => c.code)).toContain("ca-test");
  });

  it("refuses to turn off a category that still holds products on sale (bug 7)", async () => {
    const ts01 = await db.product.findFirstOrThrow({ where: { code: "TS01" } });
    const refused = await request(app)
      .patch(api(`/categories/${ts01.categoryId}`))
      .set(as.admin)
      .send({ isActive: false })
      .expect(409);
    expect(refused.body.error.code).toBe("CA_CATEGORY_IN_USE");
    expect(refused.body.error.details.products).toContain("TS01");
    expect((await db.category.findUniqueOrThrow({ where: { id: ts01.categoryId } })).isActive).toBe(
      true,
    );
    // A category with no product on sale can still be turned off and on.
    for (const isActive of [false, true])
      await request(app)
        .patch(api(`/categories/${testCategoryId}`))
        .set(as.admin)
        .send({ isActive })
        .expect(200);
  });

  it("manages option groups and values with their rules", async () => {
    const list = await request(app).get(api("/option-groups")).set(as.admin).expect(200);
    expect(list.body.data.map((g: { code: string }) => g.code)).toEqual([
      "SUGAR",
      "ICE",
      "TOPPING",
    ]);
    const sugarMultiple = await request(app)
      .post(api("/option-groups"))
      .set(as.admin)
      .send({ code: "SUGAR_TEST", name: "Đường 2", kind: "SUGAR_LEVEL", selectionMode: "MULTIPLE" })
      .expect(422);
    expect(sugarMultiple.body.error.code).toBe("CA_OPTION_CONFIG_INVALID");
    const group = await request(app)
      .post(api("/option-groups"))
      .set(as.admin)
      .send({
        code: "EXTRA_TEST",
        name: "Thêm",
        kind: "OTHER",
        selectionMode: "MULTIPLE",
        sortOrder: 9,
      })
      .expect(201);
    createdGroupIds.push(group.body.data.id);
    const value = await request(app)
      .post(api(`/option-groups/${group.body.data.id}/values`))
      .set(as.admin)
      .send({ code: "EXTRA_SHOT", name: "Thêm shot" })
      .expect(201);
    expect(value.body.data.values).toHaveLength(1);
    const duplicate = await request(app)
      .post(api(`/option-groups/${group.body.data.id}/values`))
      .set(as.admin)
      .send({ code: "EXTRA_SHOT", name: "Trùng" })
      .expect(409);
    expect(duplicate.body.error.code).toBe("CA_OPTION_CODE_TAKEN");
    const factorOnPriced = await request(app)
      .patch(api(`/option-values/${value.body.data.values[0].id as string}`))
      .set(as.admin)
      .send({ recipeFactor: "0.5" })
      .expect(422);
    expect(factorOnPriced.body.error.code).toBe("CA_OPTION_CONFIG_INVALID");
    const renamed = await request(app)
      .patch(api(`/option-values/${values["SUGAR:30"] as string}`))
      .set(as.admin)
      .send({ recipeFactor: "0.3" })
      .expect(200);
    const sugar30 = renamed.body.data.values.find((v: { code: string }) => v.code === "30");
    expect(sugar30.recipeFactor).toBe("0.300");
  });
});

describe("product lifecycle", () => {
  let ts07 = "";

  it("rejects invalid products (BR-01..05)", async () => {
    const base = { type: "DRINK", name: "Sai", categoryId: testCategoryId };
    const sizes = await request(app)
      .post(api("/products"))
      .set(as.admin)
      .send({ ...base, code: "BAD1", variants: [{ sizeCode: "ONE" }] })
      .expect(422);
    expect(sizes.body.error.code).toBe("CA_INVALID_SIZE_SET");
    const options = await request(app)
      .post(api("/products"))
      .set(as.admin)
      .send({
        ...base,
        code: "BAD2",
        variants: [{ sizeCode: "M" }],
        optionGroups: [
          {
            optionGroupId: groups.SUGAR,
            isRequired: true,
            minSelect: 1,
            maxSelect: 1,
            values: [{ optionValueId: values["SUGAR:50"] }],
          },
        ],
      })
      .expect(422);
    expect(options.body.error).toMatchObject({
      code: "CA_OPTION_CONFIG_INVALID",
      details: { optionGroupId: groups.SUGAR },
    });
    const duplicate = await request(app)
      .post(api("/products"))
      .set(as.admin)
      .send({ ...base, code: "TS01", variants: [{ sizeCode: "M" }] })
      .expect(409);
    expect(duplicate.body.error.code).toBe("CA_PRODUCT_CODE_TAKEN");
    const validation = await request(app)
      .post(api("/products"))
      .set(as.admin)
      .send({ code: "x" })
      .expect(422);
    expect(validation.body.error.code).toBe("VALIDATION_ERROR");
    expect(validation.body.error.details.length).toBeGreaterThan(0);
  });

  it("R3 creates a DRAFT product with draft prices and recipes in one call", async () => {
    const response = await request(app)
      .post(api("/products"))
      .set(as.admin)
      .send({
        code: "TS07",
        name: "Trà sữa hạnh nhân",
        type: "DRINK",
        categoryId: testCategoryId,
        tags: ["NEW"],
        variants: [{ sizeCode: "M" }, { sizeCode: "L" }],
        optionGroups: drinkOptions(),
        initialPrices: {
          effectiveFrom: "2026-12-20T00:00:00+07:00",
          variants: [{ sizeCode: "M", priceVnd: 42000 }],
        },
        initialRecipes: [
          {
            sizeCode: "M",
            items: [
              { inventoryItemId: items["BTP-001"], quantity: "150" },
              { inventoryItemId: items["BTP-005"], quantity: "25", scaleBy: "SUGAR_LEVEL" },
            ],
            steps: ["Đong cốt trà.", "Lắc đều."],
          },
        ],
      })
      .expect(201);
    const product = response.body.data;
    ts07 = product.id;
    expect(product).toMatchObject({ code: "TS07", status: "DRAFT", lockVersion: 0 });
    expect(
      product.variants.map((v: { sku: string; displayName: string }) => [v.sku, v.displayName]),
    ).toEqual([
      ["TS07-M", "Size M"],
      ["TS07-L", "Size L"],
    ]);
    expect(product.variants[0].pendingPriceVnd).toBe(42000);
    expect(product.createdPriceListId).toEqual(expect.any(String));
    expect(product.createdRecipeIds).toHaveLength(1);
    expect(product.readiness.isReady).toBe(false);

    // AT-10: the author cannot approve; a second ADMIN can.
    const list = (
      await request(app)
        .get(api(`/price-lists/${product.createdPriceListId as string}`))
        .set(as.admin)
        .expect(200)
    ).body.data;
    expect(list).toMatchObject({ status: "DRAFT", name: "Giá khởi tạo TS07" });
    await request(app)
      .post(api(`/price-lists/${list.id as string}/submit`))
      .set(as.admin)
      .send({ lockVersion: list.lockVersion })
      .expect(200);
    const self = await request(app)
      .post(api(`/price-lists/${list.id as string}/approve`))
      .set(as.admin)
      .send({})
      .expect(403);
    expect(self.body.error.code).toBe("CA_SELF_APPROVAL_FORBIDDEN");
    const approved = await request(app)
      .post(api(`/price-lists/${list.id as string}/approve`))
      .set(as.admin2)
      .send({ note: "OK" })
      .expect(200);
    expect(approved.body.data.status).toBe("APPROVED");
    // BR-12: approval never back-dates the effective time.
    expect(approved.body.data.effectiveFrom).toBe(START.toISOString());
    // AT-24: approval is audited in the same transaction.
    const audit = await db.auditLog.findFirst({
      where: { targetId: list.id, action: "CATALOG_PRICE_LIST_APPROVED" },
    });
    expect(audit?.actorId).toBe(
      (await db.user.findUniqueOrThrow({ where: { email: "admin2@example.test" } })).id,
    );

    await approveRecipe(product.createdRecipeIds[0]);
  });

  it("AT-12 refuses to activate while a size has no price", async () => {
    const product = await detail(ts07);
    const readiness = await request(app)
      .get(api(`/products/${ts07}/readiness`))
      .set(as.pos)
      .expect(200);
    expect(readiness.body.data.problems).toEqual(
      expect.arrayContaining([
        {
          code: "VARIANT_PRICE_MISSING",
          variantId: variants["TS07-L"] ?? product.variants[1].id,
          sku: "TS07-L",
        },
      ]),
    );
    const response = await request(app)
      .post(api(`/products/${ts07}/activate`))
      .set(as.admin)
      .send({ lockVersion: product.lockVersion })
      .expect(409);
    expect(response.body.error.code).toBe("CA_PRODUCT_NOT_READY");
    expect(response.body.error.details.problems).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: "VARIANT_PRICE_MISSING", sku: "TS07-L" }),
      ]),
    );
  });

  it("AT-07 activates a product that keeps only size M and shows it on the menu", async () => {
    let product = await detail(ts07);
    const sizeL = product.variants.find((v: { sku: string }) => v.sku === "TS07-L");
    await request(app)
      .patch(api(`/variants/${sizeL.id as string}`))
      .set(as.admin)
      .send({ isActive: false })
      .expect(200);
    product = await detail(ts07);
    expect(product.readiness).toEqual({ isReady: true, problems: [] });
    const activated = await request(app)
      .post(api(`/products/${ts07}/activate`))
      .set(as.admin)
      .send({ lockVersion: product.lockVersion })
      .expect(200);
    expect(activated.body.data.status).toBe("ACTIVE");
    await request(app)
      .post(api(`/products/${ts07}/activate`))
      .set(as.admin)
      .send({ lockVersion: activated.body.data.lockVersion })
      .expect(409);
    expect(
      await db.auditLog.count({ where: { targetId: ts07, action: "CATALOG_PRODUCT_ACTIVATED" } }),
    ).toBe(1);

    await db.category.update({ where: { id: testCategoryId }, data: { isActive: true } });
    const menu = await request(app)
      .get(api(`/menu?branchId=${branches.CN03 as string}`))
      .expect(200);
    const onMenu = menu.body.data.products.find((p: { code: string }) => p.code === "TS07");
    expect(onMenu.isAvailable).toBe(true);
    expect(
      onMenu.variants.map((v: { sku: string; priceVnd: number }) => [v.sku, v.priceVnd]),
    ).toEqual([["TS07-M", 42000]]);

    const sizeM = product.variants.find((v: { sku: string }) => v.sku === "TS07-M");
    const lastSize = await request(app)
      .patch(api(`/variants/${sizeM.id as string}`))
      .set(as.admin)
      .send({ isActive: false })
      .expect(409);
    expect(lastSize.body.error.code).toBe("CA_INVALID_STATE");
  });

  it("AT-17 rejects stale lockVersion", async () => {
    const product = await detail(ts07);
    const first = await request(app)
      .patch(api(`/products/${ts07}`))
      .set(as.admin)
      .send({ lockVersion: product.lockVersion, description: "Mới" })
      .expect(200);
    expect(first.body.data.lockVersion).toBe(product.lockVersion + 1);
    const stale = await request(app)
      .patch(api(`/products/${ts07}`))
      .set(as.admin)
      .send({ lockVersion: product.lockVersion, name: "Cũ" })
      .expect(409);
    expect(stale.body.error.code).toBe("CA_VERSION_CONFLICT");
  });

  it("R11 keeps an ACTIVE product ready when replacing its options", async () => {
    const product = await detail(ts07);
    const golden = await request(app)
      .put(api(`/products/${ts07}/options`))
      .set(as.admin)
      .send({
        lockVersion: product.lockVersion,
        optionGroups: [
          ...drinkOptions().slice(0, 2),
          {
            optionGroupId: groups.TOPPING,
            isRequired: false,
            minSelect: 0,
            maxSelect: 2,
            values: [{ optionValueId: values["TOPPING:GOLDEN_PEARL"] }],
          },
        ],
      })
      .expect(200);
    expect(golden.body.data.optionGroups[2].values[0]).toMatchObject({
      code: "GOLDEN_PEARL",
      currentPriceVnd: 5000,
    });
    const extra = await request(app).get(api("/option-groups")).set(as.admin).expect(200);
    const extraGroup = extra.body.data.find((g: { code: string }) => g.code === "EXTRA_TEST");
    const unpriced = await request(app)
      .put(api(`/products/${ts07}/options`))
      .set(as.admin)
      .send({
        lockVersion: golden.body.data.lockVersion,
        optionGroups: [
          {
            optionGroupId: extraGroup.id,
            isRequired: false,
            minSelect: 0,
            maxSelect: null,
            values: [{ optionValueId: extraGroup.values[0].id }],
          },
        ],
      })
      .expect(409);
    expect(unpriced.body.error.code).toBe("CA_PRODUCT_NOT_READY");
  });

  it("AT-25 uploads, replaces and deletes the product image", async () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
    const first = await request(app)
      .put(api(`/products/${ts07}/image`))
      .set(as.admin)
      .set("Content-Type", "image/png")
      .send(png)
      .expect(200);
    expect(first.body.data.imageUrl).toBe(`https://img.test/${uploads[0] as string}`);
    const second = await request(app)
      .put(api(`/products/${ts07}/image`))
      .set(as.admin)
      .set("Content-Type", "image/png")
      .send(png)
      .expect(200);
    expect(second.body.data.lockVersion).toBe(first.body.data.lockVersion + 1);
    expect(deletions).toEqual([uploads[0]]);
    const gif = await request(app)
      .put(api(`/products/${ts07}/image`))
      .set(as.admin)
      .set("Content-Type", "image/gif")
      .send(Buffer.from("GIF89a"))
      .expect(422);
    expect(gif.body.error.code).toBe("CA_IMAGE_INVALID");
    await request(app)
      .delete(api(`/products/${ts07}/image`))
      .set(as.admin)
      .expect(204);
    expect(deletions).toEqual([uploads[0], uploads[1]]);
    expect((await detail(ts07)).imageUrl).toBeNull();
  });

  it("AT-22 deletes only unused DRAFT products", async () => {
    const create = (code: string, extra: Record<string, unknown> = {}) =>
      request(app)
        .post(api("/products"))
        .set(as.admin)
        .send({ code, name: code, type: "FOOD", categoryId: testCategoryId, ...extra })
        .expect(201);
    const used = (
      await create("FD08", {
        initialPrices: {
          effectiveFrom: "2026-12-20T10:00:00+07:00",
          variants: [{ sizeCode: "ONE", priceVnd: 25000 }],
        },
      })
    ).body.data;
    expect(used.variants.map((v: { sku: string }) => v.sku)).toEqual(["FD08-ONE"]);
    await request(app)
      .post(api(`/price-lists/${used.createdPriceListId as string}/submit`))
      .set(as.admin)
      .send({ lockVersion: 0 })
      .expect(200);
    await request(app)
      .post(api(`/price-lists/${used.createdPriceListId as string}/approve`))
      .set(as.admin2)
      .send({})
      .expect(200);
    const blocked = await request(app)
      .delete(api(`/products/${used.id as string}`))
      .set(as.admin)
      .expect(409);
    expect(blocked.body.error).toMatchObject({
      code: "CA_IN_USE",
      details: { references: ["PRICE_LIST"] },
    });

    const unused = (
      await create("FD09", {
        initialPrices: {
          effectiveFrom: "2026-12-21T00:00:00+07:00",
          variants: [{ sizeCode: "ONE", priceVnd: 1000 }],
        },
      })
    ).body.data;
    await request(app)
      .delete(api(`/products/${unused.id as string}`))
      .set(as.admin)
      .expect(204);
    await request(app)
      .get(api(`/products/${unused.id as string}`))
      .set(as.admin)
      .expect(404);
    // The draft list survives without the deleted product's line.
    const draft = await request(app)
      .get(api(`/price-lists/${unused.createdPriceListId as string}`))
      .set(as.admin)
      .expect(200);
    expect(draft.body.data.items).toEqual([]);
    await request(app)
      .delete(api(`/products/${products.TS01 as string}`))
      .set(as.admin)
      .expect(409);
  });

  it("R12 validates combo components and options", async () => {
    const combo = await request(app)
      .post(api("/products"))
      .set(as.admin)
      .send({
        code: "CB09",
        name: "Combo test",
        type: "COMBO",
        categoryId: testCategoryId,
        comboItems: [{ componentVariantId: variants["TS01-M"], quantity: 2 }],
      })
      .expect(201);
    expect(combo.body.data.comboItems).toEqual([
      {
        variantId: variants["TS01-M"],
        sku: "TS01-M",
        productName: "Trà sữa trân châu",
        quantity: 2,
      },
    ]);
    const nested = await request(app)
      .put(api(`/products/${combo.body.data.id as string}/combo-items`))
      .set(as.admin)
      .send({ lockVersion: 0, items: [{ componentVariantId: variants["CB01-ONE"], quantity: 1 }] })
      .expect(422);
    expect(nested.body.error.code).toBe("CA_COMBO_INVALID");
    const topping = await request(app)
      .put(api(`/products/${combo.body.data.id as string}/options`))
      .set(as.admin)
      .send({ lockVersion: 0, optionGroups: [drinkOptions()[2]] })
      .expect(422);
    expect(topping.body.error.code).toBe("CA_OPTION_CONFIG_INVALID");
  });

  it("AT-18 deactivating a component hides it and makes its combos unavailable", async () => {
    const ts01 = await detail(products.TS01 as string);
    const off = await request(app)
      .post(api(`/products/${ts01.id as string}/deactivate`))
      .set(as.admin)
      .send({ lockVersion: ts01.lockVersion, reason: "Tạm ngừng" })
      .expect(200);
    const menu = await request(app)
      .get(api(`/menu?branchId=${branches.CN03 as string}`))
      .expect(200);
    const codes = menu.body.data.products.map((p: { code: string }) => p.code);
    expect(codes).not.toContain("TS01");
    expect(menu.body.data.products.find((p: { code: string }) => p.code === "CB01")).toMatchObject({
      isAvailable: false,
      unavailableReason: "COMPONENT_UNAVAILABLE",
    });
    await request(app)
      .post(api(`/products/${ts01.id as string}/activate`))
      .set(as.admin)
      .send({ lockVersion: off.body.data.lockVersion })
      .expect(200);
  });
});

describe("price lists", () => {
  it("AT-19/AT-21 rejects unsupported scopes and sugar price lines", async () => {
    const scope = await request(app)
      .post(api("/price-lists"))
      .set(as.admin)
      .send({ name: "CN01", effectiveFrom: "2026-12-21T00:00:00+07:00", branchId: branches.CN01 })
      .expect(422);
    expect(scope.body.error.code).toBe("CA_PRICE_SCOPE_NOT_SUPPORTED");
    const sugar = await request(app)
      .post(api("/price-lists"))
      .set(as.admin)
      .send({
        name: "Sai",
        effectiveFrom: "2026-12-21T00:00:00+07:00",
        items: [{ optionValueId: values["SUGAR:50"], priceVnd: 1000 }],
      })
      .expect(422);
    expect(sugar.body.error.code).toBe("CA_PRICE_TARGET_INVALID");
  });

  it("runs the draft → pending → rejected workflow", async () => {
    const created = await request(app)
      .post(api("/price-lists"))
      .set(as.admin)
      .send({ name: "Rỗng", effectiveFrom: "2026-12-21T00:00:00+07:00" })
      .expect(201);
    const id = created.body.data.id as string;
    expect(created.body.data.code).toMatch(/^PL-2026-\d{4}$/);
    const empty = await request(app)
      .post(api(`/price-lists/${id}/submit`))
      .set(as.admin)
      .send({ lockVersion: 0 })
      .expect(422);
    expect(empty.body.error.code).toBe("CA_PRICE_LIST_EMPTY");
    const updated = await request(app)
      .patch(api(`/price-lists/${id}`))
      .set(as.admin)
      .send({ lockVersion: 0, items: [{ variantId: variants["TS02-M"], priceVnd: 40000 }] })
      .expect(200);
    expect(updated.body.data.items[0]).toMatchObject({
      sku: "TS02-M",
      priceVnd: 40000,
      currentPriceVnd: expect.any(Number),
    });
    await request(app)
      .post(api(`/price-lists/${id}/submit`))
      .set(as.admin)
      .send({ lockVersion: 1 })
      .expect(200);
    const withdrawn = await request(app)
      .post(api(`/price-lists/${id}/withdraw`))
      .set(as.admin)
      .send({ lockVersion: 2 })
      .expect(200);
    expect(withdrawn.body.data.status).toBe("DRAFT");
    await request(app)
      .post(api(`/price-lists/${id}/submit`))
      .set(as.admin)
      .send({ lockVersion: 3 })
      .expect(200);
    await request(app)
      .post(api(`/price-lists/${id}/reject`))
      .set(as.admin2)
      .send({})
      .expect(422);
    const rejected = await request(app)
      .post(api(`/price-lists/${id}/reject`))
      .set(as.admin2)
      .send({ note: "Giá chưa hợp lý" })
      .expect(200);
    expect(rejected.body.data).toMatchObject({ status: "REJECTED", reviewNote: "Giá chưa hợp lý" });
    const locked = await request(app)
      .patch(api(`/price-lists/${id}`))
      .set(as.admin)
      .send({ lockVersion: 5, name: "x" })
      .expect(409);
    expect(locked.body.error.code).toBe("CA_INVALID_STATE");
    const copy = await request(app)
      .post(api("/price-lists"))
      .set(as.admin)
      .send({
        name: "Bản sao",
        effectiveFrom: "2026-12-22T00:00:00+07:00",
        copyFromPriceListId: id,
      })
      .expect(201);
    expect(copy.body.data.items).toHaveLength(1);
    const current = await request(app)
      .post(api("/price-lists"))
      .set(as.admin)
      .send({
        name: "Từ giá hiện tại",
        effectiveFrom: "2026-12-22T00:00:00+07:00",
        copyFromCurrent: true,
      })
      .expect(201);
    expect(current.body.data.items.length).toBeGreaterThan(20);
    await request(app)
      .delete(api(`/price-lists/${current.body.data.id as string}`))
      .set(as.admin)
      .expect(204);
    const lists = await request(app)
      .get(api("/price-lists?status=REJECTED"))
      .set(as.pos)
      .expect(200);
    expect(lists.body.data.map((l: { id: string }) => l.id)).toContain(id);
  });

  it("AT-09 applies a per-product topping override", async () => {
    await approvedPriceList({
      name: "Giá riêng TS03",
      effectiveFrom: "2026-12-20T10:00:00+07:00",
      items: [
        { optionValueId: values["TOPPING:BLACK_PEARL"], productId: products.TS03, priceVnd: 7000 },
      ],
    });
    const response = await quote(branches.CN03 as string, [
      {
        variantId: variants["TS03-M"],
        quantity: 1,
        options: [{ optionValueId: values["TOPPING:BLACK_PEARL"] }],
      },
      {
        variantId: variants["TS01-M"],
        quantity: 1,
        options: [{ optionValueId: values["TOPPING:BLACK_PEARL"] }],
      },
    ]).expect(200);
    expect(response.body.data.lines.map((l: { lineTotalVnd: number }) => l.lineTotalVnd)).toEqual([
      52000, 44000,
    ]);
    const prices = await request(app)
      .get(api(`/prices?productId=${products.TS03 as string}`))
      .set(as.pos)
      .expect(200);
    expect(
      prices.body.data.options.find((o: { code: string }) => o.code === "BLACK_PEARL"),
    ).toMatchObject({ priceVnd: 7000, source: "OVERRIDE" });
  });

  it("AT-08 switches to a future price at its effective time", async () => {
    const tomorrow = new Date(START.getTime() + DAY);
    const futureList = await approvedPriceList({
      name: "Tăng giá TS01-M",
      effectiveFrom: tomorrow.toISOString(),
      items: [{ variantId: variants["TS01-M"], priceVnd: 41000 }],
    });
    const line = {
      variantId: variants["TS01-M"],
      quantity: 1,
      options: [],
      clientUnitPriceVnd: 39000,
    };
    const today = await quote(branches.CN03 as string, [line]).expect(200);
    expect(today.body.data.lines[0]).toMatchObject({ lineTotalVnd: 39000, priceChanged: false });
    now = tomorrow;
    try {
      const later = await quote(branches.CN03 as string, [line]).expect(200);
      expect(later.body.data.lines[0]).toMatchObject({ lineTotalVnd: 41000, priceChanged: true });
      expect(later.body.data.lines[0].errors[0].code).toBe("CA_PRICE_CHANGED");
    } finally {
      now = START;
      // The shared test database outlives this file. Do not let its future price
      // become today's chain price for later promotion/order test suites.
      await db.priceListItem.deleteMany({ where: { priceListId: futureList.id } });
      await db.priceList.delete({ where: { id: futureList.id } });
    }
  });
});

describe("recipes", () => {
  it("AT-11 approving a new version supersedes the previous one", async () => {
    const v1 = await db.recipe.findUniqueOrThrow({ where: { code: "RC-TS01-M-V1" } });
    const draft = await request(app)
      .post(api("/recipes"))
      .set(as.admin)
      .send({ fromRecipeId: v1.id, changeReason: "Giảm đường" })
      .expect(201);
    expect(draft.body.data).toMatchObject({
      code: "RC-TS01-M-V2",
      versionNo: 2,
      status: "DRAFT",
      sku: "TS01-M",
    });
    const edited = await request(app)
      .patch(api(`/recipes/${draft.body.data.id as string}`))
      .set(as.admin)
      .send({ lockVersion: 0, steps: ["Bước mới."] })
      .expect(200);
    expect(edited.body.data.steps).toEqual([{ stepNo: 1, instruction: "Bước mới." }]);
    const approved = await approveRecipe(draft.body.data.id);
    expect(approved.supersededRecipeId).toBe(v1.id);
    expect(approved.recipe.status).toBe("APPROVED");
    expect((await db.recipe.findUniqueOrThrow({ where: { id: v1.id } })).status).toBe("SUPERSEDED");
    await expect(
      db.recipe.create({
        data: {
          code: "RC-TS01-M-SQL",
          targetType: "VARIANT",
          variantId: variants["TS01-M"] as string,
          versionNo: 99,
          yieldQuantity: "1",
          status: "APPROVED",
          changeReason: "SQL",
          createdById: v1.createdById,
        },
      }),
    ).rejects.toThrow();
    const kitchen = await request(app)
      .post(api("/requirements"))
      .set(as.pos)
      .send({ lines: [{ variantId: variants["TS01-M"], quantity: 2, options: [] }] })
      .expect(200);
    expect(kitchen.body.data.lines[0].recipeIds).toContain(draft.body.data.id);
    expect(kitchen.body.data.lines[0].steps).toEqual(["Bước mới."]);
    await request(app)
      .post(api("/requirements"))
      .set(as.warehouse)
      .send({ lines: [{ variantId: variants["TS01-M"], quantity: 1, options: [] }] })
      .expect(200);
  });

  it("M05 estimates a size's cost from PASS lots and reports missing prices", async () => {
    const recipe = await db.recipe.findFirstOrThrow({
      where: { targetType: "VARIANT", status: "APPROVED", items: { some: {} } },
      include: { items: { orderBy: { sortOrder: "asc" } } },
    });
    const [first, ...rest] = recipe.items;
    if (!first) throw new Error("Expected recipe items.");
    const warehouse = await db.warehouse.findFirstOrThrow();
    const lot = (itemId: string, code: string, quantity: string, unitCost: string, quality: "PASS" | "QUARANTINE" = "PASS") =>
      db.inventoryLot.create({
        data: {
          code,
          inventoryItemId: itemId,
          warehouseId: warehouse.id,
          quantity,
          unitCost,
          quality,
        },
      });
    // Average of the usable lots: (10×100 + 30×200) / 40 = 175 per unit; QUARANTINE lots never count.
    await lot(first.inventoryItemId, "M05-A", "10", "100");
    await lot(first.inventoryItemId, "M05-B", "30", "200");
    await lot(first.inventoryItemId, "M05-C", "50", "9999", "QUARANTINE");
    const read = async () =>
      (
        await request(app)
          .get(api(`/recipes/${recipe.id}`))
          .set(as.manager)
          .expect(200)
      ).body.data.cost;

    const firstLine = { inventoryItemId: first.inventoryItemId, unitCostVnd: 175 };
    if (rest.length) {
      const partial = await read();
      expect(partial).toMatchObject({ basis: "AVERAGE_PASS_LOT", totalVnd: null, perYieldUnitVnd: null });
      expect(partial.lines[0]).toMatchObject(firstLine);
      expect(partial.missingItems.map((m: { inventoryItemId: string }) => m.inventoryItemId)).toEqual(
        rest.map((item) => item.inventoryItemId),
      );
      for (const [index, item] of rest.entries())
        await lot(item.inventoryItemId, `M05-R${index}`, "5", "40");
    }
    const priced = await read();
    const expected =
      175 * Number(first.quantity) + rest.reduce((sum, item) => sum + 40 * Number(item.quantity), 0);
    expect(priced).toMatchObject({
      totalVnd: Math.round(expected),
      perYieldUnitVnd: Math.round(expected / Number(recipe.yieldQuantity)),
      missingItems: [],
    });
    expect(priced.lines[0]).toMatchObject({ ...firstLine, costVnd: Math.round(175 * Number(first.quantity)) });
    const list = await request(app)
      .get(api(`/recipes?status=APPROVED&pageSize=100`))
      .set(as.manager)
      .expect(200);
    expect(list.body.data.find((r: { id: string }) => r.id === recipe.id)).toMatchObject({
      estimatedCostVnd: Math.round(expected),
    });
    await db.inventoryLot.deleteMany({ where: { code: { startsWith: "M05-" } } });
  });

  it("validates recipe targets and content", async () => {
    const combo = await request(app)
      .post(api("/recipes"))
      .set(as.admin)
      .send({
        targetType: "VARIANT",
        variantId: variants["CB01-ONE"],
        changeReason: "x",
        items: [{ inventoryItemId: items["NL-001"], quantity: "1" }],
      })
      .expect(422);
    expect(combo.body.error.code).toBe("CA_RECIPE_TARGET_INVALID");
    const yieldTwo = await request(app)
      .post(api("/recipes"))
      .set(as.admin)
      .send({
        targetType: "VARIANT",
        variantId: variants["TS02-M"],
        yieldQuantity: "2",
        changeReason: "x",
        items: [{ inventoryItemId: items["NL-001"], quantity: "1" }],
      })
      .expect(422);
    expect(yieldTwo.body.error.code).toBe("CA_RECIPE_INVALID");
    const prepared = await request(app)
      .post(api("/recipes"))
      .set(as.admin)
      .send({
        targetType: "INVENTORY_ITEM",
        outputItemId: items["BTP-001"],
        yieldQuantity: "5000",
        changeReason: "Mẻ nhỏ",
        items: [{ inventoryItemId: items["NL-001"], quantity: "400.5" }],
      })
      .expect(201);
    expect(prepared.body.data).toMatchObject({
      code: "RC-BTP-001-V2",
      yieldQuantity: "5000.000",
      outputItemCode: "BTP-001",
    });
    expect(prepared.body.data.items[0].quantity).toBe("400.500");
    await request(app)
      .delete(api(`/recipes/${prepared.body.data.id as string}`))
      .set(as.admin)
      .expect(204);
    const list = await request(app)
      .get(api(`/recipes?productId=${products.TS01 as string}&status=APPROVED`))
      .set(as.pos)
      .expect(200);
    expect(list.body.data.map((r: { sku: string }) => r.sku).sort()).toEqual(["TS01-L", "TS01-M"]);
  });
});

describe("branch menu locks", () => {
  it("AT-13 keeps managers inside their branches", async () => {
    const response = await request(app)
      .post(api(`/branches/${branches.CN02 as string}/menu-locks`))
      .set(as.manager)
      .send({ optionValueId: values["TOPPING:BLACK_PEARL"], reason: "OUT_OF_STOCK" })
      .expect(403);
    expect(response.body.error.code).toBe("AUTH_FORBIDDEN");
    await request(app)
      .get(api(`/branches/${branches.CN02 as string}/menu-locks`))
      .set(as.manager)
      .expect(403);
  });

  it("AT-14 locks and releases a topping at one branch", async () => {
    const cn01 = branches.CN01 as string;
    const blackPearl = values["TOPPING:BLACK_PEARL"] as string;
    await request(app)
      .post(api(`/branches/${cn01}/menu-locks`))
      .set(as.manager)
      .send({ optionValueId: blackPearl, reason: "OTHER" })
      .expect(422);
    const lock = await request(app)
      .post(api(`/branches/${cn01}/menu-locks`))
      .set(as.manager)
      .send({ optionValueId: blackPearl, reason: "OUT_OF_STOCK", note: "Hết trân châu" })
      .expect(201);
    expect(lock.body.data.target).toMatchObject({
      type: "OPTION_VALUE",
      optionName: "Trân châu đen",
    });
    const again = await request(app)
      .post(api(`/branches/${cn01}/menu-locks`))
      .set(as.manager)
      .send({ optionValueId: blackPearl, reason: "OUT_OF_STOCK" })
      .expect(409);
    expect(again.body.error.code).toBe("CA_LOCK_ALREADY_ACTIVE");

    const menu = await request(app)
      .get(api(`/menu?branchId=${cn01}`))
      .expect(200);
    const ts01 = menu.body.data.products.find((p: { code: string }) => p.code === "TS01");
    const toppingGroup = ts01.optionGroups.find((g: { code: string }) => g.code === "TOPPING");
    expect(
      toppingGroup.values.find((v: { code: string }) => v.code === "BLACK_PEARL").isAvailable,
    ).toBe(false);
    const withPearl = {
      variantId: variants["TS01-M"],
      quantity: 1,
      options: [{ optionValueId: blackPearl }],
    };
    const blocked = await quote(cn01, [withPearl]).expect(200);
    expect(blocked.body.data.lines[0].errors.map((e: { code: string }) => e.code)).toContain(
      "CA_OPTION_UNAVAILABLE",
    );
    const pudding = await quote(cn01, [
      {
        variantId: variants["TS01-M"],
        quantity: 1,
        options: [{ optionValueId: values["TOPPING:EGG_PUDDING"] }],
      },
    ]).expect(200);
    expect(pudding.body.data.isValid).toBe(true);

    const active = await request(app)
      .get(api(`/branches/${cn01}/menu-locks?active=true`))
      .set(as.manager)
      .expect(200);
    expect(active.body.data.map((l: { id: string }) => l.id)).toContain(lock.body.data.id);
    const released = await request(app)
      .post(api(`/menu-locks/${lock.body.data.id as string}/release`))
      .set(as.manager)
      .send({ note: "Đã nhập hàng" })
      .expect(200);
    expect(released.body.data).toMatchObject({ isActive: false, releaseNote: "Đã nhập hàng" });
    expect((await quote(cn01, [withPearl]).expect(200)).body.data.isValid).toBe(true);
    const twice = await request(app)
      .post(api(`/menu-locks/${lock.body.data.id as string}/release`))
      .set(as.manager)
      .send({})
      .expect(409);
    expect(twice.body.error.code).toBe("CA_INVALID_STATE");
    expect(
      await db.auditLog.count({
        where: {
          targetId: lock.body.data.id,
          action: { in: ["CATALOG_MENU_LOCKED", "CATALOG_MENU_UNLOCKED"] },
        },
      }),
    ).toBe(2);
  });
});

describe("single owner: apply and guards on live products", () => {
  let ts09 = "";
  const owner = () => request(ownerApp);
  const applyList = async (id: string) => {
    const list = (
      await owner()
        .get(api(`/price-lists/${id}`))
        .set(as.admin)
        .expect(200)
    ).body.data;
    return owner()
      .post(api(`/price-lists/${id}/apply`))
      .set(as.admin)
      .send({ lockVersion: list.lockVersion, note: "Áp dụng" });
  };
  const applyRecipe = async (id: string) => {
    const recipe = (
      await owner()
        .get(api(`/recipes/${id}`))
        .set(as.admin)
        .expect(200)
    ).body.data;
    return owner()
      .post(api(`/recipes/${id}/apply`))
      .set(as.admin)
      .send({ lockVersion: recipe.lockVersion });
  };
  const recipeItems = () => [
    { inventoryItemId: items["BTP-001"], quantity: "150" },
    { inventoryItemId: items["BTP-005"], quantity: "25", scaleBy: "SUGAR_LEVEL" },
  ];

  it("apply is refused while separate approvers are required", async () => {
    const created = await request(app)
      .post(api("/price-lists"))
      .set(as.admin)
      .send({
        name: "Thử áp dụng",
        effectiveFrom: "2026-12-20T00:00:00+07:00",
        items: [{ variantId: variants["TS01-M"], priceVnd: 39000 }],
      })
      .expect(201);
    const { id, lockVersion } = created.body.data;
    const response = await request(app)
      .post(api(`/price-lists/${id as string}/apply`))
      .set(as.admin)
      .send({ lockVersion })
      .expect(403);
    expect(response.body.error.code).toBe("CA_SELF_APPROVAL_FORBIDDEN");
    await request(app)
      .post(api(`/price-lists/${id as string}/apply`))
      .set(as.manager)
      .send({ lockVersion })
      .expect(403);
    await request(app)
      .delete(api(`/price-lists/${id as string}`))
      .set(as.admin)
      .expect(204);
  });

  it("creates, applies and activates a product without the submit/approve round trip", async () => {
    const product = (
      await owner()
        .post(api("/products"))
        .set(as.admin)
        .send({
          code: "TS09",
          name: "Trà sữa mè đen",
          type: "DRINK",
          categoryId: testCategoryId,
          variants: [{ sizeCode: "M" }],
          optionGroups: drinkOptions(),
          initialPrices: {
            effectiveFrom: "2026-12-20T00:00:00+07:00",
            variants: [{ sizeCode: "M", priceVnd: 41000 }],
          },
          initialRecipes: [{ sizeCode: "M", items: recipeItems(), steps: ["Pha."] }],
        })
        .expect(201)
    ).body.data;
    ts09 = product.id;

    const applied = await applyList(product.createdPriceListId);
    expect(applied.status).toBe(200);
    const list = applied.body.data;
    expect(list).toMatchObject({ status: "APPROVED", reviewNote: "Áp dụng" });
    const audit = await db.auditLog.findFirst({
      where: { targetId: list.id, action: "CATALOG_PRICE_LIST_APPROVED" },
    });
    expect(audit?.details).toMatchObject({ direct: true });
    // Applying twice is a state error: the list is no longer a draft.
    expect((await applyList(list.id)).status).toBe(409);

    const recipe = (await applyRecipe(product.createdRecipeIds[0])).body.data;
    expect(recipe.recipe.status).toBe("APPROVED");
    expect(recipe.supersededRecipeId).toBeNull();

    const fresh = await detail(ts09);
    await owner()
      .post(api(`/products/${ts09}/activate`))
      .set(as.admin)
      .send({ lockVersion: fresh.lockVersion })
      .expect(200);
  });

  it("a size added to an ACTIVE product starts unused and is enabled only when ready", async () => {
    const added = (
      await owner()
        .post(api(`/products/${ts09}/variants`))
        .set(as.admin)
        .send({ sizeCode: "L" })
        .expect(201)
    ).body.data;
    const sizeL = added.variants.find((v: { sku: string }) => v.sku === "TS09-L");
    expect(sizeL.isActive).toBe(false);
    expect(added.status).toBe("ACTIVE");

    const blocked = await owner()
      .patch(api(`/variants/${sizeL.id as string}`))
      .set(as.admin)
      .send({ isActive: true })
      .expect(409);
    expect(blocked.body.error.code).toBe("CA_PRODUCT_NOT_READY");
    expect(blocked.body.error.details.problems.map((p: { code: string }) => p.code).sort()).toEqual(
      ["VARIANT_PRICE_MISSING", "VARIANT_RECIPE_MISSING"],
    );

    const priced = await owner()
      .post(api("/price-lists"))
      .set(as.admin)
      .send({
        name: "Giá TS09-L",
        effectiveFrom: "2026-12-20T00:00:00+07:00",
        items: [{ variantId: sizeL.id, priceVnd: 47000 }],
      })
      .expect(201);
    expect((await applyList(priced.body.data.id)).status).toBe(200);
    const recipe = await owner()
      .post(api("/recipes"))
      .set(as.admin)
      .send({
        targetType: "VARIANT",
        variantId: sizeL.id,
        yieldQuantity: "1",
        changeReason: "Size L",
        items: recipeItems(),
        steps: ["Pha."],
      })
      .expect(201);
    expect((await applyRecipe(recipe.body.data.id)).status).toBe(200);

    await owner()
      .patch(api(`/variants/${sizeL.id as string}`))
      .set(as.admin)
      .send({ isActive: true })
      .expect(200);
  });

  it("refuses to turn off an option that live products depend on", async () => {
    const value = await owner()
      .patch(api(`/option-values/${values["ICE:NORMAL"]}`))
      .set(as.admin)
      .send({ isActive: false })
      .expect(409);
    expect(value.body.error.code).toBe("CA_OPTION_IN_USE");
    expect(value.body.error.details.products).toEqual(expect.arrayContaining(["TS01", "TS09"]));
    const group = await owner()
      .patch(api(`/option-groups/${groups.SUGAR}`))
      .set(as.admin)
      .send({ isActive: false })
      .expect(409);
    expect(group.body.error.code).toBe("CA_OPTION_IN_USE");
  });

  it("audits a change of recipe factor", async () => {
    const group = (
      await owner()
        .post(api("/option-groups"))
        .set(as.admin)
        .send({
          code: "SUGAR_AUDIT",
          name: "Đường thử",
          kind: "SUGAR_LEVEL",
          selectionMode: "SINGLE",
        })
        .expect(201)
    ).body.data;
    createdGroupIds.push(group.id);
    const created = (
      await owner()
        .post(api(`/option-groups/${group.id as string}/values`))
        .set(as.admin)
        .send({ code: "50", name: "50%", recipeFactor: "0.5" })
        .expect(201)
    ).body.data;
    const valueId = created.values[0].id as string;
    await owner()
      .patch(api(`/option-values/${valueId}`))
      .set(as.admin)
      .send({ recipeFactor: "0.500" })
      .expect(200);
    expect(await db.auditLog.count({ where: { targetId: valueId } })).toBe(0);
    await owner()
      .patch(api(`/option-values/${valueId}`))
      .set(as.admin)
      .send({ recipeFactor: "0.6" })
      .expect(200);
    const audit = await db.auditLog.findFirst({
      where: { targetId: valueId, action: "CATALOG_OPTION_FACTOR_CHANGED" },
    });
    expect(audit?.details).toEqual({ from: "0.500", to: "0.6" });
  });
});
