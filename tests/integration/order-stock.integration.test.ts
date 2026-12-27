import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import pino from "pino";
import { randomUUID } from "node:crypto";
import { createApp } from "../../src/app.js";
import { loadConfig } from "../../src/config/env.js";
import { createContainer } from "../../src/bootstrap/container.js";
import { createPrismaClient } from "../../src/shared/infrastructure/database/prisma-client.js";

// OR-3 stock issue on completion (doc/modules/order/07-stock-and-invoices.md §2). Branch STA,
// its warehouse and lots belong to this file only. TS01-M uses BTP-001 150 per cup.
const runtimeUrl = process.env.TEST_DATABASE_URL;
const adminUrl = process.env.TEST_ADMIN_DATABASE_URL;
if (!runtimeUrl || !adminUrl)
  throw new Error("Run npm run test:integration to create an isolated PostgreSQL instance.");
const runtime = createPrismaClient(runtimeUrl, 10);
const db = createPrismaClient(adminUrl);
const browser = { Origin: "http://localhost:1800", "X-Requested-With": "MilktyWay" };
const PASSWORD = "Test-password-2026!";
const config = loadConfig({
  NODE_ENV: "test",
  DATABASE_URL: runtimeUrl,
  ACCESS_TOKEN_SECRET: "k".repeat(64),
  OTP_HMAC_SECRET: "l".repeat(64),
  OTP_PROVIDER: "development",
});

let app: ReturnType<typeof createApp>;
let container: Awaited<ReturnType<typeof createContainer>>;
let mgr: Record<string, string> = {};
let branchId = "";
let warehouseId = "";
let teaBase = "";
const lot: Record<"soon" | "later" | "expired" | "locked", string> = {} as never;
let variant = { id: "", productId: "", code: "", name: "", price: 0 };
const api = (path: string) => `/api/v1${path}`;

async function deliveringOrder(key: string, cups: number) {
  const subtotal = variant.price * cups;
  const order = await db.order.create({
    data: {
      code: `ST-${key}`,
      queueNumber: 9800 + Number(key.slice(1)),
      businessDate: new Date(new Date().toISOString().slice(0, 10) + "T00:00:00.000Z"),
      branchId,
      channel: "ONLINE",
      status: "DELIVERING",
      paymentMethod: "COD",
      paymentStatus: "PAID",
      recipientName: "Khách kho",
      recipientPhone: "0966000001",
      deliveryAddress: "5 Hai Bà Trưng, Quận 1",
      subtotalVnd: subtotal,
      totalVnd: subtotal,
      idempotencyKey: `st-${randomUUID()}`,
      requestHash: "st",
      items: {
        create: [
          {
            lineNo: 1,
            variantId: variant.id,
            productId: variant.productId,
            productCode: variant.code,
            productName: variant.name,
            productType: "DRINK",
            sku: "TS01-M",
            sizeCode: "M",
            quantity: cups,
            basePriceVnd: variant.price,
            unitPriceVnd: variant.price,
            lineTotalVnd: subtotal,
            discountVnd: 0,
          },
        ],
      },
    },
  });
  return order.id;
}
const complete = (orderId: string) =>
  request(app)
    .post(api(`/orders/${orderId}/progress`))
    .set(mgr)
    .send({ action: "COMPLETE", expectedStatus: "DELIVERING" })
    .expect(200);

