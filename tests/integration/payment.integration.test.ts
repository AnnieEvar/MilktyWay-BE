import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import pino from "pino";
import { randomUUID } from "node:crypto";
import { createApp } from "../../src/app.js";
import { createContainer } from "../../src/bootstrap/container.js";
import { loadConfig } from "../../src/config/env.js";
import { createPrismaClient } from "../../src/shared/infrastructure/database/prisma-client.js";
import { Prisma } from "../../src/generated/prisma/client.js";

const runtimeUrl = process.env.TEST_DATABASE_URL;
const adminUrl = process.env.TEST_ADMIN_DATABASE_URL;
if (!runtimeUrl || !adminUrl) throw new Error("Run npm run test:integration.");
const db = createPrismaClient(adminUrl);
const runtime = createPrismaClient(runtimeUrl, 10);
const browser = { Origin: "http://localhost:1800", "X-Requested-With": "MilktyWay" };
const mockBrowser = { Origin: "http://localhost:3000", "X-Requested-With": "MilktyWay" };
const config = loadConfig({
  NODE_ENV: "test",
  DATABASE_URL: runtimeUrl,
  ACCESS_TOKEN_SECRET: "payment-access".repeat(5),
  OTP_HMAC_SECRET: "payment-otp".repeat(6),
  OTP_PROVIDER: "development",
  PAYMENT_MOCK_ENABLED: "true",
});
let now = new Date();
let app: ReturnType<typeof createApp>;
let disabledApp: ReturnType<typeof createApp>;
let container: Awaited<ReturnType<typeof createContainer>>;
let branchId: string;
let terminalId: string;
let shiftId: string;
let variantId: string;
let pos: Record<string, string>;
let manager: Record<string, string>;
let otherManager: Record<string, string>;
const mailbox = new Map<string, { code: string }>();
const api = (path: string) => `/api/v1${path}`;
const key = () => ({ "Idempotency-Key": randomUUID() });
const lines = () => [{ variantId, quantity: 1 }];
async function closeShiftFixture(id: string, closingCashVnd: number) {
  const { openedAt, openedById } = await db.cashShift.findUniqueOrThrow({ where: { id } });
  await db.cashShift.update({
    where: { id }, data: { closedAt: openedAt, closedById: openedById, closingCashVnd },
  });
}

async function login(email: string) {
  const result = await request(app)
    .post(api("/auth/login"))
    .set(browser)
    .send({ email, password: "Test-password-2026!" })
    .expect(200);
  return { ...browser, Authorization: `Bearer ${result.body.data.accessToken as string}` };
}
async function online(method = "BANK_TRANSFER", auth: Record<string, string> = browser) {
  const quote = await request(app)
    .post(api("/orders/quote"))
    .set(auth)
    .send({ branchId, channel: "ONLINE", lines: lines() })
    .expect(200);
  const response = await request(app)
    .post(api("/orders"))
    .set(auth)
    .set(key())
    .send({
      branchId,
      lines: lines(),
      expectedTotalVnd: quote.body.data.totalVnd,
      paymentMethod: method,
      recipient: { name: "KhÃ¡ch kiá»ƒm thá»­", phone: "0909888777", address: "12 Nguyá»…n Huá»‡, TP.HCM" },
    })
    .expect(201);
  return {
    order: response.body.data,
    access: { ...browser, "X-Order-Token": response.body.data.paymentAccessToken as string },
  };
}
async function pending(method = "BANK_TRANSFER") {
  const placed = await online(method);
  const response = await request(app)
    .post(api(`/orders/${placed.order.id}/payments`))
    .set(placed.access)
    .set(key())
    .send({ method })
    .expect(201);
  return {
    ...placed,
    payment: response.body.data,
    token: new URL(response.body.data.checkoutUrl).hash.slice(1),
  };
}
async function cashOrder() {
  const quote = await request(app)
    .post(api("/orders/quote"))
    .set(pos)
    .send({ branchId, channel: "COUNTER", lines: lines() })
    .expect(200);
  return (
    await request(app)
      .post(api("/pos/orders"))
      .set(pos)
      .set(key())
      .send({
        terminalId,
        channel: "COUNTER",
        lines: lines(),
        expectedTotalVnd: quote.body.data.totalVnd,
        payment: { method: "CASH", defer: true },
      })
      .expect(201)
  ).body.data;
}

beforeAll(async () => {
  container = await createContainer(config, runtime, {
    clock: () => now,
    otp: {
      deliver: async (input) => {
        mailbox.set(input.challengeId, input);
      },
    },
  });
  const deps = { config, ...container, logger: pino({ enabled: false }), ready: async () => {} };
  app = createApp(deps);
  disabledApp = createApp({ ...deps, config: { ...config, PAYMENT_MOCK_ENABLED: false } });
  await db.rateLimitBucket.deleteMany();
  branchId = (await db.branch.create({ data: { code: "PAA", name: "Payment test branch" } })).id;
  terminalId = (await db.posTerminal.create({ data: { branchId, code: "Q1" } })).id;
  const passwordHash = await container.passwords.hash("Test-password-2026!");
  for (const [code, role, terminal] of [
    ["PA-POS", "POS_STAFF", terminalId],
    ["PA-MGR", "BRANCH_MANAGER", null],
  ] as const)
    await db.user.create({
      data: {
        employeeCode: code,
        role,
        fullName: code,
        email: `${code.toLowerCase()}@example.test`,
        passwordHash,
        assignments: {
          create: {
            branchId,
            terminalId: terminal,
            startedAt: new Date(now.getTime() - 86_400_000),
          },
        },
      },
    });
  pos = await login("pa-pos@example.test");
  manager = await login("pa-mgr@example.test");
  otherManager = await login("manager2@example.test");
  shiftId = (
    await request(app)
      .post(api("/cash-shifts/open"))
      .set(manager)
      .send({ terminalId, openingCashVnd: 100_000 })
      .expect(201)
  ).body.data.id;
  const variant = await db.productVariant.findUnique({ where: { sku: "TS01-M" } });
  if (!variant) throw new Error("Missing catalog seed.");
  variantId = variant.id;
});
afterAll(async () => {
  await runtime.$disconnect();
  await db.$disconnect();
});

