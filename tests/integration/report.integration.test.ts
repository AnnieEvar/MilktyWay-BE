import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import pino from "pino";
import { randomUUID } from "node:crypto";
import { createApp } from "../../src/app.js";
import { loadConfig } from "../../src/config/env.js";
import { createContainer } from "../../src/bootstrap/container.js";
import { createPrismaClient } from "../../src/shared/infrastructure/database/prisma-client.js";
import { businessDate } from "../../src/modules/order/domain/identity.js";

// Report acceptance tests (doc/modules/report/04 §2). Own branches RPA–RPC, staff, members and a
// fixed set of orders written through the admin client (business dates and times must be exact).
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
  ACCESS_TOKEN_SECRET: "s".repeat(64),
  OTP_HMAC_SECRET: "t".repeat(64),
  OTP_PROVIDER: "development",
});

const D1 = "2026-12-14";
const D2 = "2026-12-15";
const RANGE = `from=${D1}&to=${D2}`;
let app: ReturnType<typeof createApp>;
const branch: Record<"A" | "B" | "C", string> = {} as never;
const user: Record<"mgrA" | "mgrC" | "posA", string> = {} as never;
const as: Record<"admin" | "mgrA" | "mgrC" | "posA", Record<string, string>> = {} as never;
const member: Record<"M1" | "M2", string> = {} as never;
const expenseIds: Record<"rent" | "pending", string> = {} as never;
const api = (path: string) => `/api/v1${path}`;
const today = () => businessDate(new Date());

async function staffLogin(email: string) {
  const response = await request(app)
    .post(api("/auth/login"))
    .set(browser)
    .send({ email, password: PASSWORD })
    .expect(200);
  return { ...browser, Authorization: `Bearer ${response.body.data.accessToken as string}` };
}
const get = async (path: string, auth = as.admin, status = 200) =>
  (await request(app).get(api(path)).set(auth).expect(status)).body;

interface Line {
  sku: "TS01-M" | "TT01-M";
  quantity: number;
  discount: number;
}
const variants: Record<
  string,
  { id: string; productId: string; code: string; name: string; price: number }
> = {};