beforeAll(async () => {
  container = await createContainer(config, runtime);
  app = createApp({
    config,
    service: container.service,
    branchService: container.branchService,
    catalogService: container.catalogService,
    orderService: container.orderService,
    promotionService: container.promotionService,
    reportServices: container.reportServices,
    operationsService: container.operationsService,
    inventoryService: container.inventoryService,
    paymentService: container.paymentService,
    logger: pino({ enabled: false }),
    ready: async () => {},
  });
  await db.rateLimitBucket.deleteMany();
  branchId = (await db.branch.create({ data: { code: "STA", name: "Chi nhánh kho" } })).id;
  warehouseId = (
    await db.warehouse.create({
      data: { code: "WH-STA", name: "Kho quầy STA", branchId, kind: "KITCHEN" },
    })
  ).id;
  const passwordHash = await container.passwords.hash(PASSWORD);
  await db.user.create({
    data: {
      employeeCode: "ST-MGR",
      fullName: "ST-MGR",
      email: "st-mgr@example.test",
      passwordHash,
      role: "BRANCH_MANAGER",
      assignments: { create: { branchId, startedAt: new Date(Date.now() - 86_400_000) } },
    },
  });
  const login = await request(app)
    .post(api("/auth/login"))
    .set(browser)
    .send({ email: "st-mgr@example.test", password: PASSWORD })
    .expect(200);
  mgr = { ...browser, Authorization: `Bearer ${login.body.data.accessToken as string}` };

  const v = await db.productVariant.findUniqueOrThrow({
    where: { sku: "TS01-M" },
    include: { product: true },
  });
  const price = await db.priceListItem.findFirst({ where: { variantId: v.id } });
  variant = {
    id: v.id,
    productId: v.productId,
    code: v.product.code,
    name: v.product.name,
    price: price?.priceVnd ?? 39000,
  };
  const recipe = await db.recipe.findUniqueOrThrow({
    where: { code: "RC-TS01-M-V1" },
    include: { items: { include: { inventoryItem: true } } },
  });
  teaBase = recipe.items.find((i) => i.inventoryItem.code === "BTP-001")?.inventoryItemId ?? "";
  const newLot = (
    itemId: string,
    code: string,
    quantity: string,
    unitCost: string,
    extra: Record<string, unknown> = {},
  ) =>
    db.inventoryLot.create({
      data: {
        code,
        inventoryItemId: itemId,
        warehouseId,
        quantity,
        unitCost,
        quality: "PASS",
        ...extra,
      },
    });
  lot.later = (
    await newLot(teaBase, "ST-LATER", "1000", "10", { expiryDate: new Date("2099-06-01") })
  ).id;
  lot.soon = (
    await newLot(teaBase, "ST-SOON", "200", "20", { expiryDate: new Date("2099-01-15") })
  ).id;
  lot.expired = (
    await newLot(teaBase, "ST-OLD", "1000", "1", { expiryDate: new Date("2020-01-01") })
  ).id;
  lot.locked = (
    await newLot(teaBase, "ST-LOCK", "1000", "1", {
      isLocked: true,
      expiryDate: new Date("2098-01-01"),
    })
  ).id;
  // Plenty of every other ingredient, at 1 VND per base unit.
  for (const item of recipe.items)
    if (item.inventoryItemId !== teaBase)
      await newLot(item.inventoryItemId, `ST-${item.inventoryItem.code}`, "100000", "1");
});

afterAll(async () => {
  await runtime.$disconnect();
  await db.$disconnect();
});

