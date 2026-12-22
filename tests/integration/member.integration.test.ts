import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import pino from "pino";
import { randomUUID } from "node:crypto";
import { createApp } from "../../src/app.js";
import { loadConfig } from "../../src/config/env.js";
import { createContainer } from "../../src/bootstrap/container.js";
import { createPrismaClient } from "../../src/shared/infrastructure/database/prisma-client.js";

// PM-2 members and loyalty points (doc/modules/promotion/07-members.md §5). Phones 0977… and
// branch MBA belong to this file only.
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
  ACCESS_TOKEN_SECRET: "m".repeat(64),
  OTP_HMAC_SECRET: "n".repeat(64),
  OTP_PROVIDER: "development",
  OTP_FIXED_ENABLED: "false",
});

const PHONE = { counter: "0977000001", online: "0977000002", stranger: "0977000099" };
const mailbox = new Map<string, { code: string }>();
let app: ReturnType<typeof createApp>;
let branchId = "";
const as: Record<"admin" | "mgr" | "pos" | "online", Record<string, string>> = {} as never;
const ids: Record<"counter" | "online", string> = {} as never;
const api = (path: string) => `/api/v1${path}`;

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
const enroll = (body: Record<string, unknown>, auth = as.pos) =>
  request(app).post(api("/customers")).set(auth).send(body);