/** One order of the fixture (04 §2), written directly with consistent money columns. */
async function order(input: {
  key: string;
  branchId: string;
  date: string;
  time: string;
  channel: "COUNTER" | "TAKEAWAY" | "ONLINE";
  status: "COMPLETED" | "CANCELLED" | "CONFIRMED";
  lines: Line[];
  member?: string;
  memberDiscount?: number;
  promotionDiscount?: number;
  shipping?: number;
  terminalId?: string;
  shiftId?: string;
}) {
  const subtotal = input.lines.reduce((s, l) => s + (variants[l.sku]?.price ?? 0) * l.quantity, 0);
  const memberDiscount = input.memberDiscount ?? 0;
  const promotionDiscount = input.promotionDiscount ?? 0;
  const shipping = input.shipping ?? 0;
  const online = input.channel === "ONLINE";
  const created = await db.order.create({
    data: {
      code: `RP-${input.key}`,
      queueNumber: 9000 + Number(input.key.slice(1)),
      businessDate: new Date(`${input.date}T00:00:00.000Z`),
      branchId: input.branchId,
      channel: input.channel,
      status: input.status,
      cancelReason: input.status === "CANCELLED" ? "STORE_CANCELLED" : null,
      cancelledAt: input.status === "CANCELLED" ? new Date(`${input.date}T05:00:00+07:00`) : null,
      paymentMethod: online ? "COD" : "CASH",
      paymentStatus: input.status === "CANCELLED" ? "VOIDED" : "PAID",
      customerId: input.member ?? null,
      memberTier: input.member ? "VIP" : null,
      recipientName: online ? "Khách RP" : null,
      recipientPhone: online ? "0933000002" : null,
      deliveryAddress: online ? "12 Nguyễn Huệ, Quận 1" : null,
      subtotalVnd: subtotal,
      memberDiscountVnd: memberDiscount,
      promotionDiscountVnd: promotionDiscount,
      shippingFeeVnd: shipping,
      totalVnd: subtotal - memberDiscount - promotionDiscount + shipping,
      terminalId: online ? null : (input.terminalId ?? null),
      shiftId: online ? null : (input.shiftId ?? null),
      createdById: online ? null : user.posA,
      idempotencyKey: `rp-${input.key}-${randomUUID()}`,
      requestHash: "rp",
      createdAt: new Date(`${input.date}T${input.time}:00+07:00`),
      items: {
        create: input.lines.map((line, index) => {
          const v = variants[line.sku] as (typeof variants)[string];
          return {
            lineNo: index + 1,
            variantId: v.id,
            productId: v.productId,
            productCode: v.code,
            productName: v.name,
            productType: "DRINK" as const,
            sku: line.sku,
            sizeCode: "M" as const,
            quantity: line.quantity,
            basePriceVnd: v.price,
            unitPriceVnd: v.price,
            lineTotalVnd: v.price * line.quantity,
            discountVnd: line.discount,
          };
        }),
      },
    },
  });
  return created.id;
}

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
    operationsService: container.operationsService, inventoryService: container.inventoryService, paymentService: container.paymentService,
    logger: pino({ enabled: false }),
    ready: async () => {},
  });
  await db.rateLimitBucket.deleteMany();

  for (const name of ["A", "B", "C"] as const)
    branch[name] = (
      await db.branch.create({ data: { code: `RP${name}`, name: `Chi nhánh BC ${name}` } })
    ).id;
  const terminal = (await db.posTerminal.create({ data: { branchId: branch.A, code: "Q1" } })).id;

  const passwordHash = await container.passwords.hash(PASSWORD);
  const since = new Date("2026-01-01T00:00:00Z");
  for (const [key, code, role, branchId] of [
    ["mgrA", "RP-MGR-A", "BRANCH_MANAGER", branch.A],
    ["mgrC", "RP-MGR-C", "BRANCH_MANAGER", branch.C],
    ["posA", "RP-POS-A", "POS_STAFF", branch.A],
  ] as const)
    user[key] = (
      await db.user.create({
        data: {
          employeeCode: code,
          fullName: code,
          email: `${code.toLowerCase()}@example.test`,
          passwordHash,
          role,
          assignments: { create: { branchId, startedAt: since } },
        },
      })
    ).id;
  as.admin = await staffLogin("admin@example.test");
  as.mgrA = await staffLogin("rp-mgr-a@example.test");
  as.mgrC = await staffLogin("rp-mgr-c@example.test");
  as.posA = await staffLogin("rp-pos-a@example.test");

  const shift = (
    await db.cashShift.create({
      data: {
        terminalId: terminal,
        openedById: user.mgrA,
        openedAt: new Date(`${D1}T07:00:00+07:00`),
        openingCashVnd: 500000,
      },
    })
  ).id;

  for (const v of await db.productVariant.findMany({
    where: { sku: { in: ["TS01-M", "TT01-M"] } },
    include: { product: true },
  }))
    variants[v.sku] = {
      id: v.id,
      productId: v.productId,
      code: v.product.code,
      name: v.product.name,
      price: v.sku === "TS01-M" ? 39000 : 35000,
    };

  for (const [key, phone, points] of [
    ["M1", "0933000001", 250],
    ["M2", "0933000002", 1250],
  ] as const) {
    member[key] = (
      await db.customer.create({
        data: {
          phone,
          fullName: `Hội viên ${key}`,
          verifiedAt: new Date("2026-11-01T00:00:00Z"),
          joinedAt: new Date("2026-11-01T03:00:00Z"),
          consentAt: new Date("2026-11-01T03:00:00Z"),
        },
      })
    ).id;
    await db.loyaltyTransaction.create({
      data: { customerId: member[key], type: "ADJUST", points },
    });
  }

  const promotion = await db.promotion.create({
    data: {
      code: "T-RP20",
      name: "Báo cáo 20%",
      status: "ACTIVE",
      discountType: "PERCENT",
      discountValue: 20,
      channels: ["COUNTER"],
      startsOn: new Date("2026-12-01T00:00:00Z"),
      endsOn: new Date("2026-12-31T00:00:00Z"),
      hourFrom: "00:00",
      hourTo: "23:59",
      budgetVnd: 1_000_000,
      usageLimit: 100,
      createdById: user.mgrA,
    },
  });

  const counter = { terminalId: terminal, shiftId: shift };
  await order({
    key: "O0",
    branchId: branch.B,
    date: "2026-12-01",
    time: "10:00",
    channel: "ONLINE",
    status: "COMPLETED",
    lines: [{ sku: "TT01-M", quantity: 1, discount: 3500 }],
    member: member.M2,
    memberDiscount: 3500,
    shipping: 0,
  });
  await order({
    key: "O1",
    branchId: branch.A,
    date: D1,
    time: "08:30",
    channel: "COUNTER",
    status: "COMPLETED",
    lines: [{ sku: "TS01-M", quantity: 2, discount: 0 }],
    ...counter,
  });
  await order({
    key: "O2",
    branchId: branch.A,
    date: D1,
    time: "15:10",
    channel: "TAKEAWAY",
    status: "COMPLETED",
    lines: [{ sku: "TT01-M", quantity: 1, discount: 5000 }],
    member: member.M1,
    memberDiscount: 5000,
    ...counter,
  });
  const o3 = await order({
    key: "O3",
    branchId: branch.A,
    date: D2,
    time: "09:05",
    channel: "COUNTER",
    status: "COMPLETED",
    lines: [
      { sku: "TS01-M", quantity: 2, discount: 15600 },
      { sku: "TT01-M", quantity: 1, discount: 0 },
    ],
    promotionDiscount: 15600,
    ...counter,
  });
  await order({
    key: "O4",
    branchId: branch.B,
    date: D2,
    time: "19:40",
    channel: "ONLINE",
    status: "COMPLETED",
    lines: [{ sku: "TS01-M", quantity: 1, discount: 3900 }],
    member: member.M2,
    memberDiscount: 3900,
    shipping: 15000,
  });
  await order({
    key: "O5",
    branchId: branch.A,
    date: D2,
    time: "10:00",
    channel: "COUNTER",
    status: "CANCELLED",
    lines: [{ sku: "TT01-M", quantity: 1, discount: 0 }],
    ...counter,
  });
  await order({
    key: "O6",
    branchId: branch.A,
    date: D2,
    time: "11:00",
    channel: "COUNTER",
    status: "CONFIRMED",
    lines: [{ sku: "TS01-M", quantity: 1, discount: 0 }],
    ...counter,
  });
  await db.orderPromotion.create({
    data: {
      orderId: o3,
      promotionId: promotion.id,
      branchId: branch.A,
      businessDate: new Date(`${D2}T00:00:00.000Z`),
      code: "T-RP20",
      name: promotion.name,
      discountType: "PERCENT",
      promotionVersion: 0,
      discountVnd: 15600,
      eligibleSubtotalVnd: 78000,
    },
  });

  const reviewed = { reviewedById: user.mgrA, reviewedAt: new Date() };
  const expense = (
    code: string,
    category: string,
    amount: number,
    extra: Record<string, unknown>,
  ) =>
    db.expense.create({
      data: {
        code,
        branchId: branch.A,
        category: category as "RENT",
        amountVnd: BigInt(amount),
        expenseDate: new Date("2026-12-10T00:00:00Z"),
        description: `Phiếu ${code}`,
        createdById: user.mgrA,
        ...extra,
      },
    });
  expenseIds.rent = (
    await expense("PC-RPA-9001", "RENT", 1_000_000, { status: "APPROVED", ...reviewed })
  ).id;
  await expense("PC-RPA-9002", "PAYROLL", 400_000, { status: "APPROVED", ...reviewed });
  await expense("PC-RPA-9003", "UTILITIES", 100_000, { status: "APPROVED", ...reviewed });
  expenseIds.pending = (await expense("PC-RPA-9004", "SUPPLIES", 50_000, {})).id;
  await expense("PC-RPA-9005", "MAINTENANCE", 30_000, {
    status: "REJECTED",
    ...reviewed,
    reviewNote: "Thiếu hóa đơn",
  });
  await expense("PC-RPA-9006", "WASTE", 20_000, {
    status: "VOIDED",
    ...reviewed,
    voidedById: user.mgrA,
    voidedAt: new Date(),
    voidReason: "Nhập trùng",
  });
});

