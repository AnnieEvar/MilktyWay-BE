import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import pino from "pino";
import { randomUUID } from "node:crypto";
import { createApp } from "../../src/app.js";
import { loadConfig } from "../../src/config/env.js";
import { createContainer } from "../../src/bootstrap/container.js";
import { createPrismaClient } from "../../src/shared/infrastructure/database/prisma-client.js";

// OR-3 invoices (doc/modules/order/07-stock-and-invoices.md §4). Branches IVA/IVB belong to
// this file only.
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
  ACCESS_TOKEN_SECRET: "i".repeat(64),
  OTP_HMAC_SECRET: "j".repeat(64),
  OTP_PROVIDER: "development",
});

let app: ReturnType<typeof createApp>;
const branch: Record<"A" | "B", string> = {} as never;
const as: Record<"admin" | "posA" | "mgrB", Record<string, string>> = {} as never;
const orders: Record<"paid" | "paid2" | "unpaid" | "cancelled", string> = {} as never;
let posA = "";
const api = (path: string) => `/api/v1${path}`;

async function login(email: string) {
  const response = await request(app)
    .post(api("/auth/login"))
    .set(browser)
    .send({ email, password: PASSWORD })
    .expect(200);
  return { ...browser, Authorization: `Bearer ${response.body.data.accessToken as string}` };
}
async function onlineOrder(
  key: string,
  status: "COMPLETED" | "CANCELLED" | "DELIVERING",
  paymentStatus: "PAID" | "UNPAID" | "VOIDED",
) {
  const order = await db.order.create({
    data: {
      code: `IV-${key}`,
      queueNumber: 9700 + Number(key.slice(1)),
      businessDate: new Date(new Date().toISOString().slice(0, 10) + "T00:00:00.000Z"),
      branchId: branch.A,
      channel: "ONLINE",
      status,
      cancelReason: status === "CANCELLED" ? "STORE_CANCELLED" : null,
      cancelledAt: status === "CANCELLED" ? new Date() : null,
      paymentMethod: "COD",
      paymentStatus,
      recipientName: "Khách Hóa Đơn",
      recipientPhone: "0955000001",
      deliveryAddress: "9 Pasteur, Quận 3",
      subtotalVnd: 100_000,
      memberDiscountVnd: 5_000,
      promotionDiscountVnd: 10_000,
      shippingFeeVnd: 15_000,
      totalVnd: 100_000,
      idempotencyKey: `iv-${randomUUID()}`,
      requestHash: "iv",
    },
  });
  return order.id;
}
const issue = (orderId: string, body: Record<string, unknown> = {}, auth = as.posA) =>
  request(app)
    .post(api(`/orders/${orderId}/invoice`))
    .set(auth)
    .send(body);

beforeAll(async () => {
  const container = await createContainer(config, runtime);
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
  for (const name of ["A", "B"] as const)
    branch[name] = (
      await db.branch.create({
        data: { code: `IV${name}`, name: `Chi nhánh HĐ ${name}`, address: `${name} Lê Duẩn` },
      })
    ).id;
  const passwordHash = await container.passwords.hash(PASSWORD);
  const since = new Date(Date.now() - 86_400_000);
  for (const [code, role, branchId] of [
    ["IV-POS-A", "POS_STAFF", branch.A],
    ["IV-MGR-B", "BRANCH_MANAGER", branch.B],
  ] as const) {
    const user = await db.user.create({
      data: {
        employeeCode: code,
        fullName: code,
        email: `${code.toLowerCase()}@example.test`,
        passwordHash,
        role,
        assignments: { create: { branchId, startedAt: since } },
      },
    });
    if (code === "IV-POS-A") posA = user.id;
  }
  as.admin = await login("admin@example.test");
  as.posA = await login("iv-pos-a@example.test");
  as.mgrB = await login("iv-mgr-b@example.test");
  orders.paid = await onlineOrder("O1", "COMPLETED", "PAID");
  orders.paid2 = await onlineOrder("O2", "COMPLETED", "PAID");
  orders.unpaid = await onlineOrder("O3", "DELIVERING", "UNPAID");
  orders.cancelled = await onlineOrder("O4", "CANCELLED", "VOIDED");
});