beforeAll(async () => {
  const container = await createContainer(config, runtime, {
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
  branchId = (await db.branch.create({ data: { code: "MBA", name: "Chi nhánh hội viên" } })).id;
  const passwordHash = await container.passwords.hash(PASSWORD);
  const since = new Date(Date.now() - 86_400_000);
  for (const [code, role] of [
    ["MB-POS", "POS_STAFF"],
    ["MB-MGR", "BRANCH_MANAGER"],
  ] as const)
    await db.user.create({
      data: {
        employeeCode: code,
        fullName: code,
        email: `${code.toLowerCase()}@example.test`,
        passwordHash,
        role,
        assignments: { create: { branchId, startedAt: since } },
      },
    });
  as.admin = await staffLogin("admin@example.test");
  as.pos = await staffLogin("mb-pos@example.test");
  as.mgr = await staffLogin("mb-mgr@example.test");
});

afterAll(async () => {
  await runtime.$disconnect();
  await db.$disconnect();
});

describe("PM-2 enrolment", () => {
  it("AT-MB-01 enrols a new customer at the counter once", async () => {
    const created = await enroll({
      phone: PHONE.counter,
      fullName: "Khách Tại Quầy",
      email: "tai.quay@example.test",
      consent: true,
    }).expect(201);
    expect(created.body.data).toMatchObject({
      phone: PHONE.counter,
      fullName: "Khách Tại Quầy",
      isMember: true,
      tier: "BRONZE",
      points: 0,
      completedOrders: 0,
      spending12MonthsVnd: 0,
    });
    ids.counter = created.body.data.id as string;
    const again = await enroll({ phone: PHONE.counter, fullName: "X", consent: true }).expect(409);
    expect(again.body.error.code).toBe("PM_ALREADY_MEMBER");
    const audit = await db.auditLog.findFirst({
      where: { targetId: ids.counter, action: "MEMBER_ENROLLED_BY_STAFF" },
    });
    expect(audit).not.toBeNull();
  });

  it("AT-MB-02 requires consent, a valid phone and the browser boundary", async () => {
    await enroll({ phone: "0977000010", fullName: "A", consent: false }).expect(422);
    await enroll({ phone: "977", fullName: "A", consent: true }).expect(422);
    await request(app)
      .post(api("/customers"))
      .set({ Authorization: as.pos.Authorization as string })
      .send({ phone: "0977000011", fullName: "A", consent: true })
      .expect(403);
  });

  it("AT-MB-03 enrols an online guest who already verified the phone", async () => {
    as.online = await customerLogin(PHONE.online);
    const before = await request(app).get(api("/customers/me/loyalty")).set(as.online).expect(403);
    expect(before.body.error.code).toBe("PM_NOT_MEMBER");
    const enrolled = await enroll(
      { phone: PHONE.online, fullName: "Khách Online", consent: true },
      as.mgr,
    ).expect(200);
    expect(enrolled.body.data).toMatchObject({ isMember: true, fullName: "Khách Online" });
    ids.online = enrolled.body.data.id as string;
    const after = await request(app).get(api("/customers/me/loyalty")).set(as.online).expect(200);
    expect(after.body.data).toMatchObject({ points: 0, tier: "BRONZE" });
  });
});

describe("PM-2 points and tiers", () => {
  beforeAll(async () => {
    const at = (minutesAgo: number) => new Date(Date.now() - minutesAgo * 60_000);
    // 250 earned, 100 earned but expired, 30 revoked: balance 220 (SILVER).
    await db.loyaltyTransaction.createMany({
      data: [
        { customerId: ids.online, type: "EARN", points: 100, createdAt: at(30), expiresAt: at(5) },
        { customerId: ids.online, type: "EARN", points: 250, createdAt: at(20) },
        { customerId: ids.online, type: "REVOKE", points: -30, createdAt: at(10), note: "Hoàn" },
      ],
    });
    const today = new Date(new Date().toISOString().slice(0, 10) + "T00:00:00.000Z");
    await db.order.create({
      data: {
        code: "MB-O1",
        queueNumber: 9901,
        businessDate: today,
        branchId,
        channel: "ONLINE",
        status: "COMPLETED",
        paymentMethod: "COD",
        paymentStatus: "PAID",
        customerId: ids.online,
        recipientName: "Khách Online",
        recipientPhone: PHONE.online,
        deliveryAddress: "1 Lê Lợi, Quận 1",
        subtotalVnd: 80_000,
        memberDiscountVnd: 0,
        promotionDiscountVnd: 0,
        shippingFeeVnd: 15_000,
        totalVnd: 95_000,
        idempotencyKey: `mb-${randomUUID()}`,
        requestHash: "mb",
      },
    });
  });

  it("AT-MB-04 gives the member's balance, tier and progress", async () => {
    const mine = (await request(app).get(api("/customers/me/loyalty")).set(as.online).expect(200))
      .body.data;
    expect(mine).toMatchObject({
      points: 220,
      tier: "SILVER",
      nextTier: { tier: "GOLD", minPoints: 500, pointsNeeded: 280 },
      progressPercent: 6,
      benefit: { flatDiscountVnd: 5000, discountPercent: 0 },
    });
    expect(mine.tiers.map((t: { tier: string }) => t.tier)).toEqual([
      "BRONZE",
      "SILVER",
      "GOLD",
      "VIP",
    ]);
    expect(mine.tiers[0]).toMatchObject({ minPoints: 0, maxPoints: 199 });
    expect(mine.tiers[3]).toMatchObject({ minPoints: 1000, maxPoints: null });
  });

  it("AT-MB-05 lists the points history newest first with a running balance", async () => {
    const mine = await request(app)
      .get(api("/customers/me/loyalty/transactions?pageSize=2"))
      .set(as.online)
      .expect(200);
    expect(mine.body.meta).toMatchObject({ page: 1, pageSize: 2, total: 3 });
    expect(
      mine.body.data.map((t: { type: string; points: number; balanceAfter: number }) => [
        t.type,
        t.points,
        t.balanceAfter,
      ]),
    ).toEqual([
      ["REVOKE", -30, 320],
      ["EARN", 250, 350],
    ]);
    const staff = await request(app)
      .get(api(`/customers/${ids.online}/loyalty-transactions?page=2&pageSize=2`))
      .set(as.admin)
      .expect(200);
    expect(staff.body.data).toHaveLength(1);
    expect(staff.body.data[0]).toMatchObject({ type: "EARN", points: 100, balanceAfter: 100 });
    expect(staff.body.data[0].expiresAt).not.toBeNull();
  });

  it("AT-MB-06 lets the owner list, filter and open members", async () => {
    const list = await request(app)
      .get(api("/customers?q=0977&sort=-points"))
      .set(as.admin)
      .expect(200);
    expect(list.body.data.map((m: { id: string }) => m.id)).toEqual([ids.online, ids.counter]);
    const silver = await request(app)
      .get(api("/customers?q=0977&tier=SILVER"))
      .set(as.admin)
      .expect(200);
    expect(silver.body.meta.total).toBe(1);
    expect(silver.body.data[0]).toMatchObject({
      id: ids.online,
      tier: "SILVER",
      points: 220,
      completedOrders: 1,
      spending12MonthsVnd: 95_000,
    });
    expect(silver.body.data[0].lastOrderAt).not.toBeNull();
    const byName = await request(app)
      .get(api(`/customers?q=${encodeURIComponent("tại quầy")}`))
      .set(as.admin)
      .expect(200);
    expect(byName.body.data.map((m: { id: string }) => m.id)).toEqual([ids.counter]);
    const detail = await request(app)
      .get(api(`/customers/${ids.online}`))
      .set(as.admin)
      .expect(200);
    expect(detail.body.data.loyalty).toMatchObject({ tier: "SILVER", points: 220 });
    await request(app)
      .get(api(`/customers/${randomUUID()}`))
      .set(as.admin)
      .expect(404);
  });

  it("AT-MB-07 keeps the member list to the owner and lets stores look up by phone", async () => {
    await request(app).get(api("/customers")).set(as.pos).expect(403);
    await request(app).get(api("/customers")).set(as.mgr).expect(403);
    await request(app)
      .get(api(`/customers/${ids.online}`))
      .set(as.mgr)
      .expect(403);
    await request(app).get(api("/customers")).set(as.online).expect(403);
    const found = await request(app)
      .get(api(`/customers/lookup?phone=${PHONE.online}`))
      .set(as.pos)
      .expect(200);
    expect(found.body.data).toEqual({
      id: ids.online,
      phone: PHONE.online,
      fullName: "Khách Online",
      tier: "SILVER",
      points: 220,
      benefit: { flatDiscountVnd: 5000, discountPercent: 0 },
    });
    const missing = await request(app)
      .get(api(`/customers/lookup?phone=${PHONE.stranger}`))
      .set(as.pos)
      .expect(404);
    expect(missing.body.error.code).toBe("PM_MEMBER_NOT_FOUND");
    await request(app).get(api("/customers/lookup?phone=abc")).set(as.pos).expect(422);
  });
});