afterAll(async () => {
  await runtime.$disconnect();
  await db.$disconnect();
});

const rowOf = <T extends { key?: string; branch?: { id: string } }>(rows: T[], id: string) =>
  rows.find((r) => r.key === id || r.branch?.id === id);

// ---------------------------------------------------------------------------
// 2.1 Sales, products, promotions, members
// ---------------------------------------------------------------------------

describe("RP sales reports", () => {
  it("AT-RP-01/03 totals the completed orders and compares with an empty previous period", async () => {
    const { data, meta } = await get(`/reports/sales?${RANGE}`);
    expect(data.totals).toMatchObject({
      orderCount: 4,
      grossSalesVnd: 265000,
      memberDiscountVnd: 8900,
      promotionDiscountVnd: 15600,
      discountVnd: 24500,
      discountRatePercent: 9.2,
      netSalesVnd: 240500,
      shippingFeeVnd: 15000,
      collectedVnd: 255500,
      averageOrderVnd: 60125,
      estimatedCogsVnd: 106000,
      grossProfitVnd: 134500,
      itemCount: 7,
      drinkCount: 7,
      drinksPerDay: 3.5,
      drinksPerOrder: 1.8,
      cancelledCount: 1,
      cancelRatePercent: 20,
    });
    expect(data.previous).toMatchObject({ from: "2026-12-12", to: "2026-12-13" });
    expect(data.previous.totals.orderCount).toBe(0);
    expect(data.changePercent.netSalesVnd).toBeNull();
    expect(data.cancelReasons).toEqual([{ reason: "STORE_CANCELLED", count: 1, valueVnd: 35000 }]);
    expect(meta.filters).toMatchObject({ from: D1, to: D2 });
  });

  it("AT-RP-02/05/06 groups by day, hour, week and quarter", async () => {
    const day = (await get(`/reports/sales?${RANGE}&groupBy=day`)).data.rows;
    expect(
      day.map((r: { key: string; orderCount: number; netSalesVnd: number }) => [
        r.key,
        r.orderCount,
        r.netSalesVnd,
      ]),
    ).toEqual([
      [D1, 2, 108000],
      [D2, 2, 132500],
    ]);
    const hours = (await get(`/reports/sales?${RANGE}&groupBy=hour`)).data.rows;
    expect(hours).toHaveLength(24);
    expect(
      hours
        .filter((r: { orderCount: number }) => r.orderCount > 0)
        .map((r: { key: string }) => r.key),
    ).toEqual(["8", "9", "15", "19"]);
    const weeks = (await get(`/reports/sales?from=2026-12-07&to=${D2}&groupBy=week`)).data.rows;
    expect(weeks.map((r: { key: string; orderCount: number }) => [r.key, r.orderCount])).toEqual([
      ["2026-W50", 0],
      ["2026-W51", 4],
    ]);
    const quarter = (await get(`/reports/sales?${RANGE}&groupBy=quarter`)).data.rows;
    expect(quarter).toEqual([
      expect.objectContaining({ key: "2026-Q4", label: "Quý 4/2026", orderCount: 4 }),
    ]);
  });

  it("AT-RP-04/07 groups by branch and channel, splits days by branch", async () => {
    const byBranch = (await get(`/reports/sales?${RANGE}&groupBy=branch`)).data.rows;
    expect(rowOf(byBranch, branch.A)).toMatchObject({
      orderCount: 3,
      netSalesVnd: 205400,
      growthPercent: null,
    });
    expect(rowOf(byBranch, branch.B)).toMatchObject({ orderCount: 1, netSalesVnd: 35100 });
    const byChannel = (await get(`/reports/sales?${RANGE}&groupBy=channel`)).data.rows;
    expect(
      byChannel.map((r: { key: string; netSalesVnd: number; sharePercent: number }) => [
        r.key,
        r.netSalesVnd,
        r.sharePercent,
      ]),
    ).toEqual([
      ["COUNTER", 175400, 72.9],
      ["TAKEAWAY", 30000, 12.5],
      ["ONLINE", 35100, 14.6],
    ]);
    const split = (await get(`/reports/sales?${RANGE}&groupBy=day&splitBy=branch`)).data.rows;
    expect(split[1].branches).toEqual(
      expect.arrayContaining([
        { branchId: branch.A, orderCount: 1, netSalesVnd: 97400, drinkCount: 3 },
        { branchId: branch.B, orderCount: 1, netSalesVnd: 35100, drinkCount: 1 },
      ]),
    );
  });

  it("AT-RP-08 rejects long ranges and invalid groupings", async () => {
    expect(
      (await get("/reports/sales?from=2025-01-01&to=2026-02-15", as.admin, 422)).error.code,
    ).toBe("RP_RANGE_TOO_LONG");
    expect((await get(`/reports/sales?from=${D2}&to=${D1}`, as.admin, 422)).error.code).toBe(
      "VALIDATION_ERROR",
    );
    expect(
      (await get(`/reports/sales?${RANGE}&groupBy=branch&splitBy=branch`, as.admin, 422)).error
        .code,
    ).toBe("VALIDATION_ERROR");
  });

  it("AT-RP-09/10 ranks variants and categories", async () => {
    const { data } = await get(`/reports/products?${RANGE}`);
    expect(data.rows[0]).toMatchObject({
      rank: 1,
      sku: "TS01-M",
      label: expect.stringContaining("(Size M)"),
      quantity: 5,
      grossSalesVnd: 195000,
      discountVnd: 19500,
      netSalesVnd: 175500,
      sharePercent: 73,
      trend: null,
    });
    expect(data.rows[1]).toMatchObject({
      sku: "TT01-M",
      quantity: 2,
      grossSalesVnd: 70000,
      discountVnd: 5000,
      netSalesVnd: 65000,
      sharePercent: 27,
    });
    const categories = (await get(`/reports/products?${RANGE}&groupBy=category`)).data.rows;
    expect(
      categories.map((r: { category: { code: string }; netSalesVnd: number }) => [
        r.category.code,
        r.netSalesVnd,
      ]),
    ).toEqual([
      ["milk-tea", 175500],
      ["fruit-tea", 65000],
    ]);
  });

  it("AT-RP-11 reports the promotion campaign", async () => {
    const row = (await get(`/reports/promotions?${RANGE}`)).data.rows.find(
      (r: { promotion: { code: string } }) => r.promotion.code === "T-RP20",
    );
    expect(row).toMatchObject({
      uses: 1,
      ordersGrossSalesVnd: 113000,
      discountVnd: 15600,
      estimatedCogsVnd: 45200,
      estimatedTaxVnd: 10440,
      afterTaxProfitVnd: 41760,
      returnOnDiscountPercent: 267.7,
      pendingUses: 0,
    });
    expect(row.promotion.scopeLabel).toMatch(/^Toàn chuỗi/);
  });

  it("AT-RP-12 reports members, returning orders and weekly retention", async () => {
    const { data } = await get(`/reports/customers?${RANGE}`);
    expect(data.summary).toMatchObject({
      activeMembers: 2,
      memberOrders: 2,
      memberNetSalesVnd: 65100,
      guestOrders: 2,
      guestNetSalesVnd: 175400,
      returningMemberOrders: 1,
      newOrGuestOrders: 3,
    });
    expect(data.byTier.find((t: { tier: string }) => t.tier === "VIP")).toMatchObject({
      orderCount: 1,
      netSalesVnd: 35100,
    });
    expect(data.byTier.find((t: { tier: string }) => t.tier === "SILVER")).toMatchObject({
      orderCount: 1,
      netSalesVnd: 30000,
    });
    expect(data.retentionByWeek).toEqual([
      {
        week: "2026-W51",
        label: "Tuần 51",
        activeMembers: 2,
        returningMembers: 1,
        ratePercent: 50,
      },
    ]);
    expect(data.topCustomers[0]).toMatchObject({
      customerId: member.M2,
      netSalesVnd: 35100,
      tier: "VIP",
      favoriteBranch: { id: branch.B },
    });
  });

  it("AT-RP-13/14 builds the dashboard", async () => {
    const { data } = await get(`/reports/dashboard?${RANGE}`);
    expect(data.current).toMatchObject({ orderCount: 4, netSalesVnd: 240500 });
    expect(data.customers).toEqual({
      orderCount: 4,
      returningMemberOrders: 1,
      newOrGuestOrders: 3,
    });
    expect(data.openCount).toBe(1);
    expect(
      data.byChannel.map((c: { channel: string; sharePercent: number }) => c.sharePercent),
    ).toEqual([72.9, 12.5, 14.6]);
    const todayView = (await get("/reports/dashboard?range=today")).data;
    expect(todayView).toMatchObject({ from: today(), to: today() });
  });
});

