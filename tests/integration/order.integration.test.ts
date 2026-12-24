import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import pino from "pino";
import { randomUUID } from "node:crypto";
import { createApp } from "../../src/app.js";
import { loadConfig } from "../../src/config/env.js";
import { createContainer } from "../../src/bootstrap/container.js";
import { createPrismaClient } from "../../src/shared/infrastructure/database/prisma-client.js";
import { businessDate } from "../../src/modules/order/domain/identity.js";

// Order slices 2–4 (doc/modules/order/04 §2). Uses its own branches ORA–ORD, staff, terminals and
// shift so the catalog seed locks and other test files do not interfere.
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
  ACCESS_TOKEN_SECRET: "o".repeat(64),
  OTP_HMAC_SECRET: "p".repeat(64),
  OTP_PROVIDER: "development",
});

let now = new Date();
const mailbox = new Map<string, { code: string; phone: string }>();
let app: ReturnType<typeof createApp>;
let orderService: Awaited<ReturnType<typeof createContainer>>["orderService"];
const branch: Record<"A" | "B" | "C" | "D", { id: string; code: string }> = {} as never;
const terminal: Record<"A1" | "A2" | "B1", string> = {} as never;
const as: Record<
  "posA" | "mgrA" | "posB" | "admin" | "vip" | "silver",
  Record<string, string>
> = {} as never;
const variants: Record<string, string> = {};
const toppings: Record<string, string> = {};

const api = (path: string) => `/api/v1${path}`;
const line = (sku: string, quantity = 1, toppingCodes: string[] = []) => ({
  variantId: variants[sku],
  quantity,
  options: toppingCodes.map((code) => ({ optionValueId: toppings[code] })),
});
const key = () => ({ "Idempotency-Key": randomUUID() });

async function staffLogin(email: string) {
  const response = await request(app)
    .post(api("/auth/login"))
    .set(browser)
    .send({ email, password: PASSWORD })
    .expect(200);
  return { ...browser, Authorization: `Bearer ${response.body.data.accessToken as string}` };
}
async function customerLogin(phone: string) {
  const challenge = await request(app)
    .post(api("/customers/otp/request"))
    .set(browser)
    .send({ phone })
    .expect(202);
  const message = mailbox.get(challenge.body.data.challengeId as string);
  if (!message) throw new Error("Expected OTP delivery.");
  const verified = await request(app)
    .post(api("/customers/otp/verify"))
    .set(browser)
    .send({ challengeId: challenge.body.data.challengeId, code: message.code })
    .expect(200);
  return { ...browser, Authorization: `Bearer ${verified.body.data.accessToken as string}` };
}
async function quote(body: Record<string, unknown>, auth: Record<string, string> = browser) {
  return (await request(app).post(api("/orders/quote")).set(auth).send(body).expect(200)).body.data;
}
const recipient = (phone = "0909000001") => ({
  name: "Khách thử",
  phone,
  address: "12 Nguyễn Huệ, Quận 1, TP. Hồ Chí Minh",
});
/** Places a guest (or customer) COD order at a branch, priced from a fresh quote. */
async function placeOnline(
  branchKey: keyof typeof branch,
  lines: unknown[],
  auth: Record<string, string> = browser,
  phone?: string,
) {
  const priced = await quote({ branchId: branch[branchKey].id, channel: "ONLINE", lines }, auth);
  return request(app)
    .post(api("/orders"))
    .set(auth)
    .set(key())
    .send({
      branchId: branch[branchKey].id,
      lines,
      recipient: recipient(phone),
      paymentMethod: "COD",
      expectedTotalVnd: priced.totalVnd,
    });
}

beforeAll(async () => {
  const container = await createContainer(config, runtime, {
    clock: () => now,
    otp: {
      deliver: async (input) => {
        mailbox.set(input.challengeId, input);
      },
    },
  });
  app = createApp({
    config,
    service: container.service,
    branchService: container.branchService,
    catalogService: container.catalogService,
    orderService: (orderService = container.orderService),
    promotionService: container.promotionService, reportServices: container.reportServices,
    operationsService: container.operationsService, inventoryService: container.inventoryService, paymentService: container.paymentService,
    logger: pino({ enabled: false }),
    ready: async () => {},
  });
  await db.rateLimitBucket.deleteMany();

  for (const [name, code, extra] of [
    ["A", "ORA", {}],
    ["B", "ORB", {}],
    ["C", "ORC", {}],
    ["D", "ORD", { maxPendingOnline: 1 }],
  ] as const) {
    const row = await db.branch.create({
      data: { code, name: `Chi nhánh thử ${code}`, ...extra },
    });
    branch[name] = { id: row.id, code };
  }
  terminal.A1 = (await db.posTerminal.create({ data: { branchId: branch.A.id, code: "Q1" } })).id;
  terminal.A2 = (await db.posTerminal.create({ data: { branchId: branch.A.id, code: "Q2" } })).id;
  terminal.B1 = (await db.posTerminal.create({ data: { branchId: branch.B.id, code: "Q1" } })).id;

  const passwordHash = await container.passwords.hash(PASSWORD);
  for (const [code, role, branchId, terminalId] of [
    ["OR-POS-A", "POS_STAFF", branch.A.id, terminal.A1],
    ["OR-MGR-A", "BRANCH_MANAGER", branch.A.id, null],
    ["OR-POS-B", "POS_STAFF", branch.B.id, terminal.B1],
  ] as const)
    await db.user.create({
      data: {
        employeeCode: code,
        fullName: code,
        email: `${code.toLowerCase()}@example.test`,
        passwordHash,
        role,
        // The test clock is frozen, so the assignment must start before it.
        assignments: {
          create: { branchId, terminalId, startedAt: new Date(now.getTime() - 86_400_000) },
        },
      },
    });

  as.posA = await staffLogin("or-pos-a@example.test");
  as.mgrA = await staffLogin("or-mgr-a@example.test");
  as.posB = await staffLogin("or-pos-b@example.test");
  as.admin = await staffLogin("admin@example.test");
  as.vip = await customerLogin("0900000001");
  as.silver = await customerLogin("0900000002");

  // The manager opens the shift of counter A-Q1 (BR); A-Q2 and B-Q1 stay closed.
  await request(app)
    .post(api("/cash-shifts/open"))
    .set(as.mgrA)
    .send({ terminalId: terminal.A1, openingCashVnd: 500000 })
    .expect(201);

  for (const variant of await db.productVariant.findMany({
    where: { sku: { in: ["TS01-M", "TS01-L", "TT01-M", "TS04-M"] } },
  }))
    variants[variant.sku] = variant.id;
  for (const value of await db.optionValue.findMany({
    where: { group: { code: "TOPPING" }, code: { in: ["BLACK_PEARL", "EGG_PUDDING"] } },
  }))
    toppings[value.code] = value.id;
});