describe("OR-3 stock issue on completion", () => {
  it("AT-ST-01 issues the recipe FEFO from the branch lots and records the real cost", async () => {
    const orderId = await deliveringOrder("O1", 2);
    await complete(orderId);
    const movements = await db.inventoryMovement.findMany({
      where: { referenceId: orderId },
      include: { lot: { select: { code: true, unitCost: true } } },
    });
    const tea = movements.filter((m) => [lot.soon, lot.later].includes(m.lotId));
    expect(tea.map((m) => [m.lot.code, m.quantity.toString(), m.kind]).sort()).toEqual([
      ["ST-LATER", "-100", "USE"],
      ["ST-SOON", "-200", "USE"],
    ]);
    expect(movements.some((m) => [lot.expired, lot.locked].includes(m.lotId))).toBe(false);
    const soon = await db.inventoryLot.findUniqueOrThrow({ where: { id: lot.soon } });
    expect(soon.quantity.toString()).toBe("0");
    const cost = Math.round(
      movements.reduce((sum, m) => sum - Number(m.quantity) * Number(m.lot.unitCost), 0),
    );
    const order = await db.order.findUniqueOrThrow({ where: { id: orderId } });
    expect(order.status).toBe("COMPLETED");
    expect(order.costOfGoodsVnd).toBe(cost);
    expect(cost).toBeGreaterThan(200 * 20 + 100 * 10);
  });

  it("AT-ST-02 completes the order and reports a shortage when stock runs out", async () => {
    const orderId = await deliveringOrder("O2", 10);
    await complete(orderId);
    const later = await db.inventoryLot.findUniqueOrThrow({ where: { id: lot.later } });
    expect(later.quantity.toString()).toBe("0");
    const shortage = await db.inventoryShortage.findFirstOrThrow({
      where: { branchId, inventoryItemId: teaBase },
    });
    expect(shortage).toMatchObject({ status: "OPEN", priority: "URGENT" });
    expect(shortage.quantityNeeded?.toString()).toBe("600");
    expect(shortage.reason).toContain("ST-O2");
    const order = await db.order.findUniqueOrThrow({ where: { id: orderId } });
    expect(order.status).toBe("COMPLETED");
    expect(order.costOfGoodsVnd).toBeNull();
  });
  it("posts the refund and approved stock in one transaction and replays each once", async () => {
    const orderId = await deliveringOrder("O3", 1);
    const order = await db.order.update({
      where: { id: orderId },
      data: { paymentMethod: "BANK_TRANSFER" },
    });
    const payment = await db.payment.create({
      data: {
        orderId,
        method: "BANK_TRANSFER",
        status: "SUCCEEDED",
        amountVnd: order.totalVnd,
        completedAt: new Date(),
      },
    });
    await complete(orderId);
    const issued = await db.inventoryMovement.findFirstOrThrow({
      where: { referenceId: orderId, kind: "USE" },
    });
    const before = await db.inventoryLot.findUniqueOrThrow({ where: { id: issued.lotId } });
    const context = await container.service.authenticate(mgr.Authorization?.slice(7) ?? "");
    const refund = {
      returnId: randomUUID(),
      reason: "Approved return",
      amountVnd: 100,
      items: [{ lotId: issued.lotId, quantity: "0.001" }],
    };
    const settle = () =>
      container.paymentService.settleCustomerReturn({ context }, payment.id, refund);
    const results = await Promise.all([settle(), settle()]);
    expect(results.map((result) => result.created).sort()).toEqual([false, true]);
    await expect(
      container.paymentService.settleCustomerReturn({ context }, payment.id, {
        ...refund,
        returnId: randomUUID(),
        items: [{ lotId: issued.lotId, quantity: "999999999" }],
      }),
    ).rejects.toMatchObject({ code: "IN_RETURN_POSTING_QUANTITY" });
    expect(await db.refund.count({ where: { paymentId: payment.id } })).toBe(1);
    expect(await db.inventoryMovement.count({ where: { referenceId: refund.returnId } })).toBe(1);
    const after = await db.inventoryLot.findUniqueOrThrow({ where: { id: issued.lotId } });
    expect(after.quantity.minus(before.quantity).toFixed(3)).toBe("0.001");
  });
  it("reserves approved quantities and settles concurrent line returns only once", async () => {
    const orderId = await deliveringOrder("O4", 2);
    const order = await db.order.update({
      where: { id: orderId },
      data: { status: "COMPLETED", paymentMethod: "CARD" },
      include: { items: true },
    });
    await db.payment.create({
      data: { orderId, method: "CARD", status: "SUCCEEDED", amountVnd: order.totalVnd },
    });
    const payload = {
      orderId,
      mode: "REFUND",
      reason: "Item returned",
      lines: [{ orderItemId: order.items[0]?.id, quantity: 2, disposition: "DISCARD" }],
    };
    const create = () =>
      request(app)
        .post(api("/returns"))
        .set(mgr)
        .set("Idempotency-Key", randomUUID())
        .send(payload)
        .expect(201);
    const [a, b] = await Promise.all([create(), create()]);
    const approve = (id: string) =>
      request(app)
        .post(api("/returns/" + id + "/decision"))
        .set(mgr)
        .send({ decision: "APPROVE", lockVersion: 0, reason: "Checked" });
    await approve(a.body.data.id).expect(200);
    await approve(b.body.data.id).expect(409);
    await request(app)
      .get(api("/orders/" + orderId + "/returnable-items"))
      .set(mgr)
      .expect(200)
      .expect(({ body }) => expect(body.data[0].remainingQuantity).toBe(0));
    const finish = () =>
      request(app)
        .post(api("/returns/" + a.body.data.id + "/complete"))
        .set(mgr)
        .send({ lockVersion: 1 })
        .expect(200);
    const [first, second] = await Promise.all([finish(), finish()]);
    expect(first.body.data.refundIds).toHaveLength(1);
    expect(second.body.data.refundIds).toEqual(first.body.data.refundIds);
    expect(await db.refund.count({ where: { returnReferenceId: a.body.data.id } })).toBe(1);
  });

  it("creates one paid replacement and refund for an approved exchange", async () => {
    const orderId = await deliveringOrder("O5", 1);
    const order = await db.order.update({
      where: { id: orderId },
      data: { status: "COMPLETED", paymentMethod: "CARD" },
      include: { items: true },
    });
    await db.payment.create({
      data: { orderId, method: "CARD", status: "SUCCEEDED", amountVnd: order.totalVnd },
    });
    const terminal = await db.posTerminal.create({ data: { branchId, code: "EXCHANGE" } });
    const opened = await request(app)
      .post(api("/cash-shifts/open"))
      .set(mgr)
      .send({ terminalId: terminal.id, openingCashVnd: 0 })
      .expect(201);
    const created = await request(app)
      .post(api("/returns"))
      .set(mgr)
      .set("Idempotency-Key", randomUUID())
      .send({
        orderId,
        mode: "EXCHANGE",
        reason: "Replace the drink",
        lines: [{ orderItemId: order.items[0]?.id, quantity: 1, disposition: "DISCARD" }],
        replacementLines: [{ variantId: variant.id, quantity: 1 }],
      })
      .expect(201);
    const path = api("/returns/" + created.body.data.id);
    await request(app)
      .post(path + "/decision")
      .set(mgr)
      .send({ decision: "APPROVE", reason: "Verified", lockVersion: 0 })
      .expect(200);
    const finish = () =>
      request(app)
        .post(path + "/complete")
        .set(mgr)
        .send({
          lockVersion: 1,
          shiftId: opened.body.data.id,
          replacementPayment: { method: "CARD" },
        })
        .expect(200);
    const [first, second] = await Promise.all([finish(), finish()]);
    expect(second.body.data.replacementOrderId).toBe(first.body.data.replacementOrderId);
    const replacement = await db.order.findUniqueOrThrow({
      where: { id: first.body.data.replacementOrderId },
      include: { payments: true },
    });
    expect(replacement.payments).toHaveLength(1);
    expect(replacement).toMatchObject({
      status: "CONFIRMED",
      paymentStatus: "PAID",
      totalVnd: created.body.data.replacementValueVnd,
    });
    expect(first.body.data.refundIds).toHaveLength(1);
  });

  it("requires inspected stock on RESTOCK and posts one refund/movement when completion is retried", async () => {
    const orderId = await deliveringOrder("O6", 1);
    const order = await db.order.update({
      where: { id: orderId },
      data: { paymentMethod: "CARD" },
      include: { items: true },
    });
    await db.payment.create({
      data: {
        orderId,
        method: "CARD",
        status: "SUCCEEDED",
        amountVnd: order.totalVnd,
        completedAt: new Date(),
      },
    });
    await complete(orderId);
    const issued = await db.inventoryMovement.findFirstOrThrow({
      where: { referenceId: orderId, kind: "USE", lot: { inventoryItem: { kind: "RAW" } } },
    });
    const before = await db.inventoryLot.findUniqueOrThrow({ where: { id: issued.lotId } });
    const created = (
      await request(app)
        .post(api("/returns"))
        .set(mgr)
        .set("Idempotency-Key", randomUUID())
        .send({
          orderId,
          mode: "REFUND",
          reason: "Inspected return",
          lines: [{ orderItemId: order.items[0]?.id, quantity: 1, disposition: "RESTOCK" }],
        })
        .expect(201)
    ).body.data;
    const path = api(`/returns/${created.id}`);
    await request(app)
      .post(path + "/decision")
      .set(mgr)
      .send({ decision: "APPROVE", lockVersion: 0, reason: "Inspected original lots" })
      .expect(200);
    await request(app)
      .post(path + "/complete")
      .set(mgr)
      .send({ lockVersion: 1 })
      .expect(422);
    await request(app)
      .post(path + "/complete")
      .set(mgr)
      .send({ lockVersion: 1, stockItems: [{ lotId: issued.lotId, quantity: "999999999" }] })
      .expect(422);
    expect(await db.refund.count({ where: { returnReferenceId: created.id } })).toBe(0);
    expect((await db.salesReturn.findUniqueOrThrow({ where: { id: created.id } })).status).toBe(
      "APPROVED",
    );
    const finish = () =>
      request(app)
        .post(path + "/complete")
        .set(mgr)
        .send({ lockVersion: 1, stockItems: [{ lotId: issued.lotId, quantity: "0.001" }] })
        .expect(200);
    await Promise.all([finish(), finish()]);
    const after = await db.inventoryLot.findUniqueOrThrow({ where: { id: issued.lotId } });
    expect(after.quantity.minus(before.quantity).toFixed(3)).toBe("0.001");
    expect(await db.refund.count({ where: { returnReferenceId: created.id } })).toBe(1);
    expect(
      await db.inventoryMovement.count({
        where: { referenceId: created.id, kind: "CUSTOMER_RETURN" },
      }),
    ).toBe(1);
    const detail = (await request(app).get(path).set(mgr).expect(200)).body.data;
    expect(detail.stockMovements).toHaveLength(1);
    expect(detail.stockMovements[0].quantity).toBe("0.001");
  });
});