// ---------------------------------------------------------------------------
// 2.2 Expenses and profit/loss
// ---------------------------------------------------------------------------

describe("RP expenses and profit/loss", () => {
  const body = (extra: Record<string, unknown> = {}) => ({
    branchId: branch.C,
    category: "UTILITIES",
    amountVnd: 250000,
    expenseDate: today(),
    description: "Tiền điện tháng này",
    attachmentName: "EVN.pdf",
    ...extra,
  });

  it("AT-RP-15..20 runs the voucher workflow", async () => {
    const created = (
      await request(app).post(api("/expenses")).set(as.mgrC).send(body()).expect(201)
    ).body.data;
    expect(created).toMatchObject({
      code: "PC-RPC-0001",
      status: "PENDING",
      createdBy: { id: user.mgrC },
    });

    const approved = await request(app)
      .post(api(`/expenses/${created.id as string}/approve`))
      .set(as.admin)
      .send({ lockVersion: 0 })
      .expect(200);
    expect(approved.body.data).toMatchObject({
      status: "APPROVED",
      reviewedBy: { name: expect.any(String) },
    });
    const again = await request(app)
      .post(api(`/expenses/${created.id as string}/approve`))
      .set(as.admin)
      .send({ lockVersion: 1 })
      .expect(409);
    expect(again.body.error.code).toBe("RP_INVALID_STATE");

    const byAdmin = (
      await request(app).post(api("/expenses")).set(as.admin).send(body()).expect(201)
    ).body.data;
    expect(byAdmin).toMatchObject({ code: "PC-RPC-0002", status: "APPROVED" });
    expect(byAdmin.reviewedBy.id).toBe(byAdmin.createdBy.id);

    await request(app)
      .post(api("/expenses"))
      .set(as.mgrC)
      .send(body({ branchId: branch.B }))
      .expect(403);
    const future = await request(app)
      .post(api("/expenses"))
      .set(as.mgrC)
      .send(body({ expenseDate: "2099-01-01" }))
      .expect(422);
    expect(future.body.error.code).toBe("RP_EXPENSE_DATE_INVALID");
    await request(app)
      .post(api("/expenses"))
      .set(as.mgrC)
      .send(body({ amountVnd: 500 }))
      .expect(422);

    const pending = (
      await request(app).post(api("/expenses")).set(as.mgrC).send(body()).expect(201)
    ).body.data;
    await request(app)
      .post(api(`/expenses/${pending.id as string}/reject`))
      .set(as.admin)
      .send({ lockVersion: 0 })
      .expect(422);
    const rejected = await request(app)
      .post(api(`/expenses/${pending.id as string}/reject`))
      .set(as.admin)
      .send({ lockVersion: 0, note: "Thiếu hóa đơn" })
      .expect(200);
    expect(rejected.body.data.status).toBe("REJECTED");

    const other = (await request(app).post(api("/expenses")).set(as.mgrC).send(body()).expect(201))
      .body.data;
    await request(app)
      .patch(api(`/expenses/${other.id as string}`))
      .set(as.mgrA)
      .send({ lockVersion: 0, amountVnd: 1000 })
      .expect(404);
    const locked = await request(app)
      .patch(api(`/expenses/${created.id as string}`))
      .set(as.mgrC)
      .send({ lockVersion: 1, amountVnd: 1000 })
      .expect(409);
    expect(locked.body.error.code).toBe("RP_INVALID_STATE");
    const edited = await request(app)
      .patch(api(`/expenses/${other.id as string}`))
      .set(as.mgrC)
      .send({ lockVersion: 0, amountVnd: 300000 })
      .expect(200);
    expect(edited.body.data).toMatchObject({ amountVnd: 300000, lockVersion: 1 });
    await request(app)
      .delete(api(`/expenses/${other.id as string}?lockVersion=1`))
      .set(as.mgrC)
      .expect(204);

    const audits = await db.auditLog.findMany({ where: { targetId: created.id } });
    expect(audits.map((a) => a.action).sort()).toEqual(["EXPENSE_APPROVED", "EXPENSE_CREATED"]);
  });

  it("M06 links, replaces and unlinks an EXPENSE file", async () => {
    const file = async (name: string, ownerId = user.mgrC, purpose = "EXPENSE") =>
      (
        await db.sharedFile.create({
          data: {
            ownerId,
            name,
            purpose,
            contentType: "application/pdf",
            sizeBytes: 1200,
            state: "READY",
          },
        })
      ).id;
    const first = await file("hoa-don-1.pdf");
    const second = await file("hoa-don-2.pdf");
    const receipt = await file("phieu-nhap.pdf", user.mgrC, "RECEIPT");
    const foreign = await file("cua-nguoi-khac.pdf", user.mgrA);
    const noName = { attachmentName: undefined };

    for (const attachmentFileId of [receipt, foreign, randomUUID()]) {
      const bad = await request(app)
        .post(api("/expenses"))
        .set(as.mgrC)
        .send(body({ ...noName, attachmentFileId }))
        .expect(422);
      expect(bad.body.error.code).toBe("FILE_ATTACHMENT_INVALID");
    }
    const created = (
      await request(app)
        .post(api("/expenses"))
        .set(as.mgrC)
        .send(body({ ...noName, attachmentFileId: first }))
        .expect(201)
    ).body.data;
    expect(created).toMatchObject({
      attachmentFileId: first,
      attachmentName: "hoa-don-1.pdf",
      attachment: { fileId: first, name: "hoa-don-1.pdf", contentType: "application/pdf" },
    });
    // One file backs one voucher.
    await request(app)
      .post(api("/expenses"))
      .set(as.mgrC)
      .send(body({ attachmentFileId: first }))
      .expect(422);

    const replaced = await request(app)
      .patch(api(`/expenses/${created.id as string}`))
      .set(as.mgrC)
      .send({ lockVersion: 0, attachmentFileId: second })
      .expect(200);
    expect(replaced.body.data).toMatchObject({
      attachmentFileId: second,
      attachmentName: "hoa-don-2.pdf",
    });
    expect(await db.expense.count({ where: { attachmentFileId: first } })).toBe(0);
    const kept = await request(app)
      .patch(api(`/expenses/${created.id as string}`))
      .set(as.mgrC)
      .send({ lockVersion: 1, attachmentFileId: second, attachmentName: "HD-VAT-01" })
      .expect(200);
    expect(kept.body.data).toMatchObject({ attachmentFileId: second, attachmentName: "HD-VAT-01" });
    const unlinked = await request(app)
      .patch(api(`/expenses/${created.id as string}`))
      .set(as.mgrC)
      .send({ lockVersion: 2, attachmentFileId: null })
      .expect(200);
    expect(unlinked.body.data).toMatchObject({
      attachmentFileId: null,
      attachmentName: null,
      attachment: null,
    });

    await request(app)
      .delete(api(`/expenses/${created.id as string}?lockVersion=3`))
      .set(as.mgrC)
      .expect(204);
    await db.sharedFile.deleteMany({ where: { id: { in: [first, second, receipt, foreign] } } });
  });

  it("AT-RP-21 summarises the filtered vouchers", async () => {
    const list = await get(`/expenses?branchId=${branch.A}&from=2026-12-01&to=2026-12-31`);
    expect(list.meta.summary).toMatchObject({
      count: 6,
      byStatus: { APPROVED: 3, PENDING: 1, REJECTED: 1, VOIDED: 1 },
      // Bug 12: money totals are APPROVED spending only, like the P&L.
      totalVnd: 1_500_000,
      pendingTotalVnd: 50_000,
      amountByStatus: { APPROVED: 1_500_000, PENDING: 50_000, REJECTED: 30_000, VOIDED: 20_000 },
      byCategory: {
        RENT: 1_000_000,
        PAYROLL: 400_000,
        UTILITIES: 100_000,
        SUPPLIES: 0,
        MAINTENANCE: 0,
        WASTE: 0,
      },
    });
    expect(list.data[0].branch.code).toBe("RPA");
  });

  it("AT-RP-22/23 computes profit and loss with tax per cell", async () => {
    const rpa = (
      await get(`/reports/profit-loss?fromMonth=2026-12&toMonth=2026-12&branchId=${branch.A}`)
    ).data;
    expect(rpa.rows[0]).toMatchObject({
      orderCount: 3,
      grossSalesVnd: 226000,
      estimatedCogsVnd: 90400,
      expenses: {
        rentVnd: 1_000_000,
        payrollVnd: 400_000,
        utilitiesVnd: 100_000,
        otherVnd: 0,
        totalVnd: 1_500_000,
      },
      promotionCostVnd: 20600,
      totalCostVnd: 1_611_000,
      preTaxProfitVnd: -1_385_000,
      estimatedTaxVnd: 0,
      afterTaxProfitVnd: -1_385_000,
      netMarginPercent: -612.8,
      breakEvenSalesVnd: 2_500_000,
      breakEvenPercent: 9,
    });
    expect(rpa.rows[0].flags).toContain("LOSS");
    expect(rpa.estimates).toEqual({
      cogsSource: "ACTUAL_OR_ESTIMATED",
      cogsPercent: 40,
      taxPercent: 20,
    });
    const rpb = (
      await get(`/reports/profit-loss?fromMonth=2026-12&toMonth=2026-12&branchId=${branch.B}`)
    ).data;
    expect(rpb.rows[0]).toMatchObject({
      orderCount: 2,
      grossSalesVnd: 74000,
      estimatedCogsVnd: 29600,
      promotionCostVnd: 7400,
      preTaxProfitVnd: 37000,
      estimatedTaxVnd: 7400,
      afterTaxProfitVnd: 29600,
      netMarginPercent: 40,
      breakEvenSalesVnd: null,
    });
    expect(rpb.rows[0].flags).toContain("NO_EXPENSES");
    const month = (
      await get(
        `/reports/profit-loss?fromMonth=2026-12&toMonth=2026-12&branchId=${branch.B}&groupBy=month`,
      )
    ).data;
    expect(month.rows).toEqual([
      expect.objectContaining({
        month: "2026-12",
        estimatedTaxVnd: 7400,
        afterTaxProfitVnd: 29600,
      }),
    ]);
  });

  it("AT-RP-29 subtracts refunds on completed orders from net sales and profit", async () => {
    // October is outside every other fixture range, so this order affects only this test.
    const orderId = await order({
      key: "O90",
      branchId: branch.A,
      date: "2026-10-20",
      time: "10:00",
      channel: "ONLINE",
      status: "COMPLETED",
      lines: [{ sku: "TS01-M", quantity: 2, discount: 0 }],
    });
    const total = 2 * (variants["TS01-M"]?.price ?? 0);
    const payment = await db.payment.create({
      data: { orderId, method: "COD", status: "SUCCEEDED", amountVnd: total },
    });
    await db.refund.create({
      data: {
        paymentId: payment.id,
        amountVnd: 10_000,
        reason: "Khách trả một ly",
        approvedById: user.mgrA,
        idempotencyKey: `rp-refund-${randomUUID()}`,
      },
    });
    const range = `from=2026-10-20&to=2026-10-20&branchId=${branch.A}`;
    const sales = (await get(`/reports/sales?${range}`)).data;
    expect(sales.totals).toMatchObject({
      orderCount: 1,
      grossSalesVnd: total,
      refundedVnd: 10_000,
      netSalesVnd: total - 10_000,
    });
    const byChannel = (await get(`/reports/sales?${range}&groupBy=channel`)).data.rows;
    expect(rowOf(byChannel, "ONLINE")).toMatchObject({ refundedVnd: 10_000 });
    const pl = (
      await get(`/reports/profit-loss?fromMonth=2026-10&toMonth=2026-10&branchId=${branch.A}`)
    ).data;
    expect(pl.rows[0]).toMatchObject({
      grossSalesVnd: total,
      refundedVnd: 10_000,
      preTaxProfitVnd: total - Math.round((total * 40) / 100) - 10_000,
    });
    // Bug 13: the best-seller report takes the refund off the product's net sales too.
    const products = (await get(`/reports/products?${range}&groupBy=variant`)).data;
    expect(products.rows).toEqual([
      expect.objectContaining({
        sku: "TS01-M",
        grossSalesVnd: total,
        refundedVnd: 10_000,
        netSalesVnd: total - 10_000,
      }),
    ]);
    expect(products.totals.netSalesVnd).toBe(total - 10_000);
  });

  it("splits a refund over the lines and deducts it from the campaign (bug 13)", async () => {
    // November holds only this order, so the figures are exact.
    const ts = variants["TS01-M"]?.price ?? 0;
    const tt = variants["TT01-M"]?.price ?? 0;
    const orderId = await order({
      key: "O91",
      branchId: branch.A,
      date: "2026-11-05",
      time: "10:00",
      channel: "ONLINE",
      status: "COMPLETED",
      lines: [
        { sku: "TS01-M", quantity: 1, discount: 5_000 },
        { sku: "TT01-M", quantity: 1, discount: 0 },
      ],
      promotionDiscount: 5_000,
    });
    const promotion = await db.promotion.findFirstOrThrow({ where: { code: "T-RP20" } });
    await db.orderPromotion.create({
      data: {
        orderId,
        promotionId: promotion.id,
        branchId: branch.A,
        businessDate: new Date("2026-11-05T00:00:00.000Z"),
        code: "T-RP20",
        name: promotion.name,
        discountType: "PERCENT",
        promotionVersion: 0,
        discountVnd: 5_000,
        eligibleSubtotalVnd: ts,
      },
    });
    const paid = ts + tt - 5_000;
    const payment = await db.payment.create({
      data: { orderId, method: "COD", status: "SUCCEEDED", amountVnd: paid },
    });
    // A refund larger than the items (a shipping fee, say) is capped at the item value.
    await db.refund.create({
      data: {
        paymentId: payment.id,
        amountVnd: paid + 5_000,
        reason: "Hoàn toàn bộ",
        approvedById: user.mgrA,
        idempotencyKey: `rp-refund-${randomUUID()}`,
      },
    });
    const range = `from=2026-11-05&to=2026-11-05&branchId=${branch.A}`;
    const rows = (await get(`/reports/products?${range}&groupBy=variant`)).data.rows;
    const bySku = (sku: string) => rows.find((r: { sku: string }) => r.sku === sku);
    expect(bySku("TS01-M")).toMatchObject({ refundedVnd: ts - 5_000, netSalesVnd: 0 });
    expect(bySku("TT01-M")).toMatchObject({ refundedVnd: tt, netSalesVnd: 0 });
    const campaigns = (await get(`/reports/promotions?${range}`)).data;
    expect(
      campaigns.rows.find((r: { promotion: { code: string } }) => r.promotion.code === "T-RP20"),
    ).toMatchObject({ uses: 1, refundedVnd: paid + 5_000, estimatedTaxVnd: 0 });
    expect(campaigns.totals.refundedVnd).toBe(paid + 5_000);
  });

  it("AT-RP-24 drops a voided voucher from profit and loss", async () => {
    const voided = await request(app)
      .post(api(`/expenses/${expenseIds.rent}/void`))
      .set(as.admin)
      .send({ lockVersion: 0, reason: "Nhập nhầm số tiền" })
      .expect(200);
    expect(voided.body.data).toMatchObject({ status: "VOIDED", voidReason: "Nhập nhầm số tiền" });
    const rpa = (
      await get(`/reports/profit-loss?fromMonth=2026-12&toMonth=2026-12&branchId=${branch.A}`)
    ).data;
    expect(rpa.rows[0].expenses.totalVnd).toBe(500_000);
  });
});