afterAll(async () => {
  await runtime.$disconnect();
  await db.$disconnect();
});

// ---------------------------------------------------------------------------
// Slice 2: quote, POS orders, order detail
// ---------------------------------------------------------------------------

describe("Q1 quote", () => {
  it("AT-OR-01/03 prices an online guest order with the delivery fee rule", async () => {
    const small = await quote({
      branchId: branch.A.id,
      channel: "ONLINE",
      lines: [line("TS01-L", 2, ["BLACK_PEARL", "EGG_PUDDING"])],
    });
    expect(small.isValid).toBe(true);
    expect(small.member).toBeNull();
    expect(small.subtotalVnd).toBe(small.lines[0].lineTotalVnd);
    expect(small.shippingFeeVnd).toBe(small.subtotalVnd >= 150000 ? 0 : 15000);
    expect(small.totalVnd).toBe(small.subtotalVnd + small.shippingFeeVnd);

    const big = await quote({
      branchId: branch.A.id,
      channel: "ONLINE",
      lines: [line("TS01-L", 20)],
    });
    expect(big.subtotalVnd).toBeGreaterThanOrEqual(150000);
    expect(big.shippingFeeVnd).toBe(0);
  });

  it("AT-OR-02 gives a logged-in VIP member 10% online", async () => {
    const priced = await quote(
      { branchId: branch.A.id, channel: "ONLINE", lines: [line("TS01-L", 2)] },
      as.vip,
    );
    expect(priced.member).toMatchObject({ tier: "VIP" });
    expect(priced.memberDiscountVnd).toBe(Math.round(priced.subtotalVnd * 0.1));
    expect(priced.totalVnd).toBe(
      priced.subtotalVnd - priced.memberDiscountVnd + priced.shippingFeeVnd,
    );
  });

  it("AT-OR-04/05 looks a member up by phone only for POS staff", async () => {
    const body = {
      branchId: branch.A.id,
      channel: "COUNTER",
      lines: [line("TS01-M", 2)],
      customerPhone: "0900 000 002",
    };
    const guest = await request(app).post(api("/orders/quote")).send(body).expect(403);
    expect(guest.body.error.code).toBe("AUTH_FORBIDDEN");
    await request(app).post(api("/orders/quote")).set(as.vip).send(body).expect(403);
    const counter = await quote(body, as.posA);
    expect(counter.member).toMatchObject({ tier: "SILVER", name: "Nguyễn Minh Anh" });
    expect(counter.memberDiscountVnd).toBe(5000);
    expect(counter.shippingFeeVnd).toBe(0);
  });

  it("limits online quantities to 20 per line", async () => {
    const response = await request(app)
      .post(api("/orders/quote"))
      .send({ branchId: branch.A.id, channel: "ONLINE", lines: [line("TS01-M", 21)] })
      .expect(422);
    expect(response.body.error.code).toBe("VALIDATION_ERROR");
  });
});

let counterOrder: { id: string; code: string; totalVnd: number; lockVersion?: number };
let counterBody: Record<string, unknown>;
let counterKey: string;

