import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import pino from "pino";
import { z } from "zod";
import { createApp } from "../../src/app.js";
import { createContainer } from "../../src/bootstrap/container.js";
import { loadConfig } from "../../src/config/env.js";
import { createPrismaClient } from "../../src/shared/infrastructure/database/prisma-client.js";
import { createInventoryService } from "../../src/modules/inventory/index.js";
import { createPrismaInventoryUnitOfWork } from "../../src/modules/inventory/infrastructure/prisma-inventory.repository.js";

const runtimeUrl = process.env.TEST_DATABASE_URL;
const adminUrl = process.env.TEST_ADMIN_DATABASE_URL;
if (!runtimeUrl || !adminUrl) throw new Error("Run npm run test:integration.");
const db = createPrismaClient(adminUrl);
const runtime = createPrismaClient(runtimeUrl, 10);
const browser = { Origin: "http://localhost:1800", "X-Requested-With": "MilktyWay" };
const api = "/api/v1/inventory";
const day = (offset = 0) =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Ho_Chi_Minh",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(Date.now() + offset * 86_400_000));
const key = (prefix: string) => `${prefix}-${randomUUID()}`;
let app: ReturnType<typeof createApp>;
let container: Awaited<ReturnType<typeof createContainer>>;
let admin: Record<string, string>;
let warehouse: Record<string, string>;
let pos1: Record<string, string>;
let manager1: Record<string, string>;
let manager2: Record<string, string>;
let centralId: string;
let branchId: string;
let itemId: string;
let adminId: string;

async function login(email: string) {
  const result = await request(app)
    .post("/api/v1/auth/login")
    .set(browser)
    .send({ email, password: "Test-password-2026!" })
    .expect(200);
  return { ...browser, Authorization: `Bearer ${z.string().parse(result.body.data.accessToken)}` };
}
beforeAll(async () => {
  const config = loadConfig({
    NODE_ENV: "test",
    DATABASE_URL: runtimeUrl,
    ACCESS_TOKEN_SECRET: "a".repeat(64),
    OTP_HMAC_SECRET: "b".repeat(64),
    OTP_PROVIDER: "development",
  });
  container = await createContainer(config, runtime);
  app = createApp({
    config,
    service: container.service,
    branchService: container.branchService,
    catalogService: container.catalogService,
    orderService: container.orderService,
    promotionService: container.promotionService,
    reportServices: container.reportServices,
    operationsService: container.operationsService, inventoryService: container.inventoryService,
    paymentService: container.paymentService,
    logger: pino({ enabled: false }),
    ready: async () => {},
  });
  await db.rateLimitBucket.deleteMany();
  centralId = (await db.warehouse.findUniqueOrThrow({ where: { code: "CENTRAL" } })).id;
  branchId = z.uuid().parse(process.env.TEST_BRANCH_ONE);
  const baseUnit = await db.unit.findUniqueOrThrow({ where: { code: "g" } });
  const code = key("P1-RAW");
  itemId = (
    await db.inventoryItem.create({
      data: {
        code,
        name: code,
        nameKey: code.toLowerCase(),
        baseUnitId: baseUnit.id,
        group: "TEA",
        kind: "RAW",
        shelfLifeDays: 365,
      },
    })
  ).id;
  adminId = (await db.user.findUniqueOrThrow({ where: { email: "admin@example.test" } })).id;
  admin = await login("admin@example.test");
  warehouse = await login("warehouse@example.test");
  pos1 = await login("pos1@example.test");
  manager1 = await login("manager1@example.test");
  manager2 = await login("manager2@example.test");
});
afterAll(async () => {
  await runtime.$disconnect();
  await db.$disconnect();
});