describe("simulated payments", () => {
  it("creates a QR checkout and settles a guest order exactly once under concurrent clicks", async () => {
    const { order, access } = await online();
    expect(order.status).toBe("AWAITING_PAYMENT");
    const idempotency = key();
    const path = api(`/orders/${order.id}/payments`);
    const created = await request(app)
      .post(path)
      .set(access)
      .set(idempotency)
      .send({ method: "BANK_TRANSFER" })
      .expect(201);
    const payment = created.body.data;
    expect(payment.amountVnd).toBe(order.totalVnd);
    expect(payment.qrDataUrl).toMatch(/^data:image\/png;base64,/);
    const checkout = new URL(payment.checkoutUrl);
    expect(checkout.pathname).toBe(`/payments/mock/${payment.id}`);
    expect(checkout.search).toBe("");
    await request(app).get(checkout.pathname).expect(200).expect("Content-Type", /html/);
    const script = await request(app).get("/payments/mock/app.js").expect(200);
    expect(script.text).toContain("SUCCEEDED");
    expect(
      (
        await request(app)
          .post(path)
          .set(access)
          .set(idempotency)
          .send({ method: "BANK_TRANSFER" })
          .expect(200)
      ).body.data.id,
    ).toBe(payment.id);
    await request(app).post(path).set(access).set(idempotency).send({ method: "MOMO" }).expect(409);
    await request(app)
      .post(path)
      .set(access)
      .set(key())
      .send({ method: "BANK_TRANSFER" })
      .expect(409);
    await request(app)
      .post(path)
      .set(access)
      .set(key())
      .send({ method: "BANK_TRANSFER", amountVnd: 1 })
      .expect(422);
    const mock = api(`/payments/${payment.id}/mock`);
    await request(app)
      .post(mock)
      .set(mockBrowser)
      .send({ token: "x".repeat(43), outcome: "SUCCEEDED" })
      .expect(404);
    await request(app)
      .post(mock)
      .set({ ...mockBrowser, Origin: "https://evil.example" })
      .send({ token: checkout.hash.slice(1), outcome: "SUCCEEDED" })
      .expect(403);
    const results = await Promise.all(
      [1, 2, 3].map(() =>
        request(app)
          .post(mock)
          .set(mockBrowser)
          .send({ token: checkout.hash.slice(1), outcome: "SUCCEEDED" }),
      ),
    );
    expect(results.map((r) => r.status)).toEqual([200, 200, 200]);
    const updated = await db.order.findUniqueOrThrow({ where: { id: order.id } });
    expect(updated).toMatchObject({
      status: "PENDING_CONFIRMATION",
      paymentStatus: "PAID",
      paymentDueAt: null,
    });
    expect(updated.confirmDueAt?.getTime()).toBe(now.getTime() + 5 * 60_000);
    expect(await db.payment.count({ where: { orderId: order.id, status: "SUCCEEDED" } })).toBe(1);
    expect(
      await db.orderStatusEvent.count({
        where: { orderId: order.id, reason: "PAYMENT_SUCCEEDED" },
      }),
    ).toBe(1);
    await request(app)
      .post(mock)
      .set(mockBrowser)
      .send({ token: checkout.hash.slice(1), outcome: "FAILED" })
      .expect(409);
    expect(
      (
        await request(app)
          .get(api(`/payments/${payment.id}`))
          .set(access)
          .expect(200)
      ).body.data.status,
    ).toBe("SUCCEEDED");
    await request(app)
      .get(api(`/orders/${order.id}/payments`))
      .expect(404);
    await request(app)
      .get(api(`/orders/${order.id}/payments`))
      .set(otherManager)
      .expect(404);
    await request(app)
      .get(api(`/orders/${order.id}/payments`))
      .set({ ...browser, "X-Order-Token": "bad-token" })
      .expect(404);
  });

  it("supports failure, cancellation and retry without treating an old session as successful", async () => {
    const { order, payment, token, access } = await pending("MOMO");
    const mock = api(`/payments/${payment.id}/mock`);
    await request(app).post(mock).set(mockBrowser).send({ token, outcome: "FAILED" }).expect(200);
    expect((await db.order.findUniqueOrThrow({ where: { id: order.id } })).paymentStatus).toBe(
      "UNPAID",
    );
    const second = (
      await request(app)
        .post(api(`/orders/${order.id}/payments`))
        .set(access)
        .set(key())
        .send({ method: "MOMO" })
        .expect(201)
    ).body.data;
    await request(app)
      .post(api(`/payments/${second.id}/cancel`))
      .set(access)
      .send({})
      .expect(200);
    await request(app)
      .post(api(`/payments/${second.id}/cancel`))
      .set(access)
      .send({})
      .expect(200);
    await request(app)
      .post(api(`/payments/${second.id}/mock`))
      .set(mockBrowser)
      .send({ token: new URL(second.checkoutUrl).hash.slice(1), outcome: "SUCCEEDED" })
      .expect(409);
    expect(await db.payment.count({ where: { orderId: order.id, status: "SUCCEEDED" } })).toBe(0);
  });

  it("lets assigned staff confirm cash, validates tender, and reconciles net cash", async () => {
    const order = await cashOrder();
    expect(order.status).toBe("AWAITING_PAYMENT");
    const response = await request(app)
      .post(api(`/orders/${order.id}/payments`))
      .set(pos)
      .set(key())
      .send({ method: "CASH" })
      .expect(201);
    const payment = response.body.data;
    expect(payment.checkoutUrl).toBeNull();
    const path = api(`/payments/${payment.id}/confirm`);
    await request(app).post(path).set(browser).send({ tenderedVnd: order.totalVnd }).expect(401);
    await request(app)
      .post(path)
      .set(otherManager)
      .send({ tenderedVnd: order.totalVnd })
      .expect(404);
    await request(app)
      .post(path)
      .set(pos)
      .send({ tenderedVnd: order.totalVnd - 1 })
      .expect(422);
    expect((await db.payment.findUniqueOrThrow({ where: { id: payment.id } })).status).toBe(
      "PENDING",
    );
    const confirmed = await request(app)
      .post(path)
      .set(pos)
      .send({ tenderedVnd: order.totalVnd + 10_000 })
      .expect(200);
    expect(confirmed.body.data).toMatchObject({ status: "SUCCEEDED", changeVnd: 10_000 });
    await request(app)
      .post(path)
      .set(pos)
      .send({ tenderedVnd: order.totalVnd + 10_000 })
      .expect(200);
    expect((await db.order.findUniqueOrThrow({ where: { id: order.id } })).status).toBe(
      "CONFIRMED",
    );
    const reconciliation = (
      await request(app)
        .get(api(`/cash-shifts/${shiftId}/reconciliation`))
        .set(pos)
        .expect(200)
    ).body.data;
    expect(reconciliation.expectedCashVnd).toBe(100_000 + order.totalVnd);
    await request(app)
      .post(api(`/payments/${payment.id}/verify`))
      .set(pos)
      .send({ note: "POS cannot verify" })
      .expect(403);
  });

  it("supports manager verification of a pending transfer and rejects cross-branch collection", async () => {
    const { order } = await online();
    await request(app)
      .post(api(`/orders/${order.id}/payments`))
      .set(otherManager)
      .set(key())
      .send({ method: "BANK_TRANSFER", shiftId })
      .expect(404);
    const payment = (
      await request(app)
        .post(api(`/orders/${order.id}/payments`))
        .set(manager)
        .set(key())
        .send({ method: "BANK_TRANSFER", shiftId })
        .expect(201)
    ).body.data;
    await request(app)
      .post(api(`/payments/${payment.id}/verify`))
      .set(manager)
      .send({})
      .expect(422);
    await request(app)
      .post(api(`/payments/${payment.id}/verify`))
      .set(manager)
      .send({ note: "ÄÃ£ xÃ¡c nháº­n chuyá»ƒn khoáº£n giáº£ láº­p" })
      .expect(200);
    expect(
      await db.auditLog.count({ where: { targetId: payment.id, action: "PAYMENT_CONFIRMED" } }),
    ).toBe(1);
  });

  it("refunds once per key and prevents concurrent refunds exceeding the payment", async () => {
    const { order, payment, token } = await pending();
    await request(app)
      .post(api(`/payments/${payment.id}/mock`))
      .set(mockBrowser)
      .send({ token, outcome: "SUCCEEDED" })
      .expect(200);
    // Use real OR lifecycle to ensure prepaid completion does not collect COD again.
    await request(app)
      .post(api(`/orders/${order.id}/accept`))
      .set(pos)
      .send({ expectedStatus: "PENDING_CONFIRMATION" })
      .expect(200);
    for (const [action, expectedStatus] of [
      ["START", "CONFIRMED"],
      ["READY", "PREPARING"],
      ["DISPATCH", "READY"],
      ["COMPLETE", "DELIVERING"],
    ])
      await request(app)
        .post(api(`/orders/${order.id}/progress`))
        .set(pos)
        .send({ action, expectedStatus })
        .expect(200);
    const path = api(`/payments/${payment.id}/refunds`);
    const part = Math.floor(payment.amountVnd / 2);
    const headers = key();
    const input = { amountVnd: part, reason: "HoÃ n giáº£ láº­p láº§n má»™t" };
    const first = (await request(app).post(path).set(manager).set(headers).send(input).expect(201))
      .body.data;
    expect(
      (await request(app).post(path).set(manager).set(headers).send(input).expect(200)).body.data
        .id,
    ).toBe(first.id);
    await request(app).post(path).set(pos).set(key()).send(input).expect(403);
    const rest = payment.amountVnd - part;
    const results = await Promise.all(
      [1, 2].map(() =>
        request(app)
          .post(path)
          .set(manager)
          .set(key())
          .send({ amountVnd: rest, reason: "HoÃ n pháº§n cÃ²n láº¡i" }),
      ),
    );
    expect(results.map((r) => r.status).sort()).toEqual([201, 422]);
    expect(
      (await db.refund.aggregate({ where: { paymentId: payment.id }, _sum: { amountVnd: true } }))
        ._sum.amountVnd,
    ).toBe(payment.amountVnd);
    expect((await db.order.findUniqueOrThrow({ where: { id: order.id } })).paymentStatus).toBe(
      "REFUNDED",
    );
    expect(await db.payment.count({ where: { orderId: order.id, status: "SUCCEEDED" } })).toBe(1);
  });

  it("does not serve the demo when disabled and expires unpaid orders without collection", async () => {
    const { order, payment, token } = await pending();
    await request(disabledApp).get(`/payments/mock/${payment.id}`).expect(404);
    await request(disabledApp)
      .post(api(`/payments/${payment.id}/mock`))
      .set(mockBrowser)
      .send({ token, outcome: "SUCCEEDED" })
      .expect(404);
    const original = now;
    now = new Date(now.getTime() + 15 * 60_000);
    try {
      const result = await request(app)
        .post(api(`/payments/${payment.id}/mock`))
        .set(mockBrowser)
        .send({ token, outcome: "SUCCEEDED" })
        .expect(200);
      expect(result.body.data).toMatchObject({
        status: "FAILED",
        failureReason: "PAYMENT_EXPIRED",
      });
      await container.orderService.expireConfirmations();
      expect(await db.order.findUniqueOrThrow({ where: { id: order.id } })).toMatchObject({
        status: "CANCELLED",
        cancelReason: "PAYMENT_EXPIRED",
        paymentStatus: "UNPAID",
      });
    } finally {
      now = original;
    }
  });

  it("enforces customer ownership and revokes earned loyalty points once after full refund", async () => {
    const customer = async (phone: string) => {
      const challenge = await request(app)
        .post(api("/customers/otp/request"))
        .set(browser)
        .send({ phone })
        .expect(202);
      const message = mailbox.get(challenge.body.data.challengeId);
      if (!message) throw new Error("OTP not delivered.");
      const verified = await request(app)
        .post(api("/customers/otp/verify"))
        .set(browser)
        .send({ challengeId: challenge.body.data.challengeId, code: message.code })
        .expect(200);
      return { ...browser, Authorization: `Bearer ${verified.body.data.accessToken as string}` };
    };
    const owner = await customer("0900000001");
    const outsider = await customer("0900000002");
    const { order } = await online("BANK_TRANSFER", owner);
    await request(app)
      .get(api(`/orders/${order.id}/payments`))
      .set(outsider)
      .expect(404);
    await request(app)
      .post(api(`/orders/${order.id}/payments`))
      .set(outsider)
      .set(key())
      .send({ method: "BANK_TRANSFER" })
      .expect(404);
    const payment = (
      await request(app)
        .post(api(`/orders/${order.id}/payments`))
        .set(owner)
        .set(key())
        .send({ method: "BANK_TRANSFER" })
        .expect(201)
    ).body.data;
    await request(app)
      .post(api(`/payments/${payment.id}/mock`))
      .set(mockBrowser)
      .send({ token: new URL(payment.checkoutUrl).hash.slice(1), outcome: "SUCCEEDED" })
      .expect(200);
    await request(app)
      .post(api(`/orders/${order.id}/accept`))
      .set(pos)
      .send({ expectedStatus: "PENDING_CONFIRMATION" })
      .expect(200);
    for (const [action, expectedStatus] of [
      ["START", "CONFIRMED"],
      ["READY", "PREPARING"],
      ["DISPATCH", "READY"],
      ["COMPLETE", "DELIVERING"],
    ])
      await request(app)
        .post(api(`/orders/${order.id}/progress`))
        .set(pos)
        .send({ action, expectedStatus })
        .expect(200);
    const earned = await db.loyaltyTransaction.findFirstOrThrow({
      where: { orderId: order.id, type: "EARN" },
    });
    const headers = key();
    const input = { amountVnd: payment.amountVnd, reason: "HoÃ n toÃ n bá»™ Ä‘Æ¡n thÃ nh viÃªn" };
    await request(app)
      .post(api(`/payments/${payment.id}/refunds`))
      .set(manager)
      .set(headers)
      .send(input)
      .expect(201);
    await request(app)
      .post(api(`/payments/${payment.id}/refunds`))
      .set(manager)
      .set(headers)
      .send(input)
      .expect(200);
    const reversed = await db.loyaltyTransaction.findMany({
      where: { orderId: order.id, type: "REVOKE" },
    });
    expect(reversed).toHaveLength(1);
    expect(reversed[0]?.points).toBe(-earned.points);
    const history = (
      await request(app)
        .get(api(`/orders/${order.id}/payments`))
        .set(owner)
        .expect(200)
    ).body.data;
    expect(history[0].refunds[0]).not.toHaveProperty("idempotencyKey");
    expect(history[0]).not.toHaveProperty("requestHash");
  });

  it("rejects settlement after shift close and refunds active paid orders through a new cash shift", async () => {
    const order = await cashOrder();
    const payment = (
      await request(app)
        .post(api(`/orders/${order.id}/payments`))
        .set(pos)
        .set(key())
        .send({ method: "CASH" })
        .expect(201)
    ).body.data;
    await closeShiftFixture(shiftId, 100_000);
    const late = await request(app)
      .post(api(`/payments/${payment.id}/confirm`))
      .set(pos)
      .send({ tenderedVnd: order.totalVnd })
      .expect(409);
    expect(late.body.error.code).toBe("PA_SHIFT_CLOSED");
    await request(app)
      .post(api(`/payments/${payment.id}/cancel`))
      .set(pos)
      .send({})
      .expect(200);
    shiftId = (
      await request(app)
        .post(api("/cash-shifts/open"))
        .set(manager)
        .send({ terminalId, openingCashVnd: 200_000 })
        .expect(201)
    ).body.data.id;
    const next = (
      await request(app)
        .post(api(`/orders/${order.id}/payments`))
        .set(pos)
        .set(key())
        .send({ method: "CASH", shiftId })
        .expect(201)
    ).body.data;
    await request(app)
      .post(api(`/payments/${next.id}/confirm`))
      .set(pos)
      .send({ tenderedVnd: order.totalVnd })
      .expect(200);
    await closeShiftFixture(shiftId, 200_000 + order.totalVnd);
    await request(app)
      .post(api(`/orders/${order.id}/cancel`))
      .set(manager)
      .send({
        expectedStatus: "CONFIRMED",
        reason: "STORE_CANCELLED",
        note: "Cáº§n hoÃ n tiá»n sau Ä‘Ã³ng ca",
      })
      .expect(409);
    shiftId = (
      await request(app)
        .post(api("/cash-shifts/open"))
        .set(manager)
        .send({ terminalId, openingCashVnd: 200_000 })
        .expect(201)
    ).body.data.id;
    const refundPath = api(`/payments/${next.id}/refunds`);
    await request(app)
      .post(refundPath)
      .set(manager)
      .set(key())
      .send({ amountVnd: 1, reason: "KhÃ´ng hoÃ n má»™t pháº§n Ä‘Æ¡n Ä‘ang xá»­ lÃ½", shiftId })
      .expect(409);
    await request(app)
      .post(refundPath)
      .set(manager)
      .set(key())
      .send({ amountVnd: order.totalVnd, reason: "HoÃ n vÃ  há»§y Ä‘Æ¡n", shiftId })
      .expect(201);
    expect(await db.order.findUniqueOrThrow({ where: { id: order.id } })).toMatchObject({
      status: "CANCELLED",
      paymentStatus: "REFUNDED",
    });
    const reconciliation = (
      await request(app)
        .get(api(`/cash-shifts/${shiftId}/reconciliation`))
        .set(manager)
        .expect(200)
    ).body.data;
    expect(reconciliation.expectedCashVnd).toBe(200_000 - order.totalVnd);
  });
  it("POS-TERM-02 lets a cashier assigned to the branch only collect and reconcile there", async () => {
    const passwordHash = await container.passwords.hash("Test-password-2026!");
    const other = await db.branch.findFirstOrThrow({ where: { code: "CN02" } });
    for (const [code, at] of [
      ["PA-POS-BR", branchId],
      ["PA-POS-CN02", other.id],
    ] as const)
      await db.user.create({
        data: {
          employeeCode: code,
          role: "POS_STAFF",
          fullName: code,
          email: `${code.toLowerCase()}@example.test`,
          passwordHash,
          assignments: {
            create: { branchId: at, startedAt: new Date(now.getTime() - 86_400_000) },
          },
        },
      });
    const branchCashier = await login("pa-pos-br@example.test");
    const outsider = await login("pa-pos-cn02@example.test");
    const order = await cashOrder();
    await request(app)
      .post(api(`/orders/${order.id}/payments`))
      .set(outsider)
      .set(key())
      .send({ method: "CASH", shiftId })
      .expect(404);
    const payment = (
      await request(app)
        .post(api(`/orders/${order.id}/payments`))
        .set(branchCashier)
        .set(key())
        .send({ method: "CASH", shiftId })
        .expect(201)
    ).body.data;
    await request(app)
      .post(api(`/payments/${payment.id}/confirm`))
      .set(branchCashier)
      .send({ tenderedVnd: order.totalVnd })
      .expect(200);
    expect((await db.payment.findUniqueOrThrow({ where: { id: payment.id } })).shiftId).toBe(
      shiftId,
    );
    await request(app)
      .get(api(`/cash-shifts/${shiftId}/reconciliation`))
      .set(branchCashier)
      .expect(200);
    await request(app)
      .get(api(`/cash-shifts/${shiftId}/reconciliation`))
      .set(outsider)
      .expect(403);
  });

  it("POS-TERM-04 refuses a sale when the confirmed shift is no longer the open one", async () => {
    const quote = await request(app)
      .post(api("/orders/quote"))
      .set(pos)
      .send({ branchId, channel: "COUNTER", lines: lines() })
      .expect(200);
    const total: number = quote.body.data.totalVnd;
    const sell = (expectedShiftId: string | undefined, idempotencyKey = randomUUID()) =>
      request(app)
        .post(api("/pos/orders"))
        .set(pos)
        .set({ "Idempotency-Key": idempotencyKey })
        .send({
          terminalId,
          channel: "COUNTER",
          lines: lines(),
          expectedTotalVnd: total,
          payment: { method: "CASH", tenderedVnd: total },
          ...(expectedShiftId ? { expectedShiftId } : {}),
        });
    const first = shiftId;
    const sold = await sell(first).expect(201);
    expect((await db.order.findUniqueOrThrow({ where: { id: sold.body.data.id } })).shiftId).toBe(
      first,
    );

    // A sale written at A whose response was lost; then A closes and B opens.
    const lostKey = randomUUID();
    const lost = await sell(first, lostKey).expect(201);
    await closeShiftFixture(first, 100_000);
    shiftId = (
      await request(app)
        .post(api("/cash-shifts/open"))
        .set(manager)
        .send({ terminalId, openingCashVnd: 300_000 })
        .expect(201)
    ).body.data.id;
    const replay = await sell(first, lostKey).expect(200);
    expect(replay.body.data.id).toBe(lost.body.data.id);
    expect(await db.order.count({ where: { idempotencyKey: lostKey } })).toBe(1);

    const stale = await sell(first).expect(409);
    expect(stale.body.error).toMatchObject({
      code: "OR_SHIFT_NOT_OPEN",
      details: { currentShiftId: shiftId, handoverPending: false },
    });
    expect(await db.order.count({ where: { shiftId } })).toBe(0);
    expect(await db.payment.count({ where: { shiftId } })).toBe(0);

    // A shift waiting for its handover takes no more sales, confirmed or not.
    await db.cashShift.update({
      where: { id: shiftId },
      data: { handover: { id: randomUUID(), requesterId: randomUUID() } },
    });
    for (const expected of [shiftId, undefined]) {
      const waiting = await sell(expected).expect(409);
      expect(waiting.body.error).toMatchObject({
        code: "OR_SHIFT_NOT_OPEN",
        details: { currentShiftId: shiftId, handoverPending: true },
      });
    }
    await db.cashShift.update({ where: { id: shiftId }, data: { handover: Prisma.DbNull } });
    expect(await db.order.count({ where: { shiftId } })).toBe(0);

    const current = await sell(shiftId).expect(201);
    expect(current.body.data.shiftId).toBe(shiftId);
    await sell(undefined).expect(201);
  });
  it("M01 applies a manual discount within the seller's limit, with a reason and an audit row", async () => {
    const quote = (auth: Record<string, string>, body: Record<string, unknown>) =>
      request(app)
        .post(api("/orders/quote"))
        .set(auth)
        .send({ branchId, channel: "COUNTER", lines: [{ variantId, quantity: 2 }], ...body });
    const plain = (await quote(pos, {}).expect(200)).body.data;
    const ten = (
      await quote(pos, { manualDiscount: { percent: 10, reason: "Khách quen" } }).expect(200)
    ).body.data;
    expect(ten.manualDiscountVnd).toBe(Math.round(plain.subtotalVnd * 0.1));
    expect(ten.totalVnd).toBe(plain.totalVnd - ten.manualDiscountVnd);
    const over = await quote(pos, { manualDiscount: { percent: 11, reason: "Quá mức" } }).expect(422);
    expect(over.body.error).toMatchObject({
      code: "OR_MANUAL_DISCOUNT_LIMIT",
      details: { maxPercent: 10 },
    });
    await quote(manager, { manualDiscount: { percent: 50, reason: "Bồi thường" } }).expect(200);
    await quote(pos, { manualDiscount: { percent: 5 } }).expect(422);
    await request(app)
      .post(api("/orders/quote"))
      .set(pos)
      .send({
        branchId,
        channel: "ONLINE",
        lines: lines(),
        manualDiscount: { percent: 5, reason: "Không áp dụng online" },
      })
      .expect(403);

    const sold = await request(app)
      .post(api("/pos/orders"))
      .set(pos)
      .set(key())
      .send({
        terminalId,
        channel: "COUNTER",
        lines: [{ variantId, quantity: 2 }],
        expectedTotalVnd: ten.totalVnd,
        payment: { method: "CASH", tenderedVnd: ten.totalVnd },
        manualDiscount: { percent: 10, reason: "Khách quen" },
      })
      .expect(201);
    expect(sold.body.data).toMatchObject({
      manualDiscountVnd: ten.manualDiscountVnd,
      totalVnd: ten.totalVnd,
      manualDiscount: { percent: 10, reason: "Khách quen" },
    });
    const items = await db.orderItem.findMany({ where: { orderId: sold.body.data.id } });
    expect(items.reduce((sum, item) => sum + item.discountVnd, 0)).toBe(ten.manualDiscountVnd);
    expect(
      await db.auditLog.count({
        where: { targetId: sold.body.data.id, action: "ORDER_MANUAL_DISCOUNT" },
      }),
    ).toBe(1);
  });

  it("RET-01..06 returns lines of a completed order with one refund, stock rules and points", async () => {
    const sell = async (quantity: number) => {
      const quote = (
        await request(app)
          .post(api("/orders/quote"))
          .set(pos)
          .send({ branchId, channel: "COUNTER", lines: [{ variantId, quantity }] })
          .expect(200)
      ).body.data;
      return (
        await request(app)
          .post(api("/pos/orders"))
          .set(pos)
          .set(key())
          .send({
            terminalId,
            channel: "COUNTER",
            lines: [{ variantId, quantity }],
            expectedTotalVnd: quote.totalVnd,
            payment: { method: "CASH", tenderedVnd: quote.totalVnd },
          })
          .expect(201)
      ).body.data;
    };
    const order = await sell(3);
    const itemId: string = order.items[0].id;
    const notDone = await request(app)
      .post(api("/returns"))
      .set(pos)
      .send({
        orderId: order.id,
        mode: "REFUND",
        reason: "Khách đổi ý",
        lines: [{ orderItemId: itemId, quantity: 1, disposition: "DISCARD" }],
      })
      .expect(409);
    expect(notDone.body.error.code).toBe("OR_RETURN_ORDER_NOT_COMPLETED");

    // A member's completed order that earned points.
    const member = await db.customer.findFirstOrThrow({ where: { joinedAt: { not: null } } });
    await db.order.update({
      where: { id: order.id },
      // It earned at 20.000 VND per point; partial refunds must keep that rate.
      data: {
        status: "COMPLETED",
        completedAt: now,
        customerId: member.id,
        loyaltySpendPerPointVnd: 20000,
      },
    });
    await db.loyaltyTransaction.create({
      data: {
        customerId: member.id,
        orderId: order.id,
        type: "EARN",
        points: Math.floor(order.totalVnd / 20000),
        createdAt: now,
      },
    });
    const returnable = (
      await request(app)
        .get(api(`/orders/${order.id}/returnable-items`))
        .set(pos)
        .expect(200)
    ).body.data;
    expect(returnable).toMatchObject({ eligible: true, refundableVnd: order.totalVnd });
    const net: number = returnable.items[0].netVnd;
    expect(returnable.items[0]).toMatchObject({ remainingQuantity: 3, maxRefundVnd: net });
    // No ingredient was issued to this order: nothing can go back to stock.
    expect(returnable.restockableLots).toEqual([]);

    const body = (extra: Record<string, unknown> = {}) => ({
      orderId: order.id,
      mode: "REFUND",
      reason: "Ly bị đổ",
      lines: [{ orderItemId: itemId, quantity: 2, disposition: "DISCARD" }],
      ...extra,
    });
    const restockWithoutLots = await request(app)
      .post(api("/returns"))
      .set(pos)
      .send(body({ lines: [{ orderItemId: itemId, quantity: 1, disposition: "RESTOCK" }] }))
      .expect(422);
    expect(restockWithoutLots.body.error.code).toBe("OR_RETURN_DISPOSITION_INVALID");
    const foreignLot = await request(app)
      .post(api("/returns"))
      .set(pos)
      .send(
        body({
          lines: [
            {
              orderItemId: itemId,
              quantity: 1,
              disposition: "RESTOCK",
              stockItems: [{ lotId: randomUUID(), quantity: "1" }],
            },
          ],
        }),
      )
      .expect(422);
    expect(foreignLot.body.error.code).toBe("OR_RETURN_RESTOCK_INVALID");
    // The same key and body give the same return; another body under that key is refused.
    const returnKey = { "Idempotency-Key": randomUUID() };
    const created = (
      await request(app).post(api("/returns")).set(pos).set(returnKey).send(body()).expect(201)
    ).body.data;
    const again = await request(app)
      .post(api("/returns"))
      .set(pos)
      .set(returnKey)
      .send(body())
      .expect(200);
    expect(again.body.data.id).toBe(created.id);
    const reused = await request(app)
      .post(api("/returns"))
      .set(pos)
      .set(returnKey)
      .send(body({ reason: "Nội dung khác" }))
      .expect(409);
    expect(reused.body.error.code).toBe("OR_IDEMPOTENCY_CONFLICT");
    const firstAmount = Math.round((net * 2) / 3);
    expect(created).toMatchObject({
      code: "TR-PAA-0001",
      status: "PENDING",
      refundVnd: firstAmount,
      lines: [{ orderItemId: itemId, quantity: 2, amountVnd: firstAmount }],
    });
    const exceeded = await request(app).post(api("/returns")).set(pos).send(body()).expect(422);
    expect(exceeded.body.error).toMatchObject({
      code: "OR_RETURN_QUANTITY_EXCEEDED",
      details: { remainingQuantity: 1 },
    });

    const decision = api(`/returns/${created.id as string}/decision`);
    await request(app).post(decision).set(pos).send({ decision: "APPROVE", lockVersion: 0 }).expect(403);
    await request(app).post(decision).set(manager).send({ decision: "REJECT", lockVersion: 0 }).expect(422);
    const approved = await request(app)
      .post(decision)
      .set(manager)
      .send({ decision: "APPROVE", lockVersion: 0 })
      .expect(200);
    expect(approved.body.data).toMatchObject({
      status: "APPROVED",
      lockVersion: 1,
      pendingRefundVnd: firstAmount,
      refundPlan: [{ amountVnd: firstAmount, refundedVnd: 0, status: "PENDING" }],
    });
    // The approved return keeps its money: a separate refund may only use the rest.
    const paymentId: string = order.payments[0].id;
    const tooMuch = await request(app)
      .post(api(`/payments/${paymentId}/refunds`))
      .set(manager)
      .set(key())
      .send({ amountVnd: order.totalVnd - firstAmount + 1, reason: "Hoàn riêng", shiftId })
      .expect(422);
    expect(tooMuch.body.error).toMatchObject({
      code: "PA_REFUND_EXCEEDS_PAYMENT",
      details: { reservedVnd: firstAmount },
    });

    const complete = api(`/returns/${created.id as string}/complete`);
    await request(app).post(complete).set(pos).send({ lockVersion: 1, shiftId }).expect(403);
    const noShift = await request(app).post(complete).set(manager).send({ lockVersion: 1 }).expect(422);
    expect(noShift.body.error.code).toBe("PA_SHIFT_REQUIRED");
    // Checked before any money moved.
    expect(await db.refund.count({ where: { payment: { orderId: order.id } } })).toBe(0);
    const done = await request(app)
      .post(complete)
      .set(manager)
      .send({ lockVersion: 1, shiftId })
      .expect(200);
    expect(done.body.data).toMatchObject({
      status: "COMPLETED",
      refunds: [{ amountVnd: firstAmount }],
      history: [{ action: "CREATED" }, { action: "APPROVED" }, { action: "COMPLETED" }],
    });
    // A retry after a lost response refunds nothing more.
    await request(app).post(complete).set(manager).send({ lockVersion: 1, shiftId }).expect(200);
    const refunds = await db.refund.findMany({ where: { payment: { orderId: order.id } } });
    expect(refunds.map((r) => r.amountVnd)).toEqual([firstAmount]);
    expect(await db.order.findUniqueOrThrow({ where: { id: order.id } })).toMatchObject({
      status: "COMPLETED",
      paymentStatus: "PARTIALLY_REFUNDED",
    });
    const points = await db.loyaltyTransaction.aggregate({
      where: { orderId: order.id },
      _sum: { points: true },
    });
    expect(points._sum.points).toBe(
      Math.min(
        Math.floor(order.totalVnd / 20000),
        Math.floor((order.totalVnd - firstAmount) / 20000),
      ),
    );

    const after = (
      await request(app)
        .get(api(`/orders/${order.id}/returnable-items`))
        .set(pos)
        .expect(200)
    ).body.data.items[0];
    expect(after).toMatchObject({
      returnedQuantity: 2,
      remainingQuantity: 1,
      maxRefundVnd: net - firstAmount,
    });

    // An approved return that refunded nothing can be released, freeing its cup and money.
    const stuck = (
      await request(app)
        .post(api("/returns"))
        .set(pos)
        .send(body({ lines: [{ orderItemId: itemId, quantity: 1, disposition: "DISCARD" }] }))
        .expect(201)
    ).body.data;
    await request(app)
      .post(api(`/returns/${stuck.id as string}/decision`))
      .set(manager)
      .send({ decision: "APPROVE", lockVersion: 0 })
      .expect(200);
    const released = await request(app)
      .post(api(`/returns/${stuck.id as string}/decision`))
      .set(manager)
      .send({ decision: "REJECT", note: "Khách không trả nữa", lockVersion: 1 })
      .expect(200);
    expect(released.body.data).toMatchObject({ status: "REJECTED", pendingRefundVnd: 0 });
    expect(
      await db.auditLog.count({ where: { targetId: stuck.id, action: "SALES_RETURN_RELEASED" } }),
    ).toBe(1);

    // Exchange the last cup; the replacement sale is linked on completion.
    const exchange = (
      await request(app)
        .post(api("/returns"))
        .set(pos)
        .send(
          body({
            mode: "EXCHANGE",
            lines: [{ orderItemId: itemId, quantity: 1, disposition: "NO_RESTOCK" }],
            replacementLines: [{ variantId, quantity: 1 }],
          }),
        )
        .expect(201)
    ).body.data;
    expect(exchange.refundVnd).toBe(net - firstAmount);
    expect(exchange.differenceVnd).toBe(exchange.replacementTotalVnd - exchange.refundVnd);
    await request(app)
      .post(api(`/returns/${exchange.id as string}/decision`))
      .set(manager)
      .send({ decision: "APPROVE", note: "Đổi ly mới", lockVersion: 0 })
      .expect(200);
    const unlinked = await request(app)
      .post(api(`/returns/${exchange.id as string}/complete`))
      .set(manager)
      .send({ lockVersion: 1, shiftId })
      .expect(422);
    expect(unlinked.body.error.code).toBe("OR_RETURN_REPLACEMENT_REQUIRED");
    const twoCups = await sell(2);
    const mismatch = await request(app)
      .post(api(`/returns/${exchange.id as string}/complete`))
      .set(manager)
      .send({ lockVersion: 1, shiftId, replacementOrderId: twoCups.id })
      .expect(422);
    expect(mismatch.body.error.details.reason).toBe("ITEMS_MISMATCH");
    const invalid = await request(app)
      .post(api(`/returns/${exchange.id as string}/complete`))
      .set(manager)
      .send({ lockVersion: 1, shiftId, replacementOrderId: order.id })
      .expect(422);
    expect(invalid.body.error.code).toBe("OR_RETURN_REPLACEMENT_INVALID");
    const replacement = await sell(1);
    const exchanged = await request(app)
      .post(api(`/returns/${exchange.id as string}/complete`))
      .set(manager)
      .send({ lockVersion: 1, shiftId, replacementOrderId: replacement.id })
      .expect(200);
    expect(exchanged.body.data).toMatchObject({
      status: "COMPLETED",
      replacementOrder: { id: replacement.id, code: replacement.code },
    });
    expect(await db.order.findUniqueOrThrow({ where: { id: order.id } })).toMatchObject({
      paymentStatus: "REFUNDED",
    });
    const finalPoints = await db.loyaltyTransaction.aggregate({
      where: { orderId: order.id },
      _sum: { points: true },
    });
    expect(finalPoints._sum.points).toBe(0);

    const list = await request(app)
      .get(api(`/returns?orderId=${order.id}`))
      .set(manager)
      .expect(200);
    expect(list.body.meta.total).toBe(3);

    // Customer revenue subtracts refunds like the sales report (same filter).
    const day = (await db.order.findUniqueOrThrow({ where: { id: order.id } })).businessDate
      .toISOString()
      .slice(0, 10);
    const range = `branchId=${branchId}&from=${day}&to=${day}`;
    const customers = (
      await request(app).get(api(`/reports/customers?${range}`)).set(manager).expect(200)
    ).body.data.summary;
    const sales = (await request(app).get(api(`/reports/sales?${range}`)).set(manager).expect(200))
      .body.data.totals;
    expect(customers.memberNetSalesVnd + customers.guestNetSalesVnd).toBe(sales.netSalesVnd);
    expect(
      await db.auditLog.count({
        where: { targetId: created.id, action: { startsWith: "SALES_RETURN_" } },
      }),
    ).toBe(3);
  });

  it("RET keeps money, stock and links consistent under concurrency and with legacy returns", async () => {
    const sold = async (quantity: number) => {
      const quote = (
        await request(app)
          .post(api("/orders/quote"))
          .set(pos)
          .send({ branchId, channel: "COUNTER", lines: [{ variantId, quantity }] })
          .expect(200)
      ).body.data;
      return (
        await request(app)
          .post(api("/pos/orders"))
          .set(pos)
          .set(key())
          .send({
            terminalId,
            channel: "COUNTER",
            lines: [{ variantId, quantity }],
            expectedTotalVnd: quote.totalVnd,
            payment: { method: "CASH", tenderedVnd: quote.totalVnd },
          })
          .expect(201)
      ).body.data;
    };
    const completed = async (quantity: number) => {
      const order = await sold(quantity);
      await db.order.update({
        where: { id: order.id },
        data: { status: "COMPLETED", completedAt: now },
      });
      return order;
    };
    const open = async (order: { id: string; items: { id: string }[] }, extra = {}) =>
      (
        await request(app)
          .post(api("/returns"))
          .set(pos)
          .send({
            orderId: order.id,
            mode: "REFUND",
            reason: "Kiểm thử đồng thời",
            lines: [{ orderItemId: order.items[0]?.id, quantity: 1, disposition: "DISCARD" }],
            ...extra,
          })
          .expect(201)
      ).body.data as { id: string; refundVnd: number };
    const approve = (id: string) =>
      request(app)
        .post(api(`/returns/${id}/decision`))
        .set(manager)
        .send({ decision: "APPROVE", lockVersion: 0 })
        .expect(200);
    const refundsOf = (returnId: string) =>
      db.refund.findMany({
        where: { OR: [{ returnReferenceId: returnId }, { idempotencyKey: { contains: returnId } }] },
      });

    // P1: two creations with the same key at once give one return, 201 and 200 with its id.
    const triple = await completed(3);
    const sameKey = { "Idempotency-Key": randomUUID() };
    const createBody = {
      orderId: triple.id,
      mode: "REFUND",
      reason: "Trả cả 3 ly",
      lines: [{ orderItemId: triple.items[0].id, quantity: 3, disposition: "DISCARD" }],
    };
    const raced = await Promise.all(
      [0, 1].map(() => request(app).post(api("/returns")).set(pos).set(sameKey).send(createBody)),
    );
    expect(raced.map((res) => res.status).sort()).toEqual([200, 201]);
    expect(raced[0]?.body.data.id).toBe(raced[1]?.body.data.id);
    expect(await db.salesReturn.count({ where: { orderId: triple.id } })).toBe(1);

    // P0: a rejection and a completion of the same approved return never both apply.
    for (let round = 0; round < 2; round += 1) {
      const order = await completed(1);
      const ret = await open(order);
      await approve(ret.id);
      const [completion, rejection] = await Promise.all([
        request(app)
          .post(api(`/returns/${ret.id}/complete`))
          .set(manager)
          .send({ lockVersion: 1, shiftId }),
        request(app)
          .post(api(`/returns/${ret.id}/decision`))
          .set(manager)
          .send({ decision: "REJECT", note: "Khách đổi ý", lockVersion: 1 }),
      ]);
      const after = await db.salesReturn.findUniqueOrThrow({ where: { id: ret.id } });
      const moved = await refundsOf(ret.id);
      if (after.status === "REJECTED") {
        expect(rejection.status).toBe(200);
        expect(completion.status).toBeGreaterThanOrEqual(409);
        expect(moved).toEqual([]);
      } else {
        expect(after.status).toBe("COMPLETED");
        expect(completion.status).toBe(200);
        expect(rejection.status).toBe(409);
        expect(moved.map((row) => row.amountVnd)).toEqual([ret.refundVnd]);
      }
    }

    // P0: two exchanges naming the same replacement sale at once: one links it, the other gets
    // ALREADY_LINKED with nothing refunded.
    const exchanges = [];
    for (let i = 0; i < 2; i += 1) {
      const order = await completed(1);
      const ret = await open(order, {
        mode: "EXCHANGE",
        lines: [{ orderItemId: order.items[0].id, quantity: 1, disposition: "NO_RESTOCK" }],
        replacementLines: [{ variantId, quantity: 1 }],
      });
      await approve(ret.id);
      exchanges.push(ret);
    }
    const shared = await sold(1);
    const linking = await Promise.all(
      exchanges.map((ret) =>
        request(app)
          .post(api(`/returns/${ret.id}/complete`))
          .set(manager)
          .send({ lockVersion: 1, shiftId, replacementOrderId: shared.id }),
      ),
    );
    expect(linking.map((res) => res.status).sort()).toEqual([200, 422]);
    const loser = linking.findIndex((res) => res.status === 422);
    expect(linking[loser]?.body.error.details.reason).toBe("ALREADY_LINKED");
    expect(await refundsOf(exchanges[loser]?.id ?? "")).toEqual([]);
    expect(await db.salesReturn.count({ where: { replacementOrderId: shared.id } })).toBe(1);

    // P0: a return of the first release, refunded in part under the old key, without plan or
    // link: it shows the money, cannot be released and completes only the missing part.
    const legacyOrder = await completed(3);
    const legacy = await open(legacyOrder, {
      lines: [{ orderItemId: legacyOrder.items[0].id, quantity: 2, disposition: "DISCARD" }],
    });
    await approve(legacy.id);
    const paymentId: string = legacyOrder.payments[0].id;
    const mgr = await db.user.findFirstOrThrow({ where: { employeeCode: "PA-MGR" } });
    await db.salesReturn.update({ where: { id: legacy.id }, data: { refundPlan: [] } });
    await db.refund.create({
      data: {
        paymentId,
        amountVnd: 10_000,
        reason: "Hoàn bản cũ",
        approvedById: mgr.id,
        shiftId,
        idempotencyKey: `sales-return:${legacy.id}:${paymentId}`,
      },
    });
    const detail = (
      await request(app)
        .get(api(`/returns/${legacy.id}`))
        .set(manager)
        .expect(200)
    ).body.data;
    expect(detail).toMatchObject({
      refundedVnd: 10_000,
      pendingRefundVnd: legacy.refundVnd - 10_000,
    });
    const blocked = await request(app)
      .post(api(`/returns/${legacy.id}/decision`))
      .set(manager)
      .send({ decision: "REJECT", note: "Trả lại phiếu", lockVersion: 1 })
      .expect(409);
    expect(blocked.body.error.code).toBe("OR_RETURN_REFUND_STARTED");
    const finished = await request(app)
      .post(api(`/returns/${legacy.id}/complete`))
      .set(manager)
      .send({ lockVersion: 1, shiftId })
      .expect(200);
    expect(finished.body.data).toMatchObject({
      status: "COMPLETED",
      refundedVnd: legacy.refundVnd,
      refundPlan: [{ paymentId, amountVnd: legacy.refundVnd, status: "REFUNDED" }],
    });
    expect((await refundsOf(legacy.id)).map((row) => row.amountVnd).sort()).toEqual(
      [10_000, legacy.refundVnd - 10_000].sort(),
    );

    // P1: an exchange priced before the configuration was stored (no defaults, no subtotal)
    // matches a sale whose only extra options are free defaults; a surcharge still differs.
    const oldOrder = await completed(1);
    const oldExchange = await open(oldOrder, {
      mode: "EXCHANGE",
      lines: [{ orderItemId: oldOrder.items[0].id, quantity: 1, disposition: "NO_RESTOCK" }],
      replacementLines: [{ variantId, quantity: 1 }],
    });
    await approve(oldExchange.id);
    const variant = await db.productVariant.findUniqueOrThrow({ where: { id: variantId } });
    await db.salesReturn.update({
      where: { id: oldExchange.id },
      data: {
        replacementSubtotalVnd: null,
        replacementLines: [
          {
            variantId,
            sku: variant.sku,
            productName: "Legacy",
            quantity: 1,
            options: [],
            unitPriceVnd: 0,
            lineTotalVnd: 0,
          },
        ],
      },
    });
    const addOption = async (orderId: string, price: number, isDefaultApplied: boolean) => {
      const item = await db.orderItem.findFirstOrThrow({
        where: { orderId },
        include: { options: true },
      });
      const value = await db.optionValue.findFirstOrThrow({
        where: { id: { notIn: item.options.map((option) => option.optionValueId) } },
        include: { group: true },
      });
      await db.orderItemOption.create({
        data: {
          orderItemId: item.id,
          optionValueId: value.id,
          optionGroupCode: value.group.code,
          code: value.code,
          name: value.name,
          quantity: 1,
          unitPriceVnd: price,
          isDefaultApplied,
        },
      });
    };
    const surcharged = await sold(1);
    await addOption(surcharged.id, 5_000, false);
    const differs = await request(app)
      .post(api(`/returns/${oldExchange.id}/complete`))
      .set(manager)
      .send({ lockVersion: 1, shiftId, replacementOrderId: surcharged.id })
      .expect(422);
    expect(differs.body.error.details).toMatchObject({ reason: "ITEMS_MISMATCH", legacy: true });
    const withDefaults = await sold(1);
    await addOption(withDefaults.id, 0, true);
    await request(app)
      .post(api(`/returns/${oldExchange.id}/complete`))
      .set(manager)
      .send({ lockVersion: 1, shiftId, replacementOrderId: withDefaults.id })
      .expect(200);
  });

});