// ---------------------------------------------------------------------------
// 2.3 Access and exports
// ---------------------------------------------------------------------------

describe("RP access and exports", () => {
  it("AT-RP-25 scopes branch managers and refuses POS staff", async () => {
    const own = (await get(`/reports/sales?${RANGE}`, as.mgrA)).data;
    expect(own.totals.orderCount).toBe(3);
    await get(`/reports/sales?${RANGE}&branchId=${branch.B}`, as.mgrA, 403);
    await get(`/reports/sales?${RANGE}`, as.posA, 403);
    await request(app)
      .post(api("/expenses"))
      .set(as.mgrA)
      .send({
        branchId: branch.B,
        category: "RENT",
        amountVnd: 1000,
        expenseDate: today(),
        description: "Sai chi nhánh",
      })
      .expect(403);
  });

  it("AT-RP-26 exports the order list as CSV and audits it", async () => {
    const response = await request(app)
      .get(api(`/reports/export?report=orders&${RANGE}`))
      .set(as.admin)
      .expect(200);
    expect(response.headers["content-type"]).toMatch(/text\/csv/);
    expect(response.headers["content-disposition"]).toMatch(
      /attachment; filename="orders_2026-12-14_2026-12-15_\d{12}\.csv"/,
    );
    expect(response.headers["x-report-generated-at"]).toBeTruthy();
    expect(response.text.startsWith("\uFEFFMã đơn,")).toBe(true);
    const lines = response.text.trim().split("\r\n");
    expect(lines).toHaveLength(7);
    expect(
      lines.some((line) => line.startsWith("RP-O3,15/12/2026,09:05,RPA,Tại quầy,Hoàn tất")),
    ).toBe(true);
    expect(lines.some((line) => line.includes("T-RP20"))).toBe(true);
    const audit = await db.auditLog.findFirst({
      where: { action: "REPORT_EXPORTED" },
      orderBy: { createdAt: "desc" },
    });
    expect(audit?.details).toMatchObject({ report: "orders", rows: 6 });
  });

  it("AT-RP-27 ends sales and profit/loss exports with a total row", async () => {
    const sales = (
      await request(app)
        .get(api(`/reports/export?report=sales&${RANGE}&groupBy=day`))
        .set(as.admin)
        .expect(200)
    ).text;
    const last = sales.trim().split("\r\n").at(-1) ?? "";
    expect(
      // … member, promotion, manual discounts, refunds, net …
      last.startsWith(
        "Tổng cộng,4,7,265000,8900,15600,0,0,240500,15000,255500,60125,106000,134500,1",
      ),
    ).toBe(true);
    const pl = (
      await request(app)
        .get(
          api(
            `/reports/export?report=profit-loss&fromMonth=2026-12&toMonth=2026-12&branchId=${branch.B}`,
          ),
        )
        .set(as.admin)
        .expect(200)
    ).text;
    expect(pl.trim().split("\r\n").at(-1)).toBe(
      "Tổng cộng,2,74000,29600,0,0,0,0,7400,37000,37000,7400,29600,40",
    );
    const expenses = (
      await request(app)
        .get(api(`/reports/export?report=expenses&branchId=${branch.A}`))
        .set(as.admin)
        .expect(200)
    ).text;
    expect(expenses).toContain("PC-RPA-9002");
  });
});