async function purchase(overrides: Record<string, unknown> = {}) {
  const vendorResponse = await request(app)
    .post(`${api}/suppliers`)
    .set(admin)
    .send({
      code: key("S"),
      name: key("Supplier"),
      partnerSince: day(),
      foodSafetyStandard: "Supplier-declared standard",
    })
    .expect(201);
  const supplierId = z.uuid().parse(vendorResponse.body.data.id);
  const created = await request(app)
    .post(`${api}/purchase-orders`)
    .set(admin)
    .send({
      code: key("PO"),
      supplierId,
      warehouseId: centralId,
      orderDate: day(),
      expectedDelivery: day(1),
      paid: "0",
      lines: [{ inventoryItemId: itemId, orderedQuantity: "10", unitPrice: "10" }],
      ...overrides,
    })
    .expect(201);
  const id = z.uuid().parse(created.body.data.id);
  const lineId = z.uuid().parse(created.body.data.lines[0].id);
  await request(app)
    .post(`${api}/purchase-orders/${id}/place`)
    .set(admin)
    .send({ lockVersion: 0 })
    .expect(200);
  return { id, lineId, supplierId: z.uuid().parse(created.body.data.supplierId) };
}
async function receive(
  order: { id: string; lineId: string },
  quantity = "10",
  quality = "PASS",
  version = 1,
) {
  const result = await request(app)
    .post(`${api}/purchase-orders/${order.id}/receipts`)
    .set(warehouse)
    .send({
      code: key("PN"),
      lockVersion: version,
      document: "Supplier invoice",
      lines: [
        {
          purchaseLineId: order.lineId,
          receivedQuantity: quantity,
          lotCode: key("LOT"),
          manufactureDate: day(),
          expiryDate: day(365),
          quality,
          note: quality === "PASS" ? "" : "Failed inspection",
        },
      ],
    })
    .expect(201);
  return {
    id: z.uuid().parse(result.body.data.id),
    lineId: z.uuid().parse(result.body.data.lines[0].id),
    lotId: z.uuid().parse(result.body.data.lines[0].lot.id),
  };
}
async function returnDraft(
  orderId: string,
  lineId: string,
  quantity: string,
  settlement = "CREDIT",
) {
  const result = await request(app)
    .post(`${api}/supplier-returns`)
    .set(warehouse)
    .send({
      code: key("RT"),
      purchaseOrderId: orderId,
      settlement,
      reason: "Return to supplier",
      lines: [{ receiptLineId: lineId, quantity }],
    })
    .expect(201);
  return z.uuid().parse(result.body.data.id);
}