describe("S1 POS orders", () => {
  it("AT-OR-14 refuses a counter without an open shift and a terminal mismatch", async () => {
    const lines = [line("TS01-M")];
    const priced = await quote({ branchId: branch.B.id, channel: "COUNTER", lines }, as.posB);
    const closed = await request(app)
      .post(api("/pos/orders"))
      .set(as.posB)
      .set(key())
      .send({
        terminalId: terminal.B1,
        channel: "COUNTER",
        lines,
        payment: { method: "CARD" },
        expectedTotalVnd: priced.totalVnd,
      })
      .expect(409);
    expect(closed.body.error.code).toBe("OR_SHIFT_NOT_OPEN");
    const mismatch = await request(app)
      .post(api("/pos/orders"))
      .set(as.posA)
      .set(key())
      .send({
        terminalId: terminal.A2,
        channel: "COUNTER",
        lines,
        payment: { method: "CARD" },
        expectedTotalVnd: priced.totalVnd,
      })
      .expect(409);
    expect(mismatch.body.error.code).toBe("OR_TERMINAL_MISMATCH");
  });

  it("AT-OR-15 sells a cash order to a SILVER member and records the payment in the shift", async () => {
    const lines = [line("TS01-M", 2), { ...line("TT01-M"), note: "Ít ngọt" }];
    const priced = await quote(
      { branchId: branch.A.id, channel: "COUNTER", lines, customerPhone: "0900000002" },
      as.posA,
    );
    counterKey = randomUUID();
    counterBody = {
      terminalId: terminal.A1,
      channel: "COUNTER",
      lines,
      customerPhone: "0900000002",
      payment: { method: "CASH", tenderedVnd: priced.totalVnd + 7000 },
      expectedTotalVnd: priced.totalVnd,
    };
    const response = await request(app)
      .post(api("/pos/orders"))
      .set(as.posA)
      .set({ "Idempotency-Key": counterKey })
      .send(counterBody)
      .expect(201);
    const order = response.body.data;
    counterOrder = order;
    expect(order).toMatchObject({
      channel: "COUNTER",
      status: "CONFIRMED",
      preparation: "WAITING",
      delivery: "PICKUP",
      paymentMethod: "CASH",
      paymentStatus: "PAID",
      memberDiscountVnd: 5000,
      shippingFeeVnd: 0,
      totalVnd: priced.totalVnd,
      customer: { name: "Nguyễn Minh Anh", phone: "0900000002", tier: "SILVER" },
      recipient: null,
      terminalId: terminal.A1,
    });
    expect(order.code).toMatch(/^ORA-\d{6}-\d{4}$/);
    expect(order.items[1]).toMatchObject({ sku: "TT01-M", note: "Ít ngọt" });
    expect(
      order.items.reduce((sum: number, item: { discountVnd: number }) => sum + item.discountVnd, 0),
    ).toBe(5000);
    expect(order.payments).toEqual([
      expect.objectContaining({
        method: "CASH",
        status: "SUCCEEDED",
        amountVnd: priced.totalVnd,
        tenderedVnd: priced.totalVnd + 7000,
        changeVnd: 7000,
        shiftId: order.shiftId,
      }),
    ]);
    expect(order.timeline).toEqual([
      expect.objectContaining({ fromStatus: null, toStatus: "CONFIRMED", actorType: "STAFF" }),
    ]);
  });

  it("AT-OR-08/09 replays the same request and rejects a reused key", async () => {
    const replay = await request(app)
      .post(api("/pos/orders"))
      .set(as.posA)
      .set({ "Idempotency-Key": counterKey })
      .send(counterBody)
      .expect(200);
    expect(replay.body.data.id).toBe(counterOrder.id);
    expect(await db.order.count({ where: { idempotencyKey: counterKey } })).toBe(1);
    const conflict = await request(app)
      .post(api("/pos/orders"))
      .set(as.posA)
      .set({ "Idempotency-Key": counterKey })
      .send({ ...counterBody, note: "khác" })
      .expect(409);
    expect(conflict.body.error.code).toBe("OR_IDEMPOTENCY_CONFLICT");
    const missing = await request(app)
      .post(api("/pos/orders"))
      .set(as.posA)
      .send(counterBody)
      .expect(400);
    expect(missing.body.error.code).toBe("OR_IDEMPOTENCY_KEY_REQUIRED");
  });

  it("AT-OR-10/16 rejects a changed total and an insufficient cash payment", async () => {
    const lines = [line("TS01-M")];
    const priced = await quote({ branchId: branch.A.id, channel: "TAKEAWAY", lines }, as.posA);
    const body = {
      terminalId: terminal.A1,
      channel: "TAKEAWAY",
      lines,
      payment: { method: "CASH", tenderedVnd: priced.totalVnd },
      expectedTotalVnd: priced.totalVnd + 1000,
    };
    const changed = await request(app)
      .post(api("/pos/orders"))
      .set(as.posA)
      .set(key())
      .send(body)
      .expect(409);
    expect(changed.body.error.code).toBe("OR_TOTAL_CHANGED");
    expect(changed.body.error.details.quote.totalVnd).toBe(priced.totalVnd);
    const short = await request(app)
      .post(api("/pos/orders"))
      .set(as.posA)
      .set(key())
      .send({
        ...body,
        expectedTotalVnd: priced.totalVnd,
        payment: { method: "CASH", tenderedVnd: priced.totalVnd - 1 },
      })
      .expect(422);
    expect(short.body.error.code).toBe("OR_PAYMENT_INSUFFICIENT");
  });

  it("AT-OR-17 keeps POS staff on their own branch", async () => {
    const lines = [line("TS01-M")];
    const priced = await quote({ branchId: branch.A.id, channel: "COUNTER", lines }, as.posB);
    await request(app)
      .post(api("/pos/orders"))
      .set(as.posB)
      .set(key())
      .send({
        terminalId: terminal.A1,
        channel: "COUNTER",
        lines,
        payment: { method: "CARD" },
        expectedTotalVnd: priced.totalVnd,
      })
      .expect(403);
    await request(app)
      .post(api("/pos/orders"))
      .set(as.mgrA)
      .set(key())
      .send({
        terminalId: terminal.A1,
        channel: "COUNTER",
        lines,
        payment: { method: "CARD" },
        expectedTotalVnd: priced.totalVnd,
      })
      .expect(403);
  });
});

describe("S3 order detail", () => {
  it("AT-OR-33 finds an order by id or code inside the branch scope only", async () => {
    const byCode = await request(app)
      .get(api(`/orders/${counterOrder.code}`))
      .set(as.mgrA)
      .expect(200);
    expect(byCode.body.data.id).toBe(counterOrder.id);
    await request(app)
      .get(api(`/orders/${counterOrder.id}`))
      .set(as.admin)
      .expect(200);
    await request(app)
      .get(api(`/orders/${counterOrder.id}`))
      .set(as.posB)
      .expect(404);
    await request(app)
      .get(api(`/orders/${counterOrder.id}`))
      .set(as.vip)
      .expect(403);
  });
});

// ---------------------------------------------------------------------------
// Slice 3: online orders and the customer's own orders
// ---------------------------------------------------------------------------

let guestOrderId = "";
let vipOrderId = "";