afterAll(async () => {
  await runtime.$disconnect();
  await db.$disconnect();
});

describe("OR-3 invoices", () => {
  it("AT-IV-01 issues one numbered invoice per paid order", async () => {
    const first = await issue(orders.paid, {
      buyer: { name: "Công ty TNHH Trà", taxCode: "0312345678", address: "1 Lê Lợi", email: null },
    }).expect(201);
    expect(first.body.data).toMatchObject({
      code: "HD-IVA-000001",
      orderCode: "IV-O1",
      branch: { code: "IVA", address: "A Lê Duẩn" },
      issuedBy: { id: posA },
      buyer: { name: "Công ty TNHH Trà", taxCode: "0312345678" },
      subtotalVnd: 100_000,
      discountVnd: 15_000,
      shippingFeeVnd: 15_000,
      totalVnd: 100_000,
      refundedVnd: 0,
      netTotalVnd: 100_000,
    });
    const again = await issue(orders.paid, { buyer: { name: "Khác" } }).expect(200);
    expect(again.body.data).toMatchObject({
      id: first.body.data.id,
      buyer: { name: "Công ty TNHH Trà" },
    });
    const second = await issue(orders.paid2).expect(201);
    expect(second.body.data.code).toBe("HD-IVA-000002");
    expect(second.body.data.buyer).toEqual({
      name: null,
      taxCode: null,
      address: null,
      email: null,
    });
  });

  it("AT-IV-02 refuses unpaid and cancelled orders and invalid tax codes", async () => {
    expect((await issue(orders.unpaid).expect(409)).body.error.code).toBe("OR_NOT_INVOICEABLE");
    expect((await issue(orders.cancelled).expect(409)).body.error.code).toBe("OR_NOT_INVOICEABLE");
    await issue(orders.unpaid, { buyer: { taxCode: "123" } }).expect(422);
    // Another branch reads the order as missing (BR-21), like GET /orders/:id.
    await issue(orders.paid, {}, as.mgrB).expect(404);
  });

  it("AT-IV-03 lists, reads by code and shows live refunds", async () => {
    const payment = await db.payment.create({
      data: { orderId: orders.paid, method: "COD", status: "SUCCEEDED", amountVnd: 100_000 },
    });
    await db.refund.create({
      data: {
        paymentId: payment.id,
        amountVnd: 20_000,
        reason: "Trả một ly",
        approvedById: posA,
        idempotencyKey: `iv-refund-${randomUUID()}`,
      },
    });
    const list = await request(app)
      .get(api(`/invoices?branchId=${branch.A}&q=IV-O1`))
      .set(as.admin)
      .expect(200);
    expect(list.body.meta.total).toBe(1);
    expect(list.body.data[0]).toMatchObject({
      code: "HD-IVA-000001",
      refundedVnd: 20_000,
      netTotalVnd: 80_000,
    });
    const own = await request(app).get(api("/invoices")).set(as.posA).expect(200);
    expect(own.body.meta.total).toBe(2);
    const other = await request(app).get(api("/invoices")).set(as.mgrB).expect(200);
    expect(other.body.meta.total).toBe(0);
    const detail = await request(app).get(api("/invoices/hd-iva-000001")).set(as.posA).expect(200);
    expect(detail.body.data.order).toMatchObject({ id: orders.paid, code: "IV-O1" });
    await request(app).get(api("/invoices/HD-IVA-000001")).set(as.mgrB).expect(404);
    const byOrder = await request(app)
      .get(api(`/orders/${orders.paid2}/invoice`))
      .set(as.posA)
      .expect(200);
    expect(byOrder.body.data.code).toBe("HD-IVA-000002");
    await request(app)
      .get(api(`/orders/${orders.unpaid}/invoice`))
      .set(as.posA)
      .expect(404);
  });
});