describe("P1 inventory gaps", () => {
  it("does not offset another PO's unpaid debt against an unsettled supplier refund", async () => {
    const paid = await purchase({ paid: "100" });
    const receipt = await receive(paid);
    const returned = await returnDraft(paid.id, receipt.lineId, "2");
    await request(app)
      .post(`${api}/supplier-returns/${returned}/confirm`)
      .set(admin)
      .send({ lockVersion: 0 })
      .expect(200);
    await purchase({ supplierId: paid.supplierId });
    const report = await request(app)
      .get(`${api}/reports/purchases?supplierId=${paid.supplierId}`)
      .set(admin)
      .expect(200);
    expect(report.body.data).toMatchObject({
      total: "180.00",
      paid: "100.00",
      debt: "100.00",
      refundDueVnd: "20.00",
    });
  });
  it("recovers historical intake QC from audit instead of a subsequently quarantined lot", async () => {
    const order = await purchase();
    const receipt = await receive(order);
    await db.inventoryReceiptLine.update({
      where: { id: receipt.lineId },
      data: { qualityAtReceipt: null },
    });
    await db.inventoryLot.update({ where: { id: receipt.lotId }, data: { quality: "QUARANTINE" } });
    const migration = await readFile(
      "prisma/migrations/202612220001_inventory_p1/migration.sql",
      "utf8",
    );
    const start = migration.indexOf("-- Recover historical");
    const end = migration.indexOf("ALTER TABLE inventory_shortages", start);
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    const client = new Client({ connectionString: adminUrl });
    await client.connect();
    try {
      await client.query(migration.slice(start, end));
    } finally {
      await client.end();
    }
    expect(
      (await db.inventoryReceiptLine.findUniqueOrThrow({ where: { id: receipt.lineId } }))
        .qualityAtReceipt,
    ).toBe("PASS");
    expect(
      (await db.inventoryLot.findUniqueOrThrow({ where: { id: receipt.lotId } })).quality,
    ).toBe("QUARANTINE");
  });
  it("accepts POS shortages in the assigned branch and routes them to its manager", async () => {
    const input = {
      clientRequestId: randomUUID(),
      branchId,
      inventoryItemId: itemId,
      quantityNeeded: "3.125",
      priority: "URGENT",
      reason: "Out of ingredient at POS",
    };
    const result = await request(app).post(`${api}/shortages`).set(pos1).send(input).expect(201);
    const id = z.uuid().parse(result.body.data.id);
    await request(app).post(`${api}/shortages`).set(pos1).send(input).expect(409);
    await request(app).get(`${api}/shortages?branchId=${branchId}`).set(manager2).expect(404);
    const inbox = await request(app)
      .get(`${api}/shortages?branchId=${branchId}&status=OPEN`)
      .set(manager1)
      .expect(200);
    expect(inbox.body.data).toContainEqual(
      expect.objectContaining({ id, quantityNeeded: "3.125" }),
    );
    await request(app)
      .patch(`${api}/shortages/${id}`)
      .set(pos1)
      .send({ lockVersion: 0, status: "RESOLVED", resolution: "Self-approve" })
      .expect(403);
    await request(app)
      .patch(`${api}/shortages/${id}`)
      .set(manager2)
      .send({ lockVersion: 0, status: "ACKNOWLEDGED", resolution: "Wrong branch" })
      .expect(404);
    await request(app)
      .patch(`${api}/shortages/${id}`)
      .set(manager1)
      .send({ lockVersion: 0, status: "ACKNOWLEDGED", resolution: "Preparing replenishment" })
      .expect(200);
    await request(app)
      .patch(`${api}/shortages/${id}`)
      .set(manager1)
      .send({ lockVersion: 0, status: "RESOLVED", resolution: "Stale" })
      .expect(409);
    await request(app)
      .patch(`${api}/shortages/${id}`)
      .set(manager1)
      .send({ lockVersion: 1, status: "RESOLVED", resolution: "Replenished counter" })
      .expect(200);
    await request(app)
      .patch(`${api}/shortages/${id}`)
      .set(manager1)
      .send({ lockVersion: 2, status: "REJECTED", resolution: "Too late" })
      .expect(409);
  });
  it("rejects spoofed and out-of-scope shortage requests without requiring POS stock-read permission", async () => {
    const input = {
      clientRequestId: randomUUID(),
      warehouseId: centralId,
      inventoryItemId: itemId,
      reason: "Outside branch",
    };
    await request(app).post(`${api}/shortages`).set(pos1).send(input).expect(404);
    await request(app).post(`${api}/shortages`).set(warehouse).send(input).expect(201);
    await request(app)
      .post(`${api}/shortages`)
      .set(pos1)
      .send({
        clientRequestId: randomUUID(),
        branchId,
        inventoryItemId: itemId,
        reason: "Spoof actor",
        reportedBy: adminId,
      })
      .expect(422);
    await request(app)
      .get(`${api}/reports/stock?dateFrom=${day()}&dateTo=${day()}`)
      .set(pos1)
      .expect(403);
  });
  it("returns accepted stock once, credits discounted/taxed merchandise and records capped supplier refunds", async () => {
    const order = await purchase({ discount: "10", shipping: "5", tax: "10", paid: "105" });
    const receipt = await receive(order);
    const id = await returnDraft(order.id, receipt.lineId, "4");
    expect(
      (await db.inventoryLot.findUniqueOrThrow({ where: { id: receipt.lotId } })).quantity.toFixed(
        3,
      ),
    ).toBe("10.000");
    await request(app)
      .post(`${api}/supplier-returns/${id}/confirm`)
      .set(warehouse)
      .send({ lockVersion: 0 })
      .expect(403);
    await request(app).get(`${api}/supplier-returns/${id}`).set(manager2).expect(404);
    const results = await Promise.all([
      request(app)
        .post(`${api}/supplier-returns/${id}/confirm`)
        .set(admin)
        .send({ lockVersion: 0 }),
      request(app)
        .post(`${api}/supplier-returns/${id}/confirm`)
        .set(admin)
        .send({ lockVersion: 0 }),
    ]);
    expect(results.map((result) => result.status).sort()).toEqual([200, 409]);
    expect(
      (await db.inventoryLot.findUniqueOrThrow({ where: { id: receipt.lotId } })).quantity.toFixed(
        3,
      ),
    ).toBe("6.000");
    const detail = await request(app)
      .get(`${api}/purchase-orders/${order.id}`)
      .set(admin)
      .expect(200);
    expect(detail.body.data).toMatchObject({
      creditVnd: "40.00",
      netTotalVnd: "65.00",
      refundDueVnd: "40.00",
      debtVnd: "0.00",
    });
    const version = z.number().parse(detail.body.data.lockVersion);
    await request(app)
      .post(`${api}/purchase-orders/${order.id}/refunds`)
      .set(admin)
      .send({ code: key("RF"), lockVersion: version, amount: "40.01", reason: "Too much" })
      .expect(422);
    const refund = {
      code: key("RF"),
      lockVersion: version,
      amount: "40",
      reason: "Supplier repaid bank transfer",
    };
    await request(app)
      .post(`${api}/purchase-orders/${order.id}/refunds`)
      .set(admin)
      .send(refund)
      .expect(201);
    await request(app)
      .post(`${api}/purchase-orders/${order.id}/refunds`)
      .set(admin)
      .send(refund)
      .expect(409);
    const report = await request(app)
      .get(`${api}/reports/purchases?supplierId=${order.supplierId}`)
      .set(admin)
      .expect(200);
    expect(report.body.data).toMatchObject({ total: "65.00", paid: "65.00", debt: "0.00" });
    expect(
      await db.inventoryMovement.count({ where: { referenceId: id, kind: "SUPPLIER_RETURN" } }),
    ).toBe(1);
  });
  it("reopens replacement quantities while returning quarantined receipts produces no credit", async () => {
    const order = await purchase();
    const received = await receive(order);
    const draft = await returnDraft(order.id, received.lineId, "2", "REPLACEMENT");
    await request(app)
      .post(`${api}/supplier-returns/${draft}/confirm`)
      .set(admin)
      .send({ lockVersion: 0 })
      .expect(200);
    const refreshed = await request(app)
      .get(`${api}/purchase-orders/${order.id}`)
      .set(admin)
      .expect(200);
    expect(refreshed.body.data.status).toBe("PARTIAL");
    expect(refreshed.body.data.creditVnd).toBe("0.00");
    expect(refreshed.body.data.lines[0].receivedQuantity).toBe("8.000");
    await receive(order, "2", "PASS", z.number().parse(refreshed.body.data.lockVersion));
    const other = await purchase();
    const failed = await receive(other, "3", "QUARANTINE");
    await request(app).post(`${api}/supplier-returns`).set(warehouse).send({
      code: key("RT"), purchaseOrderId: other.id, settlement: "CREDIT", reason: "Rejected intake",
      lines: [{ receiptLineId: failed.lineId, quantity: "3" }],
    }).expect(422);
    const returned = await returnDraft(other.id, failed.lineId, "3", "RETURN_ONLY");
    const confirmed = await request(app)
      .post(`${api}/supplier-returns/${returned}/confirm`)
      .set(admin)
      .send({ lockVersion: 0 })
      .expect(200);
    expect(confirmed.body.data.creditVnd).toBe("0.00");
    expect(
      (
        await db.inventoryPurchaseLine.findUniqueOrThrow({ where: { id: other.lineId } })
      ).receivedQuantity.toFixed(3),
    ).toBe("0.000");
  });
  it("rejects overreturns, reserved stock, wrong receipt references and duplicate lines", async () => {
    const order = await purchase();
    const receipt = await receive(order);
    const input = {
      code: key("RT"),
      purchaseOrderId: order.id,
      settlement: "CREDIT",
      reason: "Invalid return",
      lines: [{ receiptLineId: receipt.lineId, quantity: "11" }],
    };
    await request(app).post(`${api}/supplier-returns`).set(warehouse).send(input).expect(409);
    await request(app)
      .post(`${api}/supplier-returns`)
      .set(warehouse)
      .send({
        ...input,
        lines: [
          { receiptLineId: receipt.lineId, quantity: "1" },
          { receiptLineId: receipt.lineId, quantity: "1" },
        ],
      })
      .expect(422);
    const draft = await returnDraft(order.id, receipt.lineId, "8");
    await db.inventoryLot.update({
      where: { id: receipt.lotId },
      data: { reservedQuantity: "5", lockVersion: { increment: 1 } },
    });
    await request(app)
      .post(`${api}/supplier-returns/${draft}/confirm`)
      .set(admin)
      .send({ lockVersion: 0 })
      .expect(409);
    expect(
      (await db.inventoryLot.findUniqueOrThrow({ where: { id: receipt.lotId } })).quantity.toFixed(
        3,
      ),
    ).toBe("10.000");
    await db.inventoryLot.update({
      where: { id: receipt.lotId },
      data: { reservedQuantity: "0", lockVersion: { increment: 1 } },
    });
    await request(app)
      .post(`${api}/supplier-returns/${draft}/cancel`)
      .set(warehouse)
      .send({ lockVersion: 0 })
      .expect(200);
    await request(app)
      .post(`${api}/supplier-returns/${draft}/confirm`)
      .set(admin)
      .send({ lockVersion: 1 })
      .expect(409);
  });
  it("reports immutable receipt quality and supplier delivery scorecards", async () => {
    const order = await purchase();
    const receipt = await receive(order, "4", "PASS");
    await receive(order, "2", "QUARANTINE", 2);
    await request(app)
      .patch(`${api}/lots/${receipt.lotId}/quality`)
      .set(admin)
      .send({ lockVersion: 0, quality: "QUARANTINE", isLocked: false, reason: "Held after intake" })
      .expect(200);
    const query = `dateFrom=${day()}&dateTo=${day()}&supplierId=${order.supplierId}`;
    const receipts = await request(app)
      .get(`${api}/reports/receipts?${query}`)
      .set(admin)
      .expect(200);
    expect(receipts.body.data).toHaveLength(2);
    expect(
      receipts.body.data.reduce(
        (sum: number, row: { passedLines: number }) => sum + row.passedLines,
        0,
      ),
    ).toBe(1);
    const score = await request(app)
      .get(`${api}/reports/suppliers?${query}`)
      .set(admin)
      .expect(200);
    expect(score.body.data[0]).toMatchObject({
      deliveryCount: 2,
      onTimeRate: 100,
      qualityPassRate: 50,
      averageLeadTimeDays: 0,
      score: 65,
      tier: "C",
    });
    const outOfScope = await request(app)
      .get(`${api}/reports/suppliers?${query}`)
      .set(manager2)
      .expect(200);
    expect(outOfScope.body.data).toEqual([]);
    await db.inventoryReceiptLine.update({
      where: { id: receipt.lineId },
      data: { qualityAtReceipt: null },
    });
    const unknown = await request(app)
      .get(`${api}/reports/suppliers?${query}`)
      .set(admin)
      .expect(200);
    expect(unknown.body.data[0]).toMatchObject({ unassessedLines: 1, score: null, tier: null });
  });
  it("balances period opening plus net movements against closing and excludes later postings", async () => {
    const code = key("PERIOD");
    const unit = await db.unit.findUniqueOrThrow({ where: { code: "g" } });
    const item = await db.inventoryItem.create({
      data: { code, name: code, nameKey: code.toLowerCase(), baseUnitId: unit.id, kind: "RAW" },
    });
    const start = new Date(`${day()}T00:00:00+07:00`);
    const end = new Date(start.getTime() + 86_400_000);
    const lot = await db.inventoryLot.create({
      data: {
        code,
        inventoryItemId: item.id,
        warehouseId: centralId,
        quantity: "12",
        unitCost: "2.5",
        quality: "PASS",
        createdAt: new Date(start.getTime() - 86_400_000),
      },
    });
    await db.inventoryMovement.createMany({
      data: [
        {
          lotId: lot.id,
          kind: "RECEIPT",
          quantity: "10",
          balanceAfter: "10",
          referenceId: randomUUID(),
          actorId: adminId,
          reason: "Opening day",
          createdAt: new Date(start.getTime() - 1000),
        },
        {
          lotId: lot.id,
          kind: "RECEIPT",
          quantity: "5",
          balanceAfter: "15",
          referenceId: randomUUID(),
          actorId: adminId,
          reason: "Received",
          createdAt: new Date(start.getTime() + 1000),
        },
        {
          lotId: lot.id,
          kind: "SUPPLIER_RETURN",
          quantity: "-2",
          balanceAfter: "13",
          referenceId: randomUUID(),
          actorId: adminId,
          reason: "Returned",
          createdAt: new Date(start.getTime() + 2000),
        },
        {
          lotId: lot.id,
          kind: "USE",
          quantity: "-1",
          balanceAfter: "12",
          referenceId: randomUUID(),
          actorId: adminId,
          reason: "Next day",
          createdAt: end,
        },
      ],
    });
    const result = await request(app)
      .get(
        `${api}/reports/stock?dateFrom=${day()}&dateTo=${day()}&warehouseId=${centralId}&inventoryItemId=${item.id}`,
      )
      .set(admin)
      .expect(200);
    expect(result.body.data[0]).toMatchObject({
      opening: "10.000",
      received: "5.000",
      returned: "2.000",
      used: "0.000",
      closing: "13.000",
      closingValueVnd: "32.50",
    });
    await request(app)
      .get(`${api}/reports/stock?dateFrom=${day(1)}&dateTo=${day()}`)
      .set(admin)
      .expect(422);
    await request(app)
      .get(`${api}/reports/stock?dateFrom=${day()}&dateTo=${day()}&warehouseId=${centralId}`)
      .set(manager2)
      .expect(404);
  });
  it("rolls supplier return stock, credit and movements back if audit cannot be written", async () => {
    const order = await purchase();
    const receipt = await receive(order);
    const id = await returnDraft(order.id, receipt.lineId, "1");
    const actor = await db.user.findUniqueOrThrow({
      where: { id: adminId },
      include: { assignments: true },
    });
    const uow = createPrismaInventoryUnitOfWork(runtime);
    const service = createInventoryService({
      identity: { me: async () => ({ kind: "STAFF", user: actor }) },
      unitOfWork: {
        run: (work) =>
          uow.run((repo) =>
            work({
              ...repo,
              stockAudit: async () => {
                throw new Error("Audit unavailable");
              },
            }),
          ),
      },
    });
    await expect(
      service.confirmSupplierReturn(
        { sessionId: randomUUID(), subjectId: actor.id, kind: "STAFF" },
        id,
        { lockVersion: 0 },
      ),
    ).rejects.toThrow("Audit unavailable");
    expect(
      (await db.inventoryLot.findUniqueOrThrow({ where: { id: receipt.lotId } })).quantity.toFixed(
        3,
      ),
    ).toBe("10.000");
    expect(
      (
        await db.inventoryPurchaseOrder.findUniqueOrThrow({ where: { id: order.id } })
      ).creditVnd.toFixed(2),
    ).toBe("0.00");
    expect(await db.inventoryMovement.count({ where: { referenceId: id } })).toBe(0);
  });
});
