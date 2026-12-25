import { randomUUID } from "node:crypto";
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
import { settingsValue } from "../../src/modules/inventory/domain/workflows.js";

const runtimeUrl = process.env.TEST_DATABASE_URL;
const adminUrl = process.env.TEST_ADMIN_DATABASE_URL;
if (!runtimeUrl || !adminUrl) throw new Error("Run npm run test:integration.");
const db = createPrismaClient(adminUrl);
const runtime = createPrismaClient(runtimeUrl, 10);
const headers = { Origin: "http://localhost:1800", "X-Requested-With": "MilktyWay" };
const prefix = "/api/v1/inventory";
const today = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Ho_Chi_Minh",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
}).format(new Date());
const later = (days: number) =>
  new Date(Date.parse(`${today}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
const key = (name: string) => `${name}-${randomUUID()}`;
const documentView = z.object({ id: z.uuid(), lockVersion: z.number().int() });
let app: ReturnType<typeof createApp>;
let container: Awaited<ReturnType<typeof createContainer>>;
let admin: Record<string, string>;
let admin2: Record<string, string>;
let warehouseStaff: Record<string, string>;
let manager1: Record<string, string>;
let manager2: Record<string, string>;
let centralId: string;
let kitchenId: string;
let counterId: string;
let itemId: string;
let outputId: string;
let recipeId: string;
let unitId: string;
let adminId: string;

async function login(email: string) {
  const response = await request(app)
    .post("/api/v1/auth/login")
    .set(headers)
    .send({ email, password: "Test-password-2026!" })
    .expect(200);
  return {
    ...headers,
    Authorization: `Bearer ${z.string().parse(response.body.data.accessToken)}`,
  };
}
async function lot(quantity = "100", extra: Record<string, unknown> = {}) {
  const response = await request(app)
    .post(`${prefix}/receipts`)
    .set(admin)
    .send({
      code: key("PN"),
      warehouseId: centralId,
      document: key("INV"),
      lines: [
        {
          inventoryItemId: itemId,
          lotCode: key("LOT"),
          quantity,
          unitCost: "2.5",
          quality: "PASS",
          manufactureDate: today,
          expiryDate: later(30),
          ...extra,
        },
      ],
    })
    .expect(201);
  return z
    .object({ id: z.uuid(), lockVersion: z.number().int(), quantity: z.string() })
    .parse(response.body.data.lines[0].lot);
}
async function supplier() {
  const response = await request(app)
    .post(`${prefix}/suppliers`)
    .set(admin)
    .send({ code: key("SUP"), name: key("Nhà cung cấp"), partnerSince: today })
    .expect(201);
  return documentView.parse(response.body.data);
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
  unitId = (await db.unit.findUniqueOrThrow({ where: { code: "g" } })).id;
  centralId = (await db.warehouse.findUniqueOrThrow({ where: { code: "CENTRAL" } })).id;
  counterId = z.string().parse(process.env.TEST_BRANCH_WAREHOUSE);
  await db.warehouse.update({ where: { id: counterId }, data: { kind: "COUNTER" } });
  kitchenId = (
    await db.warehouse.create({
      data: { code: key("KITCHEN"), name: "Test preparation kitchen", kind: "KITCHEN" },
    })
  ).id;
  adminId = (await db.user.findUniqueOrThrow({ where: { email: "admin@example.test" } })).id;
  const rawCode = key("WF-RAW");
  itemId = (
    await db.inventoryItem.create({
      data: {
        code: rawCode,
        name: rawCode,
        nameKey: rawCode.toLowerCase(),
        kind: "RAW",
        group: "TEA",
        baseUnitId: unitId,
        minimum: "10",
        shelfLifeDays: 365,
      },
    })
  ).id;
  const outputCode = key("WF-PREP");
  outputId = (
    await db.inventoryItem.create({
      data: {
        code: outputCode,
        name: outputCode,
        nameKey: outputCode.toLowerCase(),
        kind: "PREPARED",
        group: "PREPARED",
        baseUnitId: unitId,
        shelfLifeDays: 2,
      },
    })
  ).id;
  recipeId = (
    await db.recipe.create({
      data: {
        code: key("RC"),
        targetType: "INVENTORY_ITEM",
        outputItemId: outputId,
        versionNo: 1,
        yieldQuantity: "100",
        status: "APPROVED",
        changeReason: "Test recipe",
        createdById: adminId,
        items: { create: [{ inventoryItemId: itemId, quantity: "10" }] },
      },
    })
  ).id;
  admin = await login("admin@example.test");
  admin2 = await login("admin2@example.test");
  warehouseStaff = await login("warehouse@example.test");
  manager1 = await login("manager1@example.test");
  manager2 = await login("manager2@example.test");
});
afterAll(async () => {
  await runtime.$disconnect();
  await db.$disconnect();
});

describe("inventory workflow acceptance", () => {
  it("creates warehouse locations without granting staff access to unassigned warehouses", async () => {
    const created = await request(app)
      .post(`${prefix}/warehouses`)
      .set(admin)
      .send({ code: `K-${randomUUID().slice(0, 8)}`, name: "Preparation kitchen", kind: "KITCHEN" })
      .expect(201);
    const id = z.uuid().parse(created.body.data.id);
    await request(app).get(`${prefix}/lots?warehouseId=${id}`).set(warehouseStaff).expect(404);
    await request(app)
      .post(`${prefix}/warehouses`)
      .set(manager1)
      .send({ code: "FORBIDDEN", name: "Forbidden", kind: "CENTRAL" })
      .expect(403);
    await request(app)
      .post(`${prefix}/warehouses`)
      .set(admin)
      .send({ code: "NO-BRANCH", name: "Invalid counter", kind: "COUNTER" })
      .expect(422);
  });
  it("persists conversions, validates dimensions and preserves stock after factor edits", async () => {
    const existing = await lot("1.125");
    const created = await request(app)
      .post(`${prefix}/unit-conversions`)
      .set(admin)
      .send({ name: key("kg"), baseUnitId: unitId, factor: "1000" })
      .expect(201);
    const conversion = documentView.parse(created.body.data);
    const converted = await request(app)
      .post(`${prefix}/convert`)
      .set(admin)
      .send({ conversionId: conversion.id, inventoryItemId: itemId, quantity: "1.125" })
      .expect(200);
    expect(converted.body.data.quantity).toBe("1125.000");
    await request(app)
      .patch(`${prefix}/unit-conversions/${conversion.id}`)
      .set(manager1)
      .send({ lockVersion: 0, factor: "2000" })
      .expect(403);
    await request(app)
      .patch(`${prefix}/unit-conversions/${conversion.id}`)
      .set(admin)
      .send({ lockVersion: 0, factor: "2000" })
      .expect(200);
    await request(app)
      .patch(`${prefix}/unit-conversions/${conversion.id}`)
      .set(admin)
      .send({ lockVersion: 0, factor: "1" })
      .expect(409);
    expect(
      (await db.inventoryLot.findUniqueOrThrow({ where: { id: existing.id } })).quantity.toFixed(3),
    ).toBe("1.125");
    const piece = await db.unit.findUniqueOrThrow({ where: { code: "piece" } });
    await request(app)
      .post(`${prefix}/unit-conversions`)
      .set(admin)
      .send({ name: key("case"), baseUnitId: piece.id, factor: "24" })
      .expect(422);
    await request(app)
      .post(`${prefix}/unit-conversions`)
      .set(admin)
      .send({ name: key("wrong"), baseUnitId: piece.id, inventoryItemId: itemId, factor: "1" })
      .expect(422);
    await request(app)
      .post(`${prefix}/unit-conversions`)
      .set(admin)
      .send({ name: key("zero"), baseUnitId: unitId, factor: "0" })
      .expect(422);
  });

  it("receives PO partially, quarantines failures, rejects overreceipt and duplicate confirmations", async () => {
    const vendor = await supplier();
    const created = await request(app)
      .post(`${prefix}/purchase-orders`)
      .set(admin)
      .send({
        code: key("PO"),
        supplierId: vendor.id,
        warehouseId: centralId,
        orderDate: today,
        expectedDelivery: later(1),
        lines: [{ inventoryItemId: itemId, orderedQuantity: "10.125", unitPrice: "2.5" }],
        discount: "0.31",
        shipping: "1",
        tax: "0",
        paid: "0",
      })
      .expect(201);
    const order = documentView.parse(created.body.data);
    const lineId = z.uuid().parse(created.body.data.lines[0].id);
    expect(created.body.data).toMatchObject({ subtotal: "25.31", total: "26.00", status: "DRAFT" });
    await request(app)
      .post(`${prefix}/purchase-orders/${order.id}/place`)
      .set(admin)
      .send({ lockVersion: 0 })
      .expect(200);
    const receipt = {
      code: key("PN"),
      lockVersion: 1,
      document: key("INV"),
      lines: [
        {
          purchaseLineId: lineId,
          receivedQuantity: "4",
          lotCode: key("LOT"),
          manufactureDate: today,
          expiryDate: later(365),
          quality: "PASS",
        },
      ],
    };
    await request(app)
      .post(`${prefix}/purchase-orders/${order.id}/receipts`)
      .set(warehouseStaff)
      .send(receipt)
      .expect(201);
    await request(app)
      .post(`${prefix}/purchase-orders/${order.id}/receipts`)
      .set(warehouseStaff)
      .send(receipt)
      .expect(409);
    await request(app)
      .post(`${prefix}/purchase-orders/${order.id}/receipts`)
      .set(warehouseStaff)
      .send({
        ...receipt,
        code: key("PN"),
        lockVersion: 2,
        lines: [{ ...receipt.lines[0], lotCode: key("LOT"), receivedQuantity: "7" }],
      })
      .expect(422);
    const failed = await request(app)
      .post(`${prefix}/purchase-orders/${order.id}/receipts`)
      .set(warehouseStaff)
      .send({
        ...receipt,
        code: key("PN"),
        lockVersion: 2,
        lines: [
          {
            ...receipt.lines[0],
            lotCode: key("LOT"),
            receivedQuantity: "2",
            quality: "QUARANTINE",
            note: "Damaged",
          },
        ],
      })
      .expect(201);
    const failedId = z.uuid().parse(failed.body.data.lines[0].lot.id);
    expect(
      (
        await db.inventoryPurchaseLine.findUniqueOrThrow({ where: { id: lineId } })
      ).receivedQuantity.toFixed(3),
    ).toBe("4.000");
    const quarantined = await request(app).get(`${prefix}/lots/${failedId}`).set(admin).expect(200);
    expect(quarantined.body.data.available).toBe("0.000");
    await request(app)
      .post(`${prefix}/purchase-orders/${order.id}/receipts`)
      .set(warehouseStaff)
      .send({
        ...receipt,
        code: key("PN"),
        lockVersion: 3,
        lines: [{ ...receipt.lines[0], lotCode: key("LOT"), receivedQuantity: "6.125" }],
      })
      .expect(201);
    expect(
      (await db.inventoryPurchaseOrder.findUniqueOrThrow({ where: { id: order.id } })).status,
    ).toBe("RECEIVED");
    const report = await request(app)
      .get(`${prefix}/reports/purchases?supplierId=${vendor.id}`)
      .set(admin)
      .expect(200);
    expect(report.body.data).toMatchObject({ orderCount: 1, total: "26.00", debt: "26.00" });
    await request(app)
      .post(`${prefix}/purchase-orders/${order.id}/payments`)
      .set(admin)
      .send({ lockVersion: 4, paid: "26.01", reason: "Invalid" })
      .expect(422);
    await request(app)
      .post(`${prefix}/purchase-orders/${order.id}/payments`)
      .set(admin)
      .send({ lockVersion: 4, paid: "26.00", reason: "Paid invoice" })
      .expect(200);
  });

  it("reserves FEFO inputs, prevents double consumption and traces output to source lots", async () => {
    const source = await lot("50");
    const created = await request(app)
      .post(`${prefix}/batches`)
      .set(admin)
      .send({
        code: key("BATCH"),
        recipeId,
        sourceWarehouseId: centralId,
        warehouseId: kitchenId,
        shift: "AM",
        plannedQuantity: "200",
      })
      .expect(201);
    const batch = documentView.parse(created.body.data);
    const inputs = z
      .array(z.object({ lotId: z.uuid(), plannedQuantity: z.string() }))
      .parse(created.body.data.inputs);
    expect(inputs.length).toBeGreaterThan(0);
    expect(created.body.data.recipeSnapshot.id).toBe(recipeId);
    expect(inputs.reduce((sum, line) => sum + Number(line.plannedQuantity), 0)).toBe(20);
    const completion = {
      lockVersion: 0,
      actualQuantity: "180",
      wasteQuantity: "20",
      expiryDate: later(2),
      quality: "PASS",
      reason: "QC passed",
    };
    const results = await Promise.all([
      request(app).post(`${prefix}/batches/${batch.id}/complete`).set(admin).send(completion),
      request(app).post(`${prefix}/batches/${batch.id}/complete`).set(admin).send(completion),
    ]);
    expect(results.map((result) => result.status).sort()).toEqual([200, 409]);
    const record = await db.inventoryBatch.findUniqueOrThrow({ where: { id: batch.id } });
    const output = await db.inventoryLot.findUniqueOrThrow({
      where: { id: z.uuid().parse(record.outputLotId) },
    });
    expect(output.quantity.toFixed(3)).toBe("180.000");
    expect(output.quality).toBe("PASS");
    expect(
      await db.inventoryMovement.count({
        where: { referenceId: batch.id, kind: "PRODUCTION_OUTPUT" },
      }),
    ).toBe(1);
    for (const input of inputs)
      expect(
        (
          await db.inventoryLot.findUniqueOrThrow({ where: { id: input.lotId } })
        ).reservedQuantity.toFixed(3),
      ).toBe("0.000");
    expect(await db.inventoryLot.findUnique({ where: { id: source.id } })).not.toBeNull();
  });

  it("finalizes a QC-failed batch and leaves its output quarantined", async () => {
    await lot("50");
    const created = await request(app).post(`${prefix}/batches`).set(admin).send({
      code: key("FAILED"), recipeId, sourceWarehouseId: centralId, warehouseId: kitchenId, shift: "AM", plannedQuantity: "40",
    }).expect(201);
    const id = z.uuid().parse(created.body.data.id);
    const done = await request(app).post(`${prefix}/batches/${id}/complete`).set(admin).send({
      lockVersion: 0, actualQuantity: "30", wasteQuantity: "10", expiryDate: later(2), quality: "FAIL", reason: "QC failed",
    }).expect(200);
    expect(done.body.data).toMatchObject({ status: "FAILED", quality: "FAIL", actualQuantity: "30.000" });
    expect((await db.inventoryLot.findUniqueOrThrow({ where: { id: done.body.data.outputLotId } })).quality).toBe("QUARANTINE");
    await request(app).post(`${prefix}/batches/${id}/hold`).set(admin)
      .send({ lockVersion: 1, hold: false, reason: "Check repeat handling" }).expect(409);
  });

  it("checks minimum shelf life when releasing a quarantined intake lot", async () => {
    const received = await lot("2", { quality: "QUARANTINE", expiryDate: later(1), note: "Near expiry" });
    const response = await request(app).patch(`${prefix}/lots/${received.id}/quality`).set(admin)
      .send({ lockVersion: received.lockVersion, quality: "PASS", isLocked: false, reason: "Release intake" }).expect(422);
    expect(response.body.error.code).toBe("IN_RECEIVING_SHELF_LIFE");
  });

  it("releases reservations on cancellation and rolls back failed batch creation", async () => {
    await lot("50");
    const input = {
      code: key("BATCH"),
      recipeId,
      sourceWarehouseId: centralId,
      warehouseId: kitchenId,
      shift: "AM",
      plannedQuantity: "10",
    };
    const created = await request(app).post(`${prefix}/batches`).set(admin).send(input).expect(201);
    const batch = documentView.parse(created.body.data);
    await request(app)
      .post(`${prefix}/batches/${batch.id}/cancel`)
      .set(admin)
      .send({ lockVersion: 0, reason: "Cancelled before cooking" })
      .expect(200);
    const inputs = await db.inventoryBatchInput.findMany({ where: { batchId: batch.id } });
    for (const line of inputs)
      expect(
        (
          await db.inventoryLot.findUniqueOrThrow({ where: { id: line.lotId } })
        ).reservedQuantity.toFixed(3),
      ).toBe("0.000");
    const before = await db.inventoryLot.aggregate({
      where: { inventoryItemId: itemId },
      _sum: { reservedQuantity: true },
    });
    await request(app)
      .post(`${prefix}/batches`)
      .set(admin)
      .send({ ...input, code: key("TOO-LARGE"), plannedQuantity: "999999999" })
      .expect(409);
    const after = await db.inventoryLot.aggregate({
      where: { inventoryItemId: itemId },
      _sum: { reservedQuantity: true },
    });
    expect(after._sum.reservedQuantity?.toString()).toBe(before._sum.reservedQuantity?.toString());
  });

  it("deducts dispatch once, receives discrepancies once, and enforces destination scope", async () => {
    const source = await lot("30");
    const created = await request(app)
      .post(`${prefix}/transfers`)
      .set(warehouseStaff)
      .send({
        code: key("CP"),
        sourceId: centralId,
        destinationId: counterId,
        date: today,
        shift: "AM",
        lines: [{ lotId: source.id, proposedQuantity: "10" }],
      })
      .expect(201);
    const ticket = documentView.parse(created.body.data);
    await request(app)
      .post(`${prefix}/transfers/${ticket.id}/request-dispatch`)
      .set(warehouseStaff)
      .send({ lockVersion: 0 })
      .expect(200);
    const dispatches = await Promise.all([
      request(app)
        .post(`${prefix}/transfers/${ticket.id}/dispatch`)
        .set(warehouseStaff)
        .send({ lockVersion: 1 }),
      request(app)
        .post(`${prefix}/transfers/${ticket.id}/dispatch`)
        .set(warehouseStaff)
        .send({ lockVersion: 1 }),
    ]);
    expect(dispatches.map((result) => result.status).sort()).toEqual([200, 409]);
    expect(
      (await db.inventoryLot.findUniqueOrThrow({ where: { id: source.id } })).quantity.toFixed(3),
    ).toBe("20.000");
    const line = await db.inventoryTransferLine.findFirstOrThrow({
      where: { transferId: ticket.id },
    });
    const receiving = {
      lockVersion: 2,
      reason: "Spilled during delivery",
      lines: [{ id: line.id, receivedQuantity: "9" }],
    };
    await request(app)
      .post(`${prefix}/transfers/${ticket.id}/receive`)
      .set(manager2)
      .send(receiving)
      .expect(404);
    await request(app)
      .post(`${prefix}/transfers/${ticket.id}/receive`)
      .set(manager1)
      .send({ ...receiving, reason: "" })
      .expect(422);
    await request(app)
      .post(`${prefix}/transfers/${ticket.id}/receive`)
      .set(manager1)
      .send(receiving)
      .expect(200);
    await request(app)
      .post(`${prefix}/transfers/${ticket.id}/receive`)
      .set(manager1)
      .send(receiving)
      .expect(409);
    const received = await db.inventoryTransferLine.findUniqueOrThrow({ where: { id: line.id } });
    expect(
      (
        await db.inventoryLot.findUniqueOrThrow({
          where: { id: z.uuid().parse(received.destinationLotId) },
        })
      ).quantity.toFixed(3),
    ).toBe("9.000");
    await request(app).get(`${prefix}/lots/${source.id}`).set(manager1).expect(404);
    await request(app).get(`${prefix}/lots?warehouseId=${centralId}`).set(manager1).expect(404);
    const visible = await request(app)
      .get(`${prefix}/lots?warehouseId=${counterId}`)
      .set(manager1)
      .expect(200);
    expect(visible.body.meta.total).toBeGreaterThan(0);
  });

  it("applies counts only after independent approval and rejects stale snapshots", async () => {
    const source = await lot("10");
    const body = {
      code: key("KK"),
      lotId: source.id,
      date: today,
      counted: "9.125",
      lotVersion: 0,
      reason: "Count variance",
    };
    const created = await request(app).post(`${prefix}/counts`).set(admin).send(body).expect(201);
    const countId = z.uuid().parse(created.body.data.id);
    await request(app).post(`${prefix}/counts/${countId}/approve`).set(admin).send({}).expect(403);
    expect(
      (await db.inventoryLot.findUniqueOrThrow({ where: { id: source.id } })).quantity.toFixed(3),
    ).toBe("10.000");
    await request(app).post(`${prefix}/counts/${countId}/approve`).set(admin2).send({}).expect(200);
    await request(app).post(`${prefix}/counts/${countId}/approve`).set(admin2).send({}).expect(409);
    expect(
      (await db.inventoryLot.findUniqueOrThrow({ where: { id: source.id } })).quantity.toFixed(3),
    ).toBe("9.125");
    const stale = await request(app)
      .post(`${prefix}/counts`)
      .set(admin)
      .send({ ...body, code: key("KK"), lotVersion: 1 })
      .expect(201);
    await request(app)
      .post(`${prefix}/issues`)
      .set(admin)
      .send({
        lotId: source.id,
        quantity: "1",
        lockVersion: 1,
        kind: "USE",
        reason: "Used after count",
      })
      .expect(201);
    await request(app)
      .post(`${prefix}/counts/${z.uuid().parse(stale.body.data.id)}/approve`)
      .set(admin2)
      .send({})
      .expect(409);
    expect(
      (await db.inventoryLot.findUniqueOrThrow({ where: { id: source.id } })).quantity.toFixed(3),
    ).toBe("8.125");
  });

  it("promotes a temporary supplement once and keeps warehouse policies scoped", async () => {
    const fixed = {
      warehouseId: counterId,
      inventoryItemId: itemId,
      fixedCupsPerDay: 10,
      fixedQuantity: "20",
      lockVersion: null,
    };
    await request(app).put(`${prefix}/fixed-plans`).set(manager1).send(fixed).expect(200);
    const created = await request(app)
      .post(`${prefix}/plan-overrides`)
      .set(manager1)
      .send({
        warehouseId: counterId,
        inventoryItemId: itemId,
        extraCups: 5,
        extraQuantity: "8",
        startDate: today,
        endDate: later(2),
        reason: "Busy weekend",
      })
      .expect(201);
    const overrideId = z.uuid().parse(created.body.data.id);
    expect(
      (
        await db.inventoryFixedPlan.findUniqueOrThrow({
          where: {
            warehouseId_inventoryItemId: { warehouseId: counterId, inventoryItemId: itemId },
          },
        })
      ).fixedQuantity.toFixed(3),
    ).toBe("20.000");
    await request(app)
      .post(`${prefix}/plan-overrides/${overrideId}/promote`)
      .set(manager1)
      .send({ lockVersion: 0 })
      .expect(200);
    await request(app)
      .post(`${prefix}/plan-overrides/${overrideId}/promote`)
      .set(manager1)
      .send({ lockVersion: 0 })
      .expect(409);
    expect(
      (
        await db.inventoryFixedPlan.findUniqueOrThrow({
          where: {
            warehouseId_inventoryItemId: { warehouseId: counterId, inventoryItemId: itemId },
          },
        })
      ).fixedQuantity.toFixed(3),
    ).toBe("28.000");
    await request(app)
      .put(`${prefix}/stock-policy`)
      .set(manager1)
      .send({ warehouseId: counterId, inventoryItemId: itemId, minimum: "12.5", lockVersion: null })
      .expect(200);
    await request(app)
      .put(`${prefix}/stock-policy`)
      .set(manager2)
      .send({ warehouseId: counterId, inventoryItemId: itemId, minimum: "1", lockVersion: 0 })
      .expect(404);
    const balances = await request(app)
      .get(`${prefix}/balances?warehouseId=${counterId}&inventoryItemId=${itemId}`)
      .set(manager1)
      .expect(200);
    expect(balances.body.data[0]).toMatchObject({
      minimum: "12.500",
      available: "9.000",
      low: true,
    });
  });

  it("approves plans and reconciliations atomically with a different actor", async () => {
    const planResponse = await request(app)
      .post(`${prefix}/plans`)
      .set(manager1)
      .send({
        code: key("PLAN"),
        warehouseId: counterId,
        date: today,
        shift: "PM",
        expectedCups: 10,
        lines: [{ inventoryItemId: outputId, quantity: "10" }],
      })
      .expect(201);
    const planId = z.uuid().parse(planResponse.body.data.id);
    const planLineId = z.uuid().parse(planResponse.body.data.lines[0].id);
    await request(app)
      .post(`${prefix}/plans/${planId}/submit`)
      .set(manager1)
      .send({ lockVersion: 0 })
      .expect(200);
    const approval = { lockVersion: 1, lines: [{ id: planLineId, approvedQuantity: "8" }] };
    await request(app)
      .post(`${prefix}/plans/${planId}/approve`)
      .set(manager1)
      .send(approval)
      .expect(403);
    await request(app)
      .post(`${prefix}/plans/${planId}/approve`)
      .set(admin)
      .send(approval)
      .expect(200);
    const counterLot = await db.inventoryLot.findFirstOrThrow({
      where: { warehouseId: counterId, inventoryItemId: itemId },
    });
    const managerUser = await db.user.findUniqueOrThrow({
      where: { email: "manager1@example.test" },
    });
    const rec = await request(app)
      .post(`${prefix}/reconciliations`)
      .set(manager1)
      .send({
        warehouseId: counterId,
        date: today,
        shift: key("SHIFT"),
        openerId: managerUser.id,
        lines: [
          {
            lotId: counterLot.id,
            lotVersion: counterLot.lockVersion,
            counted: "8.5",
            reason: "End of shift count",
          },
        ],
      })
      .expect(201);
    const recId = z.uuid().parse(rec.body.data.id);
    await request(app)
      .post(`${prefix}/reconciliations/${recId}/submit`)
      .set(manager1)
      .send({ lockVersion: 0 })
      .expect(200);
    await request(app)
      .post(`${prefix}/reconciliations/${recId}/approve`)
      .set(manager1)
      .send({ lockVersion: 1 })
      .expect(403);
    await request(app)
      .post(`${prefix}/reconciliations/${recId}/approve`)
      .set(admin)
      .send({ lockVersion: 1 })
      .expect(200);
    expect(
      (await db.inventoryLot.findUniqueOrThrow({ where: { id: counterLot.id } })).quantity.toFixed(
        3,
      ),
    ).toBe("8.500");
    await request(app)
      .post(`${prefix}/reconciliations/${recId}/approve`)
      .set(admin)
      .send({ lockVersion: 1 })
      .expect(409);
  });

  it("rolls stock, ledger and receipt back when audit fails", async () => {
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
    const code = key("ROLLBACK");
    await expect(
      service.receiveStock(
        { sessionId: randomUUID(), subjectId: actor.id, kind: "STAFF" },
        {
          code,
          warehouseId: centralId,
          document: "Test rollback",
          note: "",
          lines: [
            {
              inventoryItemId: itemId,
              lotCode: code,
              quantity: "1",
              unitCost: "1",
              manufactureDate: today,
              expiryDate: later(20),
              quality: "PASS",
              note: "",
            },
          ],
        },
      ),
    ).rejects.toThrow("Audit unavailable");
    expect(await db.inventoryReceipt.count({ where: { code } })).toBe(0);
    expect(await db.inventoryLot.count({ where: { code } })).toBe(0);
  });

  it("edits, withdraws and deletes unapproved reconciliations without changing stock", async () => {
    const source = await db.inventoryLot.findFirstOrThrow({
      where: { warehouseId: counterId, inventoryItemId: itemId },
    });
    const actor = await db.user.findUniqueOrThrow({ where: { email: "manager1@example.test" } });
    const input = {
      warehouseId: counterId,
      date: today,
      shift: key("EDIT"),
      openerId: actor.id,
      lines: [
        { lotId: source.id, lotVersion: source.lockVersion, counted: "7", reason: "Draft count" },
      ],
    };
    const created = await request(app)
      .post(`${prefix}/reconciliations`)
      .set(manager1)
      .send(input)
      .expect(201);
    const id = z.uuid().parse(created.body.data.id);
    const countId = z.uuid().parse(created.body.data.countIds[0]);
    await request(app).post(`${prefix}/counts/${countId}/approve`).set(admin).send({}).expect(409);
    await request(app)
      .patch(`${prefix}/reconciliations/${id}`)
      .set(manager1)
      .send({ ...input, lockVersion: 0, lines: [{ ...input.lines[0], counted: "7.5" }] })
      .expect(200);
    await request(app)
      .patch(`${prefix}/reconciliations/${id}`)
      .set(manager1)
      .send({ ...input, lockVersion: 0 })
      .expect(409);
    await request(app)
      .post(`${prefix}/reconciliations/${id}/submit`)
      .set(manager1)
      .send({ lockVersion: 1 })
      .expect(200);
    await request(app)
      .post(`${prefix}/reconciliations/${id}/withdraw`)
      .set(manager1)
      .send({ lockVersion: 2 })
      .expect(200);
    await request(app)
      .delete(`${prefix}/reconciliations/${id}`)
      .set(manager1)
      .send({ lockVersion: 3 })
      .expect(200);
    await request(app).get(`${prefix}/reconciliations/${id}`).set(manager1).expect(404);
    expect(
      (await db.inventoryLot.findUniqueOrThrow({ where: { id: source.id } })).quantity.toFixed(3),
    ).toBe(source.quantity.toFixed(3));
    expect(
      await db.auditLog.count({ where: { targetId: id, action: "IN_RECONCILIATION_DELETED" } }),
    ).toBe(1);
  });

  it("enforces FEFO and saved settings, and supplies a blind count sheet", async () => {
    const younger = await lot("5", { expiryDate: later(60) });
    const issue = {
      lotId: younger.id,
      lockVersion: 0,
      quantity: "1",
      kind: "USE",
      reason: "Manual lot selection",
    };
    await request(app).post(`${prefix}/issues`).set(admin).send(issue).expect(409);
    const original = await db.inventorySettings.findUnique({ where: { id: "inventory" } });
    const values = settingsValue.parse(original?.value ?? {});
    try {
      const saved = await request(app)
        .put(`${prefix}/settings`)
        .set(admin)
        .send({
          lockVersion: original?.lockVersion ?? null,
          value: { ...values, fefo: "WARN", countMode: "BLIND" },
        })
        .expect(200);
      await request(app)
        .put(`${prefix}/settings`)
        .set(manager1)
        .send({ lockVersion: saved.body.data.lockVersion, value: values })
        .expect(403);
      await request(app).post(`${prefix}/issues`).set(admin).send(issue).expect(201);
      const sheet = await request(app)
        .get(`${prefix}/count-sheet?warehouseId=${counterId}`)
        .set(manager1)
        .expect(200);
      expect(sheet.body.data.length).toBeGreaterThan(0);
      expect(sheet.body.data[0].quantity).toBeNull();
      expect(sheet.body.data[0]).not.toHaveProperty("unitCost");
      expect(sheet.body.data[0]).not.toHaveProperty("reservedQuantity");
    } finally {
      if (original)
        await db.inventorySettings.update({
          where: { id: "inventory" },
          data: { value: values, lockVersion: original.lockVersion },
        });
      else await db.inventorySettings.deleteMany({ where: { id: "inventory" } });
    }
  });

  it("mutes and restores threshold alerts without altering stock quantities", async () => {
    const input = {
      warehouseId: counterId,
      inventoryItemId: itemId,
      reason: "Temporary seasonal exception",
      isActive: true,
      lockVersion: null,
    };
    await request(app).put(`${prefix}/threshold-mutes`).set(manager2).send(input).expect(404);
    await request(app).put(`${prefix}/threshold-mutes`).set(manager1).send(input).expect(200);
    const muted = await request(app)
      .get(`${prefix}/balances?warehouseId=${counterId}&inventoryItemId=${itemId}`)
      .set(manager1)
      .expect(200);
    expect(muted.body.data[0]).toMatchObject({ alertMuted: true, low: true, available: "8.500" });
    await request(app)
      .put(`${prefix}/threshold-mutes`)
      .set(manager1)
      .send({ ...input, isActive: false, lockVersion: 0 })
      .expect(200);
    const restored = await request(app)
      .get(`${prefix}/balances?warehouseId=${counterId}&inventoryItemId=${itemId}`)
      .set(manager1)
      .expect(200);
    expect(restored.body.data[0].alertMuted).toBe(false);
    expect(restored.body.data[0].available).toBe("8.500");
  });

  it("combines fixed plans and effective temporary supplements in a date matrix", async () => {
    await request(app)
      .post(`${prefix}/plan-overrides`)
      .set(manager1)
      .send({
        warehouseId: counterId,
        inventoryItemId: itemId,
        extraCups: 2,
        extraQuantity: "3.125",
        startDate: today,
        endDate: today,
        reason: "One-day peak",
      })
      .expect(201);
    const result = await request(app)
      .get(
        `${prefix}/distribution-matrix?warehouseId=${counterId}&inventoryItemId=${itemId}&dateFrom=${today}&dateTo=${later(1)}`,
      )
      .set(manager1)
      .expect(200);
    expect(result.body.data).toEqual([
      expect.objectContaining({
        date: today,
        fixedQuantity: "28.000",
        extraQuantity: "3.125",
        totalQuantity: "31.125",
      }),
      expect.objectContaining({
        date: later(1),
        fixedQuantity: "28.000",
        extraQuantity: "0.000",
        totalQuantity: "28.000",
      }),
    ]);
    await request(app)
      .get(`${prefix}/distribution-matrix?dateFrom=${today}&dateTo=${later(40)}`)
      .set(admin)
      .expect(422);
  });

  it("rejects unauthenticated readers, untrusted writes and invalid stock at the database", async () => {
    await request(app).get(`${prefix}/lots`).expect(401);
    await request(app)
      .post(`${prefix}/receipts`)
      .set({ Authorization: admin.Authorization ?? "" })
      .send({})
      .expect(403);
    await expect(
      db.inventoryLot.create({
        data: {
          code: key("NEG"),
          inventoryItemId: itemId,
          warehouseId: centralId,
          quantity: "-1",
          unitCost: "1",
          quality: "PASS",
        },
      }),
    ).rejects.toThrow();
    await expect(
      db.inventoryLot.create({
        data: {
          code: key("RESERVED"),
          inventoryItemId: itemId,
          warehouseId: centralId,
          quantity: "1",
          reservedQuantity: "2",
          unitCost: "1",
          quality: "PASS",
        },
      }),
    ).rejects.toThrow();
  });
});