describe("RP demo seed", () => {
  it("seeds consistent demo orders, members and expenses once", async () => {
    const orders = await db.order.findMany({
      where: { idempotencyKey: { startsWith: "seed-report-" } },
      select: {
        branchId: true,
        businessDate: true,
        status: true,
        subtotalVnd: true,
        items: { select: { discountVnd: true } },
        memberDiscountVnd: true,
        promotionDiscountVnd: true,
      },
    });
    // 3 days × CN01–CN03, 15–35 orders a day each (test-integration seeds twice).
    expect(orders.length).toBeGreaterThanOrEqual(3 * 3 * 15);
    expect(new Set(orders.map((o) => o.branchId)).size).toBe(3);
    for (const order of orders)
      expect(order.items.reduce((sum, item) => sum + item.discountVnd, 0)).toBe(
        order.memberDiscountVnd + order.promotionDiscountVnd,
      );
    expect(await db.customer.count({ where: { phone: { startsWith: "091200000" } } })).toBe(9);
    const seeded = (status: "APPROVED" | "PENDING" | "REJECTED") =>
      db.expense.count({ where: { status, code: { startsWith: "PC-CN" } } });
    expect(await seeded("APPROVED")).toBeGreaterThan(0);
    expect(await seeded("PENDING")).toBe(3);
    expect(await seeded("REJECTED")).toBe(1);
  });
});