describe("C1 online orders", () => {
  it("AT-OR-07 places a guest COD order waiting for confirmation", async () => {
    const response = await placeOnline("A", [line("TS04-M", 2)], browser, "0900000001");
    expect(response.status).toBe(201);
    const order = response.body.data;
    guestOrderId = order.id;
    expect(order).toMatchObject({
      channel: "ONLINE",
      status: "PENDING_CONFIRMATION",
      paymentMethod: "COD",
      paymentStatus: "UNPAID",
      recipient: { phone: "0900000001" },
      customer: null,
      canRequestCancel: true,
    });
    expect(new Date(order.confirmDueAt).getTime() - new Date(order.createdAt).getTime()).toBe(
      5 * 60_000,
    );
    expect(order.timeline).toEqual([
      expect.objectContaining({ toStatus: "PENDING_CONFIRMATION", actorType: "CUSTOMER" }),
    ]);
    expect(order).not.toHaveProperty("terminalId");
    expect(order.timeline[0]).not.toHaveProperty("actorId");
  });

  it("applies the member discount for a logged-in customer", async () => {
    const response = await placeOnline("A", [line("TS01-L", 2)], as.vip, "0909000002");
    expect(response.status).toBe(201);
    vipOrderId = response.body.data.id;
    expect(response.body.data.customer).toEqual({ tier: "VIP" });
    expect(response.body.data.memberDiscountVnd).toBeGreaterThan(0);
  });

  it("refuses staff callers, non-COD payments and invalid lines", async () => {
    const lines = [line("TS01-M")];
    const priced = await quote({ branchId: branch.A.id, channel: "ONLINE", lines });
    const body = {
      branchId: branch.A.id,
      lines,
      recipient: recipient(),
      paymentMethod: "COD",
      expectedTotalVnd: priced.totalVnd,
    };
    await request(app).post(api("/orders")).set(as.posA).set(key()).send(body).expect(403);
    const momo = await request(app)
      .post(api("/orders"))
      .set(browser)
      .set(key())
      .send({ ...body, paymentMethod: "MOMO" })
      .expect(422);
    expect(momo.body.error.code).toBe("OR_PAYMENT_METHOD_INVALID");
    await request(app).post(api("/orders")).set(key()).send(body).expect(403); // no Origin

    const ts01 = await db.product.findUniqueOrThrow({ where: { code: "TS01" } });
    const lock = await db.branchMenuLock.create({
      data: {
        branchId: branch.A.id,
        productId: ts01.id,
        reason: "OUT_OF_STOCK",
        lockedById: randomUUID(),
      },
    });
    const invalid = await request(app)
      .post(api("/orders"))
      .set(browser)
      .set(key())
      .send(body)
      .expect(422);
    expect(invalid.body.error.code).toBe("OR_LINES_INVALID");
    expect(invalid.body.error.details.lines[0].errors[0].code).toBe("CA_PRODUCT_UNAVAILABLE");
    await db.branchMenuLock.delete({ where: { id: lock.id } });
  });

  it("AT-OR-11/12 respects online acceptance and the pending limit", async () => {
    await db.branch.update({ where: { id: branch.B.id }, data: { acceptsOnline: false } });
    const off = await placeOnline("B", [line("TS01-M")]);
    expect(off.status).toBe(409);
    expect(off.body.error.code).toBe("OR_BRANCH_NOT_ACCEPTING_ONLINE");
    await db.branch.update({
      where: { id: branch.B.id },
      data: { acceptsOnline: true, maxPendingOnline: 1 },
    });
    expect((await placeOnline("B", [line("TS01-M")])).status).toBe(201);
    const busy = await placeOnline("B", [line("TS01-M")]);
    expect(busy.status).toBe(409);
    expect(busy.body.error.code).toBe("OR_BRANCH_BUSY");
  });

  it("AT-OR-34 lets exactly one of two concurrent orders through the pending limit", async () => {
    const lines = [line("TS01-M")];
    const priced = await quote({ branchId: branch.D.id, channel: "ONLINE", lines });
    const send = () =>
      request(app).post(api("/orders")).set(browser).set(key()).send({
        branchId: branch.D.id,
        lines,
        recipient: recipient(),
        paymentMethod: "COD",
        expectedTotalVnd: priced.totalVnd,
      });
    const results = await Promise.all([send(), send()]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(await db.order.count({ where: { branchId: branch.D.id } })).toBe(1);
  });

  it("AT-OR-35 numbers orders per branch and Vietnam day", async () => {
    const first = await placeOnline("C", [line("TS01-M")]);
    const second = await placeOnline("C", [line("TS01-M")]);
    const day = businessDate(now).slice(2).replaceAll("-", "");
    expect(first.body.data.code).toBe(`ORC-${day}-0001`);
    expect(second.body.data.code).toBe(`ORC-${day}-0002`);
    const saved = now;
    now = new Date(now.getTime() + 24 * 60 * 60_000);
    const next = await placeOnline("C", [line("TS01-M")]);
    now = saved;
    expect(next.body.data.code).toBe(
      `ORC-${businessDate(new Date(saved.getTime() + 86_400_000))
        .slice(2)
        .replaceAll("-", "")}-0001`,
    );
    expect(next.body.data.queueNumber).toBe(1);
  });
});

describe("C2/C3 the customer's own orders", () => {
  it("AT-OR-30 lists own orders and guest orders delivered to the same phone", async () => {
    const response = await request(app).get(api("/customers/me/orders")).set(as.vip).expect(200);
    const ids = response.body.data.map((o: { id: string }) => o.id);
    expect(ids).toEqual(expect.arrayContaining([guestOrderId, vipOrderId]));
    expect(ids).not.toContain(counterOrder.id);
    expect(response.body.meta.counts.ACTIVE).toBeGreaterThanOrEqual(2);
    const silver = await request(app)
      .get(api("/customers/me/orders?tab=ACTIVE"))
      .set(as.silver)
      .expect(200);
    expect(silver.body.data.map((o: { id: string }) => o.id)).not.toContain(vipOrderId);
  });

  it("AT-OR-31 hides other customers' orders and staff identifiers", async () => {
    await request(app)
      .get(api(`/customers/me/orders/${vipOrderId}`))
      .set(as.silver)
      .expect(404);
    const own = await request(app)
      .get(api(`/customers/me/orders/${counterOrder.id}`))
      .set(as.silver)
      .expect(200);
    expect(own.body.data).not.toHaveProperty("createdById");
    expect(own.body.data).not.toHaveProperty("shiftId");
    expect(own.body.data.payments[0]).not.toHaveProperty("shiftId");
    await request(app).get(api("/customers/me/orders")).set(as.posA).expect(403);
  });
});

// ---------------------------------------------------------------------------
// Slice 4: staff handling, kitchen, delivery
// ---------------------------------------------------------------------------

const progress = (orderId: string, action: string, expectedStatus: string, auth = as.posA) =>
  request(app)
    .post(api(`/orders/${orderId}/progress`))
    .set(auth)
    .send({ action, expectedStatus });

describe("S4/S5 accept and reject", () => {
  it("AT-OR-18 lets POS staff (not managers) accept an online order", async () => {
    await request(app)
      .post(api(`/orders/${vipOrderId}/accept`))
      .set(as.mgrA)
      .send({ expectedStatus: "PENDING_CONFIRMATION" })
      .expect(403);
    const accepted = await request(app)
      .post(api(`/orders/${vipOrderId}/accept`))
      .set(as.posA)
      .send({ expectedStatus: "PENDING_CONFIRMATION" })
      .expect(200);
    expect(accepted.body.data).toMatchObject({
      status: "CONFIRMED",
      preparation: "WAITING",
      delivery: "WAITING",
    });
    expect(accepted.body.data.confirmedAt).not.toBeNull();
  });

  it("refuses to accept an order past its confirmation deadline", async () => {
    const pending = await placeOnline("A", [line("TS01-M")]);
    const saved = now;
    now = new Date(now.getTime() + 6 * 60_000);
    const late = await request(app)
      .post(api(`/orders/${pending.body.data.id as string}/accept`))
      .set(as.posA)
      .send({ expectedStatus: "PENDING_CONFIRMATION" })
      .expect(409);
    now = saved;
    expect(late.body.error.code).toBe("OR_CONFIRMATION_EXPIRED");
  });

  it("AT-OR-20 rejects with a note and audits it", async () => {
    const rejected = await request(app)
      .post(api(`/orders/${guestOrderId}/reject`))
      .set(as.posA)
      .send({ expectedStatus: "PENDING_CONFIRMATION", note: "Hết nguyên liệu" })
      .expect(200);
    expect(rejected.body.data).toMatchObject({
      status: "CANCELLED",
      cancelReason: "STORE_REJECTED",
      cancelNote: "Hết nguyên liệu",
    });
    expect(
      await db.auditLog.count({ where: { targetId: guestOrderId, action: "ORDER_CANCELLED" } }),
    ).toBe(1);
    await request(app)
      .post(api(`/orders/${guestOrderId}/reject`))
      .set(as.posA)
      .send({ expectedStatus: "PENDING_CONFIRMATION", note: "Lần hai" })
      .expect(409);
  });
});

describe("S6/S8 kitchen and delivery", () => {
  it("AT-OR-32 shows the branch queue oldest first with option summaries", async () => {
    const queue = await request(app).get(api("/kitchen/queue")).set(as.posA).expect(200);
    const ids = queue.body.data.map((o: { id: string }) => o.id);
    expect(ids).toEqual([counterOrder.id, vipOrderId]);
    expect(queue.body.data[0].items[0].optionSummary).toContain("%");
    await request(app).get(api("/kitchen/queue")).set(as.admin).expect(403);
    const other = await request(app).get(api("/kitchen/queue")).set(as.posB).expect(200);
    expect(other.body.data.map((o: { id: string }) => o.id)).not.toContain(counterOrder.id);
  });

  it("gives each kitchen line a per-cup measuring guide with F0/F1 kinds", async () => {
    const queue = await request(app).get(api("/kitchen/queue")).set(as.posA).expect(200);
    const card = queue.body.data.find((o: { id: string }) => o.id === counterOrder.id);
    // TS01-M ×2: the guide is for ONE cup, the same as a one-serving requirements request.
    const item = card.items[0];
    expect(item.quantity).toBe(2);
    expect(item.recipe.complete).toBe(true);
    expect(item.recipe.perCup.length).toBeGreaterThan(0);
    for (const row of item.recipe.perCup)
      expect(["RAW", "PREPARED", "PACKAGING"]).toContain(row.kind);
    const oneCup = await request(app)
      .post(api("/catalog/requirements"))
      .set(as.posA)
      .send({ lines: [{ variantId: item.variantId, quantity: 1, options: item.options }] })
      .expect(200);
    expect(item.recipe.perCup).toEqual(oneCup.body.data.lines[0].items);
  });

  it("AT-OR-21/23 completes a counter order and rejects stale actions", async () => {
    await progress(counterOrder.id, "START", "CONFIRMED").expect(200);
    const stale = await progress(counterOrder.id, "START", "CONFIRMED").expect(409);
    expect(stale.body.error.code).toBe("OR_STATUS_CHANGED");
    await progress(counterOrder.id, "DISPATCH", "PREPARING").expect(409);
    await progress(counterOrder.id, "READY", "PREPARING", as.mgrA).expect(200);
    const done = await progress(counterOrder.id, "COMPLETE", "READY").expect(200);
    expect(done.body.data).toMatchObject({ status: "COMPLETED", delivery: "DELIVERED" });
    expect(done.body.data.timeline.map((e: { toStatus: string }) => e.toStatus)).toEqual([
      "CONFIRMED",
      "PREPARING",
      "READY",
      "COMPLETED",
    ]);
    // The counter order was paid with a member phone: it earns points once.
    const earned = await db.loyaltyTransaction.findMany({
      where: { orderId: counterOrder.id, type: "EARN" },
    });
    expect(earned.map((t) => t.points)).toEqual([Math.floor(counterOrder.totalVnd / 10000)]);
  });

  it("AT-OR-22 delivers an online COD order, collects the cash and earns points once", async () => {
    await progress(vipOrderId, "START", "CONFIRMED").expect(200);
    await progress(vipOrderId, "READY", "PREPARING").expect(200);
    const wrong = await progress(vipOrderId, "COMPLETE", "READY").expect(409);
    expect(wrong.body.error.code).toBe("OR_INVALID_TRANSITION");
    await progress(vipOrderId, "DISPATCH", "READY").expect(200);
    const done = await progress(vipOrderId, "COMPLETE", "DELIVERING").expect(200);
    const order = done.body.data;
    expect(order).toMatchObject({ status: "COMPLETED", paymentStatus: "PAID" });
    expect(order.payments).toEqual([
      expect.objectContaining({
        method: "COD",
        status: "SUCCEEDED",
        amountVnd: order.totalVnd,
        shiftId: expect.any(String),
      }),
    ]);
    await progress(vipOrderId, "COMPLETE", "DELIVERING").expect(409);
    const earned = await db.loyaltyTransaction.findMany({
      where: { orderId: vipOrderId, type: "EARN" },
    });
    expect(earned.map((t) => t.points)).toEqual([Math.floor(order.totalVnd / 10000)]);
  });
});

describe("S2/S9 lists and counts", () => {
  it("filters, searches and scopes the order list", async () => {
    const all = await request(app).get(api("/orders?pageSize=100")).set(as.posA).expect(200);
    expect(all.body.data.every((o: { branch: { code: string } }) => o.branch.code === "ORA")).toBe(
      true,
    );
    const completed = await request(app)
      .get(api("/orders?status=COMPLETED&channel=COUNTER"))
      .set(as.mgrA)
      .expect(200);
    expect(completed.body.data.map((o: { id: string }) => o.id)).toEqual([counterOrder.id]);
    const byCode = await request(app)
      .get(api(`/orders?q=${counterOrder.code}`))
      .set(as.mgrA)
      .expect(200);
    expect(byCode.body.meta.total).toBe(1);
    await request(app)
      .get(api(`/orders?branchId=${branch.A.id}`))
      .set(as.posB)
      .expect(403);
    const admin = await request(app)
      .get(api(`/orders?branchId=${branch.A.id}&pageSize=100`))
      .set(as.admin)
      .expect(200);
    expect(admin.body.meta.total).toBe(all.body.meta.total);
  });

  it("filters the list by preparation, delivery and shift", async () => {
    const ids = (body: { data: { id: string }[] }) => body.data.map((o) => o.id);
    const delivered = await request(app)
      .get(api("/orders?delivery=DELIVERED&pageSize=100"))
      .set(as.mgrA)
      .expect(200);
    expect(ids(delivered.body)).toContain(counterOrder.id);
    expect(delivered.body.data.every((o: { delivery: string }) => o.delivery === "DELIVERED")).toBe(
      true,
    );
    const waiting = await request(app)
      .get(api("/orders?preparation=WAITING&pageSize=100"))
      .set(as.mgrA)
      .expect(200);
    expect(ids(waiting.body)).not.toContain(counterOrder.id);
    expect(
      waiting.body.data.every((o: { preparation: string }) => o.preparation === "WAITING"),
    ).toBe(true);
    const pickup = await request(app)
      .get(api("/orders?delivery=PICKUP&pageSize=100"))
      .set(as.mgrA)
      .expect(200);
    expect(pickup.body.data.every((o: { channel: string }) => o.channel !== "ONLINE")).toBe(true);
    const shiftId = (await db.order.findUniqueOrThrow({ where: { id: counterOrder.id } })).shiftId;
    const byShift = await request(app)
      .get(api(`/orders?shiftId=${shiftId}&pageSize=100`))
      .set(as.mgrA)
      .expect(200);
    expect(ids(byShift.body)).toContain(counterOrder.id);
    expect(byShift.body.data.every((o: { shiftId: string }) => o.shiftId === shiftId)).toBe(true);
  });

  it("counts orders by status for the badge", async () => {
    const counts = await request(app).get(api("/orders/counts")).set(as.posA).expect(200);
    expect(counts.body.data).toMatchObject({ READY: 0, DELIVERING: 0, pendingCancelRequests: 0 });
    expect(counts.body.data.PENDING_CONFIRMATION).toBeGreaterThanOrEqual(1);
  });
});

// ---------------------------------------------------------------------------
// Slice 5: cancellation, customer cancel requests, overdue sweep
// ---------------------------------------------------------------------------

/** A card counter order at A-Q1 (paid in the open shift). */
async function sellAtCounter() {
  const lines = [line("TS01-M")];
  const priced = await quote({ branchId: branch.A.id, channel: "COUNTER", lines }, as.posA);
  const response = await request(app)
    .post(api("/pos/orders"))
    .set(as.posA)
    .set(key())
    .send({
      terminalId: terminal.A1,
      channel: "COUNTER",
      lines,
      payment: { method: "CARD" },
      expectedTotalVnd: priced.totalVnd,
    })
    .expect(201);
  return response.body.data as { id: string; shiftId: string; totalVnd: number };
}
/** An online COD order at branch A, accepted by POS A. */
async function acceptedOnline(auth: Record<string, string> = browser) {
  const placed = await placeOnline("A", [line("TS01-M")], auth, "0900000002");
  expect(placed.status).toBe(201);
  const id = placed.body.data.id as string;
  await request(app)
    .post(api(`/orders/${id}/accept`))
    .set(as.posA)
    .send({ expectedStatus: "PENDING_CONFIRMATION" })
    .expect(200);
  return id;
}
const cancelOrder = (
  orderId: string,
  expectedStatus: string,
  reason: string,
  auth: Record<string, string> = as.posA,
) =>
  request(app)
    .post(api(`/orders/${orderId}/cancel`))
    .set(auth)
    .send({ expectedStatus, reason, note: "Khách đổi ý" });
const requestCancel = (orderId: string, auth: Record<string, string> = as.silver) =>
  request(app)
    .post(api(`/customers/me/orders/${orderId}/cancel-requests`))
    .set(auth)
    .send({ reason: "Đặt nhầm chi nhánh rồi ạ" });

describe("S7 cancel", () => {
  it("AT-OR-24 voids the payment of a counter order while its shift is open", async () => {
    const sold = await sellAtCounter();
    const cancelled = await cancelOrder(sold.id, "CONFIRMED", "STORE_CANCELLED").expect(200);
    expect(cancelled.body.data).toMatchObject({
      status: "CANCELLED",
      cancelReason: "STORE_CANCELLED",
      cancelNote: "Khách đổi ý",
      paymentStatus: "VOIDED",
    });
    expect(cancelled.body.data.payments).toEqual([
      expect.objectContaining({ status: "VOIDED", voidedAt: expect.any(String) }),
    ]);
    for (const action of ["ORDER_CANCELLED", "ORDER_PAYMENT_VOIDED"])
      expect(await db.auditLog.count({ where: { targetId: sold.id, action } })).toBe(1);
    await cancelOrder(sold.id, "CONFIRMED", "STORE_CANCELLED").expect(409);
  });

  it("AT-OR-25 leaves orders in preparation to the branch manager", async () => {
    const sold = await sellAtCounter();
    await progress(sold.id, "START", "CONFIRMED").expect(200);
    const pos = await cancelOrder(sold.id, "PREPARING", "OUT_OF_STOCK").expect(403);
    expect(pos.body.error.code).toBe("OR_CANCEL_FORBIDDEN");
    await cancelOrder(sold.id, "PREPARING", "OUT_OF_STOCK", as.posB).expect(404);
    const manager = await cancelOrder(sold.id, "PREPARING", "OUT_OF_STOCK", as.mgrA).expect(200);
    expect(manager.body.data).toMatchObject({ status: "CANCELLED", paymentStatus: "VOIDED" });
  });

  it("AT-OR-26 requires a refund once the payment's shift is closed", async () => {
    const sold = await sellAtCounter();
    await request(app)
      .post(api(`/cash-shifts/${sold.shiftId}/close`))
      .set(as.mgrA)
      .send({ closingCashVnd: 500000 })
      .expect(200);
    try {
      const refused = await cancelOrder(sold.id, "CONFIRMED", "STORE_CANCELLED", as.mgrA).expect(
        409,
      );
      expect(refused.body.error.code).toBe("OR_REFUND_REQUIRED");
      const order = await db.order.findUniqueOrThrow({
        where: { id: sold.id },
        include: { payments: true },
      });
      expect(order).toMatchObject({ status: "CONFIRMED", paymentStatus: "PAID" });
      expect(order.payments.map((p) => p.status)).toEqual(["SUCCEEDED"]);
    } finally {
      await request(app)
        .post(api("/cash-shifts/open"))
        .set(as.mgrA)
        .send({ terminalId: terminal.A1, openingCashVnd: 500000 })
        .expect(201);
    }
  });

  it("AT-OR-27 reports a failed delivery only while delivering", async () => {
    const id = await acceptedOnline();
    const early = await cancelOrder(id, "CONFIRMED", "DELIVERY_FAILED").expect(403);
    expect(early.body.error.code).toBe("OR_CANCEL_FORBIDDEN");
    await progress(id, "START", "CONFIRMED").expect(200);
    await progress(id, "READY", "PREPARING").expect(200);
    await progress(id, "DISPATCH", "READY").expect(200);
    const failed = await cancelOrder(id, "DELIVERING", "DELIVERY_FAILED").expect(200);
    expect(failed.body.data).toMatchObject({
      status: "CANCELLED",
      cancelReason: "DELIVERY_FAILED",
      paymentStatus: "UNPAID",
      payments: [],
    });
  });

  it("validates the reason and refuses ADMIN (no orders.cancel)", async () => {
    const sold = await sellAtCounter();
    await cancelOrder(sold.id, "CONFIRMED", "CUSTOMER_REQUEST").expect(422);
    await cancelOrder(sold.id, "CONFIRMED", "STORE_CANCELLED", as.admin).expect(403);
    const stale = await cancelOrder(sold.id, "PREPARING", "STORE_CANCELLED").expect(409);
    expect(stale.body.error.code).toBe("OR_STATUS_CHANGED");
  });
});

describe("C4, S10–S12 customer cancel requests", () => {
  it("AT-OR-28 requests, rejects, requests again and approves", async () => {
    const id = await acceptedOnline(as.silver);
    const first = await requestCancel(id).expect(201);
    expect(first.body.data.cancelRequest).toMatchObject({ status: "PENDING" });
    expect(first.body.data.canRequestCancel).toBe(false);
    const twice = await requestCancel(id).expect(409);
    expect(twice.body.error.code).toBe("OR_CANCEL_REQUEST_PENDING");
    await requestCancel(id, as.vip).expect(404);

    const list = await request(app).get(api("/order-cancel-requests")).set(as.mgrA).expect(200);
    const listed = list.body.data.find((r: { order: { id: string } }) => r.order.id === id);
    expect(listed).toMatchObject({ status: "PENDING", order: { status: "CONFIRMED" } });
    const counts = await request(app).get(api("/orders/counts")).set(as.posA).expect(200);
    expect(counts.body.data.pendingCancelRequests).toBeGreaterThanOrEqual(1);
    await request(app).get(api("/order-cancel-requests")).set(as.posB).expect(200);
    await request(app)
      .post(api(`/order-cancel-requests/${listed.id as string}/reject`))
      .set(as.posB)
      .send({ note: "Không thuộc chi nhánh" })
      .expect(404);

    await request(app)
      .post(api(`/order-cancel-requests/${listed.id as string}/reject`))
      .set(as.posA)
      .send({})
      .expect(422);
    const rejected = await request(app)
      .post(api(`/order-cancel-requests/${listed.id as string}/reject`))
      .set(as.posA)
      .send({ note: "Đơn đang được chuẩn bị" })
      .expect(200);
    expect(rejected.body.data.status).toBe("CONFIRMED");
    const mine = await request(app)
      .get(api(`/customers/me/orders/${id}`))
      .set(as.silver)
      .expect(200);
    expect(mine.body.data.cancelRequest).toMatchObject({
      status: "REJECTED",
      reviewNote: "Đơn đang được chuẩn bị",
    });

    await requestCancel(id).expect(201);
    const again = await request(app)
      .get(api("/order-cancel-requests?status=PENDING"))
      .set(as.posA)
      .expect(200);
    const second = again.body.data.find((r: { order: { id: string } }) => r.order.id === id);
    const approved = await request(app)
      .post(api(`/order-cancel-requests/${second.id as string}/approve`))
      .set(as.posA)
      .send({})
      .expect(200);
    expect(approved.body.data).toMatchObject({
      status: "CANCELLED",
      cancelReason: "CUSTOMER_REQUEST",
      paymentStatus: "UNPAID",
    });
    const done = await request(app)
      .post(api(`/order-cancel-requests/${second.id as string}/approve`))
      .set(as.posA)
      .send({})
      .expect(409);
    expect(done.body.error.code).toBe("OR_INVALID_STATE");
    await requestCancel(id).expect(409);
  });

  it("AT-OR-29 only lets staff reject a request once preparation started", async () => {
    const id = await acceptedOnline(as.silver);
    await requestCancel(id).expect(201);
    await progress(id, "START", "CONFIRMED").expect(200);
    const list = await request(app).get(api("/order-cancel-requests")).set(as.posA).expect(200);
    const pending = list.body.data.find((r: { order: { id: string } }) => r.order.id === id);
    const refused = await request(app)
      .post(api(`/order-cancel-requests/${pending.id as string}/approve`))
      .set(as.posA)
      .send({ note: "" })
      .expect(409);
    expect(refused.body.error.code).toBe("OR_CANCEL_NOT_ALLOWED");
    await request(app)
      .post(api(`/order-cancel-requests/${pending.id as string}/reject`))
      .set(as.posA)
      .send({ note: "Đã bắt đầu pha" })
      .expect(200);
    expect(
      (await db.order.findUniqueOrThrow({ where: { id }, select: { status: true } })).status,
    ).toBe("PREPARING");
  });

  it("closes a pending request when the store cancels the order", async () => {
    const id = await acceptedOnline(as.silver);
    await requestCancel(id).expect(201);
    await cancelOrder(id, "CONFIRMED", "OUT_OF_STOCK").expect(200);
    const request_ = await db.orderCancelRequest.findFirstOrThrow({ where: { orderId: id } });
    expect(request_.status).toBe("REJECTED");
    expect(request_.reviewNote).not.toBe("");
  });
});

describe("BR-16 overdue sweep", () => {
  it("AT-OR-19 cancels orders not accepted in time as SYSTEM", async () => {
    const placed = await placeOnline("A", [line("TS01-M")], as.silver, "0900000002");
    const id = placed.body.data.id as string;
    await requestCancel(id).expect(201);
    expect(await orderService.expireConfirmations()).toBe(0);

    const saved = now;
    now = new Date(now.getTime() + 6 * 60_000);
    try {
      const late = await request(app)
        .post(api(`/orders/${id}/accept`))
        .set(as.posA)
        .send({ expectedStatus: "PENDING_CONFIRMATION" })
        .expect(409);
      expect(late.body.error.code).toBe("OR_CONFIRMATION_EXPIRED");
      expect(await orderService.expireConfirmations()).toBeGreaterThanOrEqual(1);
      expect(await orderService.expireConfirmations()).toBe(0);
    } finally {
      now = saved;
    }
    const order = await request(app)
      .get(api(`/orders/${id}`))
      .set(as.posA)
      .expect(200);
    expect(order.body.data).toMatchObject({
      status: "CANCELLED",
      cancelReason: "CONFIRMATION_TIMEOUT",
    });
    expect(order.body.data.timeline.at(-1)).toMatchObject({
      fromStatus: "PENDING_CONFIRMATION",
      toStatus: "CANCELLED",
      actorType: "SYSTEM",
      actorId: null,
    });
    expect(order.body.data.pendingCancelRequest).toBeNull();
    expect(
      await db.order.count({
        where: {
          status: "PENDING_CONFIRMATION",
          confirmDueAt: { lt: new Date(now.getTime() + 6 * 60_000) },
        },
      }),
    ).toBe(0);
  });
});

describe("BR-14 COD shift when a manager completes the delivery (bug 8)", () => {
  /** An online COD order at branch A, out for delivery. */
  async function delivering() {
    const id = await acceptedOnline();
    await progress(id, "START", "CONFIRMED").expect(200);
    await progress(id, "READY", "PREPARING").expect(200);
    await progress(id, "DISPATCH", "READY").expect(200);
    return id;
  }
  const complete = (id: string, shiftId?: string) =>
    request(app)
      .post(api(`/orders/${id}/progress`))
      .set(as.mgrA)
      .send({ action: "COMPLETE", expectedStatus: "DELIVERING", ...(shiftId ? { shiftId } : {}) });
  const openShift = async (terminalId: string) =>
    (await db.cashShift.findFirstOrThrow({ where: { terminalId, closedAt: null } })).id;

  it("records the cash in the branch's only open shift", async () => {
    const id = await delivering();
    const done = await complete(id).expect(200);
    expect(done.body.data.payments).toEqual([
      expect.objectContaining({ method: "COD", shiftId: await openShift(terminal.A1) }),
    ]);
  });

  it("asks which shift when several are open, and refuses a shift that is not open", async () => {
    const opened = await request(app)
      .post(api("/cash-shifts/open"))
      .set(as.mgrA)
      .send({ terminalId: terminal.A2, openingCashVnd: 200000 })
      .expect(201);
    const second = opened.body.data.id as string;
    try {
      const id = await delivering();
      const ask = await complete(id).expect(409);
      expect(ask.body.error.code).toBe("OR_SHIFT_REQUIRED");
      expect(ask.body.error.details.shifts).toHaveLength(2);
      const unknown = await complete(id, randomUUID()).expect(409);
      expect(unknown.body.error.code).toBe("OR_SHIFT_NOT_OPEN");
      const still = await db.order.findUniqueOrThrow({ where: { id }, include: { payments: true } });
      expect(still).toMatchObject({ status: "DELIVERING", paymentStatus: "UNPAID", payments: [] });
      const done = await complete(id, second).expect(200);
      expect(done.body.data.payments).toEqual([expect.objectContaining({ shiftId: second })]);
    } finally {
      await request(app)
        .post(api(`/cash-shifts/${second}/close`))
        .set(as.mgrA)
        .send({ closingCashVnd: 200000 })
        .expect(200);
    }
  });

  it("refuses to complete a COD order while the branch has no open shift", async () => {
    const id = await delivering();
    const shift = await openShift(terminal.A1);
    await request(app)
      .post(api(`/cash-shifts/${shift}/close`))
      .set(as.mgrA)
      .send({ closingCashVnd: 500000 })
      .expect(200);
    try {
      const refused = await complete(id).expect(409);
      expect(refused.body.error.code).toBe("OR_SHIFT_NOT_OPEN");
    } finally {
      await request(app)
        .post(api("/cash-shifts/open"))
        .set(as.mgrA)
        .send({ terminalId: terminal.A1, openingCashVnd: 500000 })
        .expect(201);
    }
    const done = await complete(id).expect(200);
    expect(done.body.data.payments[0].shiftId).toBe(await openShift(terminal.A1));
  });
});