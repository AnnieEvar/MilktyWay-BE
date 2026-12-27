import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import pino from "pino";
import { randomUUID } from "node:crypto";
import { createApp } from "../../src/app.js";
import { loadConfig } from "../../src/config/env.js";
import { createContainer } from "../../src/bootstrap/container.js";
import { createPrismaClient } from "../../src/shared/infrastructure/database/prisma-client.js";
import { vietnamClock } from "../../src/modules/promotion/domain/promotion.js";

// Promotion acceptance tests (doc/modules/promotion/04 §2). Own branches PMA–PMC, staff, terminals
// and promotions (codes T-…) so the seed and other test files do not interfere.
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
  ACCESS_TOKEN_SECRET: "q".repeat(64),
  OTP_HMAC_SECRET: "r".repeat(64),
  OTP_PROVIDER: "development",
});

let now = new Date();
const mailbox = new Map<string, { code: string }>();
let app: ReturnType<typeof createApp>;
let orderService: Awaited<ReturnType<typeof createContainer>>["orderService"];
const branch: Record<"A" | "B" | "C", string> = {} as never;
const terminal: Record<"A" | "B", string> = {} as never;
const as: Record<
  "posA" | "posB" | "posC" | "mgrA" | "admin" | "vip",
  Record<string, string>
> = {} as never;
const variants: Record<string, string> = {};
let milkTea = "";

const api = (path: string) => `/api/v1${path}`;
const line = (sku: string, quantity = 1) => ({ variantId: variants[sku], quantity, options: [] });
/** TS01-M × 2 (78.000) + TT01-M × 1 (35.000): subtotal 113.000. */
const cart = () => [line("TS01-M", 2), line("TT01-M")];
const today = () => vietnamClock(now).date;
const plusDays = (iso: string, days: number) =>
  new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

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

interface PromotionBody {
  [key: string]: unknown;
}
/** P3 as ADMIN, active by default, all day, every channel and branch. */
async function createPromotion(body: PromotionBody) {
  const response = await request(app)
    .post(api("/promotions"))
    .set(as.admin)
    .send({
      name: `KM ${String(body.code)}`,
      discountType: "PERCENT",
      discountValue: 10,
      channels: ["COUNTER", "TAKEAWAY", "ONLINE"],
      startsOn: today(),
      endsOn: plusDays(today(), 30),
      hourFrom: "00:00",
      hourTo: "23:59",
      budgetVnd: 5_000_000,
      usageLimit: 1000,
      stackWithMemberTier: true,
      stacking: "STACKABLE",
      activate: true,
      ...body,
    })
    .expect(201);
  return response.body.data as { id: string; code: string; lockVersion: number };
}
const getPromotion = async (id: string, auth = as.admin) =>
  (
    await request(app)
      .get(api(`/promotions/${id}`))
      .set(auth)
      .expect(200)
  ).body.data;

async function quote(body: Record<string, unknown>, auth: Record<string, string> = as.posA) {
  return (await request(app).post(api("/orders/quote")).set(auth).send(body).expect(200)).body.data;
}
const counterQuote = (codes: string[], extra: Record<string, unknown> = {}, auth = as.posA) =>
  quote(
    { branchId: branch.A, channel: "COUNTER", lines: cart(), promotionCodes: codes, ...extra },
    auth,
  );
const reasonOf = (priced: { promotions: { reason: { code: string } | null }[] }) =>
  priced.promotions[0]?.reason?.code;

/** S1 at PMA with a card payment; expected total from a fresh quote unless given. */
async function sell(
  codes: string[],
  options: { lines?: unknown[]; phone?: string; expected?: number; key?: string } = {},
  status?: number,
) {
  const lines = options.lines ?? cart();
  const expected =
    options.expected ??
    (
      await counterQuote(codes, {
        lines,
        ...(options.phone ? { customerPhone: options.phone } : {}),
      })
    ).totalVnd;
  const response = await request(app)
    .post(api("/pos/orders"))
    .set(as.posA)
    .set({ "Idempotency-Key": options.key ?? randomUUID() })
    .send({
      terminalId: terminal.A,
      channel: "COUNTER",
      lines,
      ...(options.phone ? { customerPhone: options.phone } : {}),
      payment: { method: "CARD" },
      expectedTotalVnd: expected,
      promotionCodes: codes,
    });
  if (status !== undefined) expect(response.status, JSON.stringify(response.body)).toBe(status);
  return response;
}
const cancel = (orderId: string) =>
  request(app)
    .post(api(`/orders/${orderId}/cancel`))
    .set(as.mgrA)
    .send({ expectedStatus: "CONFIRMED", reason: "STORE_CANCELLED", note: "Khách đổi ý" })
    .expect(200);

beforeAll(async () => {
  const container = await createContainer(config, runtime, {
    clock: () => now,
    otp: {
      deliver: async (input) => {
        mailbox.set(input.challengeId, input);
      },
    },
  });
  orderService = container.orderService;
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
  await db.rateLimitBucket.deleteMany();

  for (const name of ["A", "B", "C"] as const)
    branch[name] = (
      await db.branch.create({ data: { code: `PM${name}`, name: `Chi nhánh KM ${name}` } })
    ).id;
  terminal.A = (await db.posTerminal.create({ data: { branchId: branch.A, code: "Q1" } })).id;
  terminal.B = (await db.posTerminal.create({ data: { branchId: branch.B, code: "Q1" } })).id;

  const passwordHash = await container.passwords.hash(PASSWORD);
  const since = new Date(now.getTime() - 86_400_000);
  for (const [code, role, branchId, terminalId] of [
    ["PM-POS-A", "POS_STAFF", branch.A, terminal.A],
    ["PM-POS-B", "POS_STAFF", branch.B, terminal.B],
    ["PM-POS-C", "POS_STAFF", branch.C, null],
    ["PM-MGR-A", "BRANCH_MANAGER", branch.A, null],
    ["PM-MGR-B", "BRANCH_MANAGER", branch.B, null],
  ] as const)
    await db.user.create({
      data: {
        employeeCode: code,
        fullName: code,
        email: `${code.toLowerCase()}@example.test`,
        passwordHash,
        role,
        assignments: { create: { branchId, terminalId, startedAt: since } },
      },
    });

  as.posA = await staffLogin("pm-pos-a@example.test");
  as.posB = await staffLogin("pm-pos-b@example.test");
  as.posC = await staffLogin("pm-pos-c@example.test");
  as.mgrA = await staffLogin("pm-mgr-a@example.test");
  const mgrB = await staffLogin("pm-mgr-b@example.test");
  as.admin = await staffLogin("admin@example.test");
  as.vip = await customerLogin("0900000001");

  for (const [auth, terminalId] of [
    [as.mgrA, terminal.A],
    [mgrB, terminal.B],
  ] as const)
    await request(app)
      .post(api("/cash-shifts/open"))
      .set(auth)
      .send({ terminalId, openingCashVnd: 500000 })
      .expect(201);

  for (const variant of await db.productVariant.findMany({
    where: { sku: { in: ["TS01-M", "TT01-M"] } },
  }))
    variants[variant.sku] = variant.id;
  milkTea = (await db.category.findUniqueOrThrow({ where: { code: "milk-tea" } })).id;
});

afterAll(async () => {
  await runtime.$disconnect();
  await db.$disconnect();
});

// ---------------------------------------------------------------------------
// 2.1 Codes on quotes
// ---------------------------------------------------------------------------

let ts20: { id: string; code: string; lockVersion: number };
let m2t1: { id: string; code: string; lockVersion: number };
let on10k: { id: string; code: string; lockVersion: number };

describe("PM codes on quotes", () => {
  beforeAll(async () => {
    ts20 = await createPromotion({
      code: "T-TS20",
      discountValue: 20,
      categoryId: milkTea,
      priority: 3,
    });
    m2t1 = await createPromotion({
      code: "T-M2T1",
      discountType: "BUY_X_GET_Y",
      discountValue: 0,
      buyQuantity: 2,
      giftQuantity: 1,
      channels: ["COUNTER", "TAKEAWAY"],
      branchMode: "INCLUDE",
      branchIds: [branch.A, branch.B],
      usageScope: "BRANCH",
      usageLimit: 100,
      stacking: "EXCLUSIVE",
      stackWithMemberTier: false,
      priority: 5,
    });
    on10k = await createPromotion({
      code: "T-ON10K",
      discountType: "FIXED",
      discountValue: 10000,
      channels: ["ONLINE"],
      minQuantity: 2,
      oncePerMember: true,
      usageScope: "DAILY",
      usageLimit: 50,
      priority: 2,
    });
  });

  it("AT-PM-01/02 discounts milk tea after the member discount", async () => {
    const plain = await counterQuote(["t-ts20"]);
    expect(plain.promotions[0]).toMatchObject({
      code: "T-TS20",
      result: "APPLIED",
      discountVnd: 15600,
    });
    expect(plain).toMatchObject({
      subtotalVnd: 113000,
      promotionDiscountVnd: 15600,
      totalVnd: 97400,
    });
    expect(plain.lines.map((l: { discountVnd: number }) => l.discountVnd)).toEqual([15600, 0]);

    const silver = await counterQuote(["T-TS20"], { customerPhone: "0900000002" });
    expect(silver).toMatchObject({
      memberDiscountVnd: 5000,
      memberDiscountSuppressed: false,
      promotionDiscountVnd: 14910,
      totalVnd: 93090,
    });
  });

  it("AT-PM-03/04/05 buy 2 get 1, exclusive stacking, member discount switched off", async () => {
    const gift = await counterQuote(["T-M2T1"]);
    expect(gift).toMatchObject({ promotionDiscountVnd: 35000, totalVnd: 78000 });

    const both = await counterQuote(["T-TS20", "T-M2T1"]);
    expect(both.promotions.map((p: { result: string }) => p.result)).toEqual([
      "NOT_SELECTED",
      "APPLIED",
    ]);
    expect(reasonOf(both)).toBe("PM_NOT_STACKABLE");
    expect(both.totalVnd).toBe(78000);

    const silver = await counterQuote(["T-M2T1"], { customerPhone: "0900000002" });
    expect(silver).toMatchObject({
      memberDiscountSuppressed: true,
      memberDiscountVnd: 0,
      totalVnd: 78000,
    });
  });

  it("AT-PM-06/07 fixed online discount for members only", async () => {
    const body = {
      branchId: branch.A,
      channel: "ONLINE",
      lines: [line("TS01-M", 2)],
      promotionCodes: ["T-ON10K"],
    };
    const vip = await quote(body, as.vip);
    expect(vip).toMatchObject({
      memberDiscountVnd: 7800,
      promotionDiscountVnd: 10000,
      shippingFeeVnd: 15000,
      totalVnd: 75200,
    });
    const guest = await quote(body, browser);
    expect(reasonOf(guest)).toBe("PM_MEMBER_REQUIRED");
    expect(guest.promotionDiscountVnd).toBe(0);
  });

  it("AT-PM-08/09/10 rejects out-of-scope, short carts and inactive codes", async () => {
    expect(reasonOf(await counterQuote(["T-ON10K"]))).toBe("PM_OUT_OF_SCOPE");
    const atC = await quote(
      { branchId: branch.C, channel: "COUNTER", lines: cart(), promotionCodes: ["T-M2T1"] },
      as.posC,
    );
    expect(reasonOf(atC)).toBe("PM_OUT_OF_SCOPE");
    expect(reasonOf(await counterQuote(["T-M2T1"], { lines: [line("TS01-M", 2)] }))).toBe(
      "PM_MIN_QUANTITY",
    );
    const many = await counterQuote(["NOEL2026", "HE2026", "KHONGCO"]);
    expect(many.promotions.map((p: { reason: { code: string } }) => p.reason.code)).toEqual([
      "PM_NOT_ACTIVE",
      "PM_NOT_ACTIVE",
      "PM_CODE_NOT_FOUND",
    ]);
    expect(many.totalVnd).toBe(113000);
  });

  it("AT-PM-11 rejects a code outside its hours", async () => {
    const time = vietnamClock(now).time;
    const window = time < "12:00" ? ["22:00", "23:00"] : ["01:00", "02:00"];
    await createPromotion({ code: "T-HOURS", hourFrom: window[0], hourTo: window[1] });
    expect(reasonOf(await counterQuote(["T-HOURS"]))).toBe("PM_OUTSIDE_HOURS");
  });
});

// ---------------------------------------------------------------------------
// 2.2 Orders, redemptions, cancellation
// ---------------------------------------------------------------------------

describe("PM codes on orders", () => {
  it("AT-PM-15/16/17/24 records, rejects, releases and hashes codes", async () => {
    const key = randomUUID();
    const sold = await sell(["T-TS20"], { key, expected: 97400 }, 201);
    const order = sold.body.data;
    expect(order).toMatchObject({ promotionDiscountVnd: 15600, totalVnd: 97400 });
    expect(order.promotions).toEqual([
      expect.objectContaining({ code: "T-TS20", discountVnd: 15600, status: "APPLIED" }),
    ]);
    expect(order.items[0].discountVnd).toBe(15600);
    expect((await getPromotion(ts20.id)).usage).toMatchObject({ count: 1, budgetUsedVnd: 15600 });

    // Same key without the code: another request.
    const replay = await request(app)
      .post(api("/pos/orders"))
      .set(as.posA)
      .set({ "Idempotency-Key": key })
      .send({
        terminalId: terminal.A,
        channel: "COUNTER",
        lines: cart(),
        payment: { method: "CARD" },
        expectedTotalVnd: 97400,
      })
      .expect(409);
    expect(replay.body.error.code).toBe("OR_IDEMPOTENCY_CONFLICT");

    const rejected = await sell(["KHONGCO"], { expected: 113000 }, 422);
    expect(rejected.body.error.code).toBe("PM_PROMOTION_REJECTED");
    expect(rejected.body.error.details.promotions[0].reason.code).toBe("PM_CODE_NOT_FOUND");

    const cancelled = (await cancel(order.id)).body.data;
    expect(cancelled.promotions[0].status).toBe("RELEASED");
    const row = await db.orderPromotion.findFirstOrThrow({ where: { orderId: order.id } });
    expect(row.releasedAt).not.toBeNull();
    expect((await getPromotion(ts20.id)).usage).toMatchObject({ count: 0, budgetUsedVnd: 0 });
  });

  it("AT-PM-18 counts BRANCH usage per branch", async () => {
    await createPromotion({ code: "T-BR1", usageScope: "BRANCH", usageLimit: 1 });
    await sell(["T-BR1"], {}, 201);
    expect(reasonOf(await counterQuote(["T-BR1"]))).toBe("PM_USAGE_EXHAUSTED");
    const atB = await quote(
      { branchId: branch.B, channel: "COUNTER", lines: cart(), promotionCodes: ["T-BR1"] },
      as.posB,
    );
    expect(atB.promotions[0].result).toBe("APPLIED");
  });

  it("AT-PM-19 lets a member use a once-per-member code again after a cancellation", async () => {
    await createPromotion({ code: "T-ONCE", oncePerMember: true });
    const phone = "0900000002";
    const first = await sell(["T-ONCE"], { phone }, 201);
    expect(reasonOf(await counterQuote(["T-ONCE"], { customerPhone: phone }))).toBe(
      "PM_ALREADY_USED",
    );
    await cancel(first.body.data.id);
    expect((await counterQuote(["T-ONCE"], { customerPhone: phone })).promotions[0].result).toBe(
      "APPLIED",
    );
  });

  it("AT-PM-20/34 stops on budget; a spent promotion reads ENDED while stored ACTIVE", async () => {
    const spent = await createPromotion({
      code: "T-BUDGET",
      discountValue: 20,
      categoryId: milkTea,
      budgetVnd: 15600,
    });
    await sell(["T-BUDGET"], {}, 201);
    expect(reasonOf(await counterQuote(["T-BUDGET"]))).toBe("PM_NOT_ACTIVE");
    const partial = await createPromotion({
      code: "T-BUDGET2",
      discountValue: 20,
      categoryId: milkTea,
      budgetVnd: 20000,
    });
    await sell(["T-BUDGET2"], {}, 201);
    expect(reasonOf(await counterQuote(["T-BUDGET2"]))).toBe("PM_BUDGET_EXHAUSTED");

    const ended = await request(app)
      .get(api("/promotions?effectiveStatus=ENDED&q=T-BUDGET&pageSize=100"))
      .set(as.admin)
      .expect(200);
    const codes = ended.body.data.map((p: { code: string }) => p.code);
    expect(codes).toContain("T-BUDGET");
    expect(codes).not.toContain("T-BUDGET2");
    expect((await getPromotion(spent.id)).status).toBe("ACTIVE");
    expect(partial.code).toBe("T-BUDGET2");
  });

  it("AT-PM-21 never gives the last redemption twice", async () => {
    await createPromotion({ code: "T-LAST", usageLimit: 1 });
    const expected = (await counterQuote(["T-LAST"])).totalVnd;
    const results = await Promise.all([
      sell(["T-LAST"], { expected }),
      sell(["T-LAST"], { expected }),
    ]);
    const statuses = results.map((r) => r.status).sort();
    expect(statuses[0]).toBe(201);
    expect([409, 422]).toContain(statuses[1]);
    expect(await db.orderPromotion.count({ where: { code: "T-LAST", status: "APPLIED" } })).toBe(1);
  });

  it("AT-PM-22/23 re-prices after an edit and keeps old orders' amounts", async () => {
    const edit = await createPromotion({ code: "T-EDIT", discountValue: 20, categoryId: milkTea });
    const patched = await request(app)
      .patch(api(`/promotions/${edit.id}`))
      .set(as.admin)
      .send({ lockVersion: edit.lockVersion, discountValue: 30 })
      .expect(200);
    const stale = await sell(["T-EDIT"], { expected: 97400 }, 409);
    expect(stale.body.error.code).toBe("OR_TOTAL_CHANGED");
    expect(stale.body.error.details.quote.promotionDiscountVnd).toBe(23400);
    const sold = (await sell(["T-EDIT"], { expected: 89600 }, 201)).body.data;
    await request(app)
      .patch(api(`/promotions/${edit.id}`))
      .set(as.admin)
      .send({ lockVersion: patched.body.data.lockVersion, discountValue: 40 })
      .expect(200);
    const detail = await request(app)
      .get(api(`/orders/${sold.id}`))
      .set(as.posA)
      .expect(200);
    expect(detail.body.data.promotionDiscountVnd).toBe(23400);
  });

  it("AT-PM-25 releases the redemption of an online order cancelled by the sweep", async () => {
    const lines = [line("TS01-M", 2)];
    const priced = await quote(
      { branchId: branch.A, channel: "ONLINE", lines, promotionCodes: ["T-ON10K"] },
      as.vip,
    );
    const placed = await request(app)
      .post(api("/orders"))
      .set(as.vip)
      .set({ "Idempotency-Key": randomUUID() })
      .send({
        branchId: branch.A,
        lines,
        recipient: { name: "Khách VIP", phone: "0900000001", address: "12 Nguyễn Huệ, Quận 1" },
        paymentMethod: "COD",
        expectedTotalVnd: priced.totalVnd,
        promotionCodes: ["T-ON10K"],
      })
      .expect(201);
    const saved = now;
    try {
      now = new Date(saved.getTime() + 10 * 60_000);
      expect(await orderService.expireConfirmations()).toBeGreaterThanOrEqual(1);
    } finally {
      now = saved;
    }
    const row = await db.orderPromotion.findFirstOrThrow({
      where: { orderId: placed.body.data.id },
    });
    expect(row.status).toBe("RELEASED");
  });
});

// ---------------------------------------------------------------------------
// 2.3 Managing promotions
// ---------------------------------------------------------------------------

describe("PM management", () => {
  it("AT-PM-26/27/28 validates codes, fields and activation", async () => {
    const taken = await request(app)
      .post(api("/promotions"))
      .set(as.admin)
      .send({
        code: "t-ts20",
        name: "Trùng",
        discountType: "PERCENT",
        discountValue: 5,
        channels: ["COUNTER"],
        startsOn: today(),
        endsOn: today(),
        hourFrom: "00:00",
        hourTo: "23:59",
        budgetVnd: 1000,
        usageLimit: 1,
      })
      .expect(409);
    expect(taken.body.error.code).toBe("PM_CODE_TAKEN");

    const base = {
      name: "Sai",
      discountType: "PERCENT",
      discountValue: 5,
      channels: ["COUNTER"],
      startsOn: today(),
      endsOn: today(),
      hourFrom: "00:00",
      hourTo: "23:59",
      budgetVnd: 1000,
      usageLimit: 1,
    };
    for (const [code, patch, field] of [
      ["T-BAD1", { productId: randomUUID(), categoryId: milkTea }, "categoryId"],
      ["T-BAD2", { discountValue: 120 }, "discountValue"],
      ["T-BAD3", { discountType: "BUY_X_GET_Y", discountValue: 0, giftQuantity: 1 }, "buyQuantity"],
      ["T-BAD4", { hourFrom: "12:00", hourTo: "12:00" }, "hourTo"],
    ] as const) {
      const response = await request(app)
        .post(api("/promotions"))
        .set(as.admin)
        .send({ ...base, code, ...patch })
        .expect(422);
      expect(response.body.error.code).toBe("VALIDATION_ERROR");
      expect(response.body.error.details.map((d: { path: string }) => d.path)).toContain(field);
    }

    const late = await request(app)
      .post(api("/promotions"))
      .set(as.admin)
      .send({
        ...base,
        code: "T-LATE",
        startsOn: plusDays(today(), -5),
        endsOn: plusDays(today(), -1),
        activate: true,
      })
      .expect(422);
    expect(late.body.error.code).toBe("PM_NOT_ACTIVATABLE");
  });

  it("AT-PM-29/31 activates drafts, guards lockVersion and deletes drafts only", async () => {
    const draft = await createPromotion({ code: "T-DRAFT", activate: false });
    expect(draft).toMatchObject({ status: "DRAFT", effectiveStatus: "DRAFT" });
    const active = await request(app)
      .post(api(`/promotions/${draft.id}/activate`))
      .set(as.admin)
      .send({ lockVersion: draft.lockVersion })
      .expect(200);
    expect(active.body.data.effectiveStatus).toBe("ACTIVE");
    const stale = await request(app)
      .patch(api(`/promotions/${draft.id}`))
      .set(as.admin)
      .send({ lockVersion: draft.lockVersion, name: "Đổi tên" })
      .expect(409);
    expect(stale.body.error.code).toBe("PM_VERSION_CONFLICT");
    expect(stale.body.error.details.current.lockVersion).toBe(active.body.data.lockVersion);

    const deleteActive = await request(app)
      .delete(api(`/promotions/${draft.id}?lockVersion=${active.body.data.lockVersion}`))
      .set(as.admin)
      .expect(409);
    expect(deleteActive.body.error.code).toBe("PM_INVALID_STATE");
    const other = await createPromotion({ code: "T-DRAFT2", activate: false });
    await request(app)
      .delete(api(`/promotions/${other.id}?lockVersion=${other.lockVersion}`))
      .set(as.admin)
      .expect(204);
    await request(app)
      .get(api(`/promotions/${other.id}`))
      .set(as.admin)
      .expect(404);
  });

  it("AT-PM-30 locks fields once a promotion was redeemed", async () => {
    const current = await getPromotion(ts20.id);
    expect(current.hasRedemptions).toBe(true);
    const code = await request(app)
      .patch(api(`/promotions/${ts20.id}`))
      .set(as.admin)
      .send({ lockVersion: current.lockVersion, code: "T-TS21" })
      .expect(409);
    expect(code.body.error).toMatchObject({ code: "PM_IN_USE", details: { field: "code" } });
    const spent = (await request(app).get(api("/promotions?q=T-BUDGET2")).set(as.admin).expect(200))
      .body.data[0];
    const budget = await request(app)
      .patch(api(`/promotions/${spent.id}`))
      .set(as.admin)
      .send({ lockVersion: spent.lockVersion, budgetVnd: 1000 })
      .expect(409);
    expect(budget.body.error.details.field).toBe("budgetVnd");
  });

  it("M07 keeps benefit and rule text, editable after redemptions", async () => {
    const plain = await getPromotion((await createPromotion({ code: "T-TEXT0" })).id);
    expect(plain).toMatchObject({ benefit: "", naturalRuleText: "" });
    const current = await getPromotion(ts20.id);
    expect(current.hasRedemptions).toBe(true);
    const edited = await request(app)
      .patch(api(`/promotions/${ts20.id}`))
      .set(as.admin)
      .send({
        lockVersion: current.lockVersion,
        benefit: "  Giảm 20% trà sữa  ",
        naturalRuleText: "Áp dụng cho ly size M trở lên.",
      })
      .expect(200);
    expect(edited.body.data).toMatchObject({
      benefit: "Giảm 20% trà sữa",
      naturalRuleText: "Áp dụng cho ly size M trở lên.",
      lockVersion: current.lockVersion + 1,
    });
    const online = await request(app)
      .get(api(`/promotions/available?branchId=${branch.A}&channel=ONLINE`))
      .expect(200);
    expect(online.body.data.find((p: { code: string }) => p.code === "T-TS20")).toMatchObject({
      benefit: "Giảm 20% trà sữa",
    });
    await request(app)
      .patch(api(`/promotions/${ts20.id}`))
      .set(as.admin)
      .send({ lockVersion: current.lockVersion + 1, benefit: "x".repeat(201) })
      .expect(422);
  });

  it("AT-PM-32 ends a promotion for good", async () => {
    const short = await createPromotion({ code: "T-END" });
    const ended = await request(app)
      .post(api(`/promotions/${short.id}/end`))
      .set(as.admin)
      .send({ lockVersion: short.lockVersion, reason: "Hết nguyên liệu" })
      .expect(200);
    expect(ended.body.data).toMatchObject({ status: "ENDED", effectiveStatus: "ENDED" });
    const patch = await request(app)
      .patch(api(`/promotions/${short.id}`))
      .set(as.admin)
      .send({ lockVersion: ended.body.data.lockVersion, name: "Lại" })
      .expect(409);
    expect(patch.body.error.code).toBe("PM_INVALID_STATE");
    expect(reasonOf(await counterQuote(["T-END"]))).toBe("PM_NOT_ACTIVE");
  });

  it("AT-PM-35/36 scopes reads to branch staff and the public list", async () => {
    await request(app)
      .post(api("/promotions"))
      .set(as.mgrA)
      .send({
        code: "T-MGR",
        name: "QLCN",
        discountType: "PERCENT",
        discountValue: 5,
        channels: ["COUNTER"],
        startsOn: today(),
        endsOn: today(),
        hourFrom: "00:00",
        hourTo: "23:59",
        budgetVnd: 1000,
        usageLimit: 1,
      })
      .expect(403);
    const atC = await request(app).get(api("/promotions?pageSize=100")).set(as.posC).expect(200);
    const codes = atC.body.data.map((p: { code: string }) => p.code);
    expect(codes).toContain("T-TS20");
    expect(codes).not.toContain("NOEL2026");
    expect(codes).not.toContain("T-M2T1");
    expect(atC.body.data[0].usage).not.toHaveProperty("budgetUsedVnd");
    await request(app)
      .get(api(`/promotions/${m2t1.id}`))
      .set(as.posC)
      .expect(404);
    await request(app)
      .get(api(`/promotions/${ts20.id}/redemptions`))
      .set(as.mgrA)
      .expect(403);

    const online = await request(app)
      .get(api(`/promotions/available?branchId=${branch.A}&channel=ONLINE`))
      .expect(200);
    const available = online.body.data.map((p: { code: string }) => p.code);
    expect(available).toEqual(expect.arrayContaining(["T-ON10K", "T-TS20"]));
    expect(available).not.toContain("T-M2T1");
    expect(online.body.data[0]).not.toHaveProperty("budgetVnd");
    await request(app)
      .get(api(`/promotions/available?branchId=${branch.A}&channel=COUNTER`))
      .expect(403);
    const counter = await request(app)
      .get(api(`/promotions/available?branchId=${branch.A}&channel=COUNTER`))
      .set(as.posA)
      .expect(200);
    expect(counter.body.data.map((p: { code: string }) => p.code)).toContain("T-M2T1");
  });

  it("P9 lists redemptions newest first", async () => {
    const list = await request(app)
      .get(api(`/promotions/${ts20.id}/redemptions?status=RELEASED`))
      .set(as.admin)
      .expect(200);
    expect(list.body.meta.total).toBe(1);
    expect(list.body.data[0]).toMatchObject({
      status: "RELEASED",
      discountVnd: 15600,
      branch: { code: "PMA" },
    });
  });

  it("AT-PM-33/37 turns promotions off at a branch and audits every write", async () => {
    const [m, t] = await Promise.all([getPromotion(m2t1.id), getPromotion(ts20.id)]);
    const response = await request(app)
      .post(api("/promotions/branch-scope"))
      .set(as.admin)
      .send({
        branchId: branch.B,
        enabled: false,
        promotions: [
          { id: m.id, lockVersion: m.lockVersion },
          { id: t.id, lockVersion: t.lockVersion },
        ],
      })
      .expect(200);
    const [mAfter, tAfter] = response.body.data;
    expect(mAfter).toMatchObject({ branchMode: "INCLUDE", lockVersion: m.lockVersion + 1 });
    expect(mAfter.branches.map((b: { code: string }) => b.code)).toEqual(["PMA"]);
    expect(tAfter).toMatchObject({ branchMode: "EXCLUDE" });
    expect(tAfter.branches.map((b: { code: string }) => b.code)).toEqual(["PMB"]);

    const actions = (
      await db.auditLog.findMany({ where: { targetId: { in: [m2t1.id, ts20.id, on10k.id] } } })
    ).map((row) => row.action);
    expect(actions).toEqual(
      expect.arrayContaining([
        "PROMOTION_CREATED",
        "PROMOTION_ACTIVATED",
        "PROMOTION_BRANCH_SCOPE_CHANGED",
      ]),
    );
  });
});
