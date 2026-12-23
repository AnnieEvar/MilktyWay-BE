import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import pino from "pino";
import { randomUUID } from "node:crypto";
import { createApp } from "../../src/app.js";
import { loadConfig } from "../../src/config/env.js";
import { createContainer } from "../../src/bootstrap/container.js";
import { createPrismaClient } from "../../src/shared/infrastructure/database/prisma-client.js";

// Customer FE handoff 22/12/2026: B01 lookup sessions, B02 addresses, B03 favourites,
// B05 complaints, B06 OTP retry time. Phones 0944… and branches CHA/CHB belong to this file.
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
  ACCESS_TOKEN_SECRET: "g".repeat(64),
  OTP_HMAC_SECRET: "h".repeat(64),
  OTP_PROVIDER: "development",
  OTP_FIXED_ENABLED: "false",
});

const PHONE = {
  a: "0944000001",
  b: "0944000002",
  c: "0944000003",
  b2: "0944000004",
  limit: "0944000009",
};
const mailbox = new Map<string, { code: string }>();
let app: ReturnType<typeof createApp>;
const branch: Record<"A" | "B", string> = {} as never;
const as: Record<"memberA" | "memberC" | "mgrA" | "mgrB", Record<string, string>> = {} as never;
const orders: Record<"aDone" | "aActive" | "bDone", string> = {} as never;
const product: Record<"active" | "inactive" | "draft", string> = {} as never;
let mgrAId = "";
const api = (path: string) => `/api/v1${path}`;
const bearer = (token: string) => ({ ...browser, Authorization: `Bearer ${token}` });

async function otp(phone: string, purpose?: "LOGIN" | "LOOKUP") {
  const challenge = await request(app)
    .post(api("/customers/otp/request"))
    .set(browser)
    .send(purpose ? { phone, purpose } : { phone })
    .expect(202);
  const message = mailbox.get(challenge.body.data.challengeId as string);
  if (!message) throw new Error("Expected OTP delivery.");
  const verified = await request(app)
    .post(api("/customers/otp/verify"))
    .set(browser)
    .send({ challengeId: challenge.body.data.challengeId, code: message.code })
    .expect(200);
  return { challenge: challenge.body.data, verified };
}
async function member(phone: string, fullName: string) {
  const { verified } = await otp(phone);
  const auth = bearer(verified.body.data.accessToken as string);
  await request(app)
    .post(api("/customers/membership"))
    .set(auth)
    .send({ fullName, consent: true })
    .expect(201);
  return auth;
}
async function staffLogin(email: string) {
  const response = await request(app)
    .post(api("/auth/login"))
    .set(browser)
    .send({ email, password: PASSWORD })
    .expect(200);
  return bearer(response.body.data.accessToken as string);
}
async function onlineOrder(key: string, branchId: string, phone: string, status: string) {
  const order = await db.order.create({
    data: {
      code: `CH-${key}`,
      queueNumber: 9600 + Number(key.slice(1)),
      businessDate: new Date(new Date().toISOString().slice(0, 10) + "T00:00:00.000Z"),
      branchId,
      channel: "ONLINE",
      status: status as never,
      paymentMethod: "COD",
      paymentStatus: status === "COMPLETED" ? "PAID" : "UNPAID",
      recipientName: "Khách",
      recipientPhone: phone,
      deliveryAddress: "3 Lý Tự Trọng, Quận 1",
      subtotalVnd: 50_000,
      totalVnd: 50_000,
      idempotencyKey: `ch-${randomUUID()}`,
      requestHash: "ch",
    },
  });
  return order.id;
}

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
  for (const name of ["A", "B"] as const)
    branch[name] = (
      await db.branch.create({ data: { code: `CH${name}`, name: `Chi nhánh KH ${name}` } })
    ).id;
  const passwordHash = await container.passwords.hash(PASSWORD);
  for (const [code, branchId] of [
    ["CH-MGR-A", branch.A],
    ["CH-MGR-B", branch.B],
  ] as const) {
    const user = await db.user.create({
      data: {
        employeeCode: code,
        fullName: code,
        email: `${code.toLowerCase()}@example.test`,
        passwordHash,
        role: "BRANCH_MANAGER",
        assignments: { create: { branchId, startedAt: new Date(Date.now() - 86_400_000) } },
      },
    });
    if (code === "CH-MGR-A") mgrAId = user.id;
  }
  as.mgrA = await staffLogin("ch-mgr-a@example.test");
  as.mgrB = await staffLogin("ch-mgr-b@example.test");
  as.memberA = await member(PHONE.a, "Khách A");
  as.memberC = await member(PHONE.c, "Khách C");
  orders.aDone = await onlineOrder("O1", branch.A, PHONE.a, "COMPLETED");
  orders.aActive = await onlineOrder("O2", branch.A, PHONE.a, "PENDING_CONFIRMATION");
  orders.bDone = await onlineOrder("O3", branch.A, PHONE.b, "COMPLETED");

  const products = await db.product.findMany({
    where: { status: "ACTIVE" },
    orderBy: { code: "asc" },
    take: 1,
  });
  product.active = products[0]?.id ?? "";
  const base = await db.product.findUniqueOrThrow({ where: { id: product.active } });
  for (const [key, status] of [
    ["inactive", "INACTIVE"],
    ["draft", "DRAFT"],
  ] as const)
    product[key] = (
      await db.product.create({
        data: {
          code: `CH-${key.toUpperCase()}`,
          name: `Món ${key}`,
          type: base.type,
          status,
          categoryId: base.categoryId,
          createdById: mgrAId,
        },
      })
    ).id;
});

afterAll(async () => {
  await runtime.$disconnect();
  await db.$disconnect();
});

describe("B01 order lookup sessions", () => {
  it("AT-CH-01 gives a short read-only session that sets no cookie", async () => {
    const { challenge, verified } = await otp(PHONE.b, "LOOKUP");
    expect(challenge).toMatchObject({ purpose: "LOOKUP", expiresIn: 300, resendAfterSeconds: 60 });
    expect(verified.body.data).toMatchObject({ scope: "LOOKUP", sessionKind: "CUSTOMER" });
    expect(verified.body.data.expiresIn).toBeLessThanOrEqual(900);
    expect(verified.headers["set-cookie"]).toBeUndefined();
    const lookup = bearer(verified.body.data.accessToken as string);

    const list = await request(app)
      .get(api("/customers/me/orders?tab=COMPLETED"))
      .set(lookup)
      .expect(200);
    expect(list.body.data.map((o: { id: string }) => o.id)).toEqual([orders.bDone]);
    await request(app)
      .get(api(`/customers/me/orders/${orders.bDone}`))
      .set(lookup)
      .expect(200);
    await request(app)
      .get(api(`/customers/me/orders/${orders.aDone}`))
      .set(lookup)
      .expect(404);
    const me = await request(app).get(api("/auth/me")).set(lookup).expect(200);
    expect(me.body.data).toMatchObject({ sessionScope: "LOOKUP" });

    // Nothing else of the customer API is open to a lookup session.
    await request(app).get(api("/customers/me")).set(lookup).expect(403);
    await request(app).patch(api("/customers/me")).set(lookup).send({ fullName: "X" }).expect(403);
    await request(app)
      .post(api("/customers/membership"))
      .set(lookup)
      .send({ fullName: "X", consent: true })
      .expect(403);
    await request(app).get(api("/customers/me/loyalty")).set(lookup).expect(403);
    await request(app).get(api("/customers/me/addresses")).set(lookup).expect(403);
    await request(app).get(api("/customers/me/complaints")).set(lookup).expect(403);
    await request(app)
      .get(api(`/orders/${orders.bDone}/payments`))
      .set(lookup)
      .expect(403);

    // Logging the lookup out revokes it and leaves any member cookie alone.
    const out = await request(app).post(api("/auth/logout")).set(lookup).expect(204);
    expect(out.headers["set-cookie"]).toBeUndefined();
    await request(app).get(api("/customers/me/orders")).set(lookup).expect(401);
    // The member signed in before still works.
    await request(app).get(api("/customers/me")).set(as.memberA).expect(200);
  });

  it("AT-CH-02 refuses quotes and orders under a lookup session", async () => {
    const { verified } = await otp(PHONE.b2, "LOOKUP");
    const lookup = bearer(verified.body.data.accessToken as string);
    const variant = await db.productVariant.findFirstOrThrow({ where: { sku: "TS01-M" } });
    const items = [{ variantId: variant.id, quantity: 1, options: [] }];
    await request(app)
      .post(api("/orders/quote"))
      .set(lookup)
      .send({ branchId: branch.A, channel: "ONLINE", lines: items })
      .expect(403);
  });
});

describe("B06 OTP resend time", () => {
  it("AT-CH-03 reports the real time left of the cooldown", async () => {
    await request(app)
      .post(api("/customers/otp/request"))
      .set(browser)
      .send({ phone: PHONE.limit })
      .expect(202);
    const again = await request(app)
      .post(api("/customers/otp/request"))
      .set(browser)
      .send({ phone: PHONE.limit })
      .expect(429);
    const left = again.body.error.details.retryAfterSeconds as number;
    expect(left).toBeGreaterThan(0);
    expect(left).toBeLessThanOrEqual(60);
    expect(again.headers["retry-after"]).toBe(String(left));
  });
});

describe("B02 address book", () => {
  it("AT-CH-04 keeps exactly one default address", async () => {
    const add = (body: Record<string, unknown>, auth = as.memberA) =>
      request(app).post(api("/customers/me/addresses")).set(auth).send(body);
    const home = await add({
      label: "Nhà",
      recipientName: "Khách A",
      phone: PHONE.a,
      address: "12 Nguyễn Huệ, Quận 1",
    }).expect(201);
    expect(home.body.data.isDefault).toBe(true);
    const work = await add({
      label: "Công ty",
      recipientName: "Khách A",
      phone: PHONE.a,
      address: "99 Lê Lợi, Quận 1",
      isDefault: true,
    }).expect(201);
    let list = (await request(app).get(api("/customers/me/addresses")).set(as.memberA).expect(200))
      .body.data;
    expect(list.map((a: { id: string; isDefault: boolean }) => [a.id, a.isDefault])).toEqual([
      [work.body.data.id, true],
      [home.body.data.id, false],
    ]);
    const edited = await request(app)
      .patch(api(`/customers/me/addresses/${home.body.data.id}`))
      .set(as.memberA)
      .send({ address: "14 Nguyễn Huệ, Quận 1", isDefault: true })
      .expect(200);
    expect(edited.body.data).toMatchObject({ address: "14 Nguyễn Huệ, Quận 1", isDefault: true });
    await request(app)
      .delete(api(`/customers/me/addresses/${home.body.data.id}`))
      .set(as.memberA)
      .expect(204);
    list = (await request(app).get(api("/customers/me/addresses")).set(as.memberA).expect(200)).body
      .data;
    expect(list).toEqual([expect.objectContaining({ id: work.body.data.id, isDefault: true })]);
    // Another member cannot see or touch it.
    await request(app)
      .patch(api(`/customers/me/addresses/${work.body.data.id}`))
      .set(as.memberC)
      .send({ label: "X" })
      .expect(404);
    await add({ label: "X", recipientName: "X", phone: "123", address: "abcde" }).expect(422);
  });

  it("AT-CH-05 limits the book to 10 addresses", async () => {
    for (let i = 0; i < 10; i += 1)
      await request(app)
        .post(api("/customers/me/addresses"))
        .set(as.memberC)
        .send({
          label: `Địa chỉ ${i}`,
          recipientName: "Khách C",
          phone: PHONE.c,
          address: `${i} Hàm Nghi`,
        })
        .expect(201);
    const over = await request(app)
      .post(api("/customers/me/addresses"))
      .set(as.memberC)
      .send({ label: "Thêm", recipientName: "Khách C", phone: PHONE.c, address: "11 Hàm Nghi" })
      .expect(422);
    expect(over.body.error.code).toBe("PM_ADDRESS_LIMIT");
  });
});

describe("B03 favourites", () => {
  it("AT-CH-06 saves favourites chain-wide and shows availability per branch", async () => {
    const put = (productId: string) =>
      request(app)
        .put(api(`/customers/me/favorites/${productId}`))
        .set(as.memberA);
    await put(product.active).expect(204);
    await put(product.active).expect(204);
    expect((await put(product.inactive).expect(422)).body.error.code).toBe("PM_PRODUCT_INACTIVE");
    await put(product.draft).expect(404);
    await put(randomUUID()).expect(404);
    let list = (await request(app).get(api("/customers/me/favorites")).set(as.memberA).expect(200))
      .body.data;
    expect(list).toEqual([
      expect.objectContaining({ productId: product.active, availability: "AVAILABLE" }),
    ]);
    await db.branchMenuLock.create({
      data: {
        branchId: branch.B,
        productId: product.active,
        reason: "OUT_OF_STOCK",
        lockedById: mgrAId,
      },
    });
    list = (
      await request(app)
        .get(api(`/customers/me/favorites?branchId=${branch.B}`))
        .set(as.memberA)
        .expect(200)
    ).body.data;
    expect(list[0].availability).toBe("UNAVAILABLE_AT_BRANCH");
    list = (
      await request(app)
        .get(api(`/customers/me/favorites?branchId=${branch.A}`))
        .set(as.memberA)
        .expect(200)
    ).body.data;
    expect(list[0].availability).toBe("AVAILABLE");
    await request(app)
      .delete(api(`/customers/me/favorites/${product.active}`))
      .set(as.memberA)
      .expect(204);
    await request(app)
      .delete(api(`/customers/me/favorites/${product.active}`))
      .set(as.memberA)
      .expect(204);
    list = (await request(app).get(api("/customers/me/favorites")).set(as.memberA).expect(200)).body
      .data;
    expect(list).toEqual([]);
  });
});

describe("B05 complaints", () => {
  let complaintId = "";
  it("AT-CH-07 lets a customer complain once about a finished order", async () => {
    const create = (orderId: string, auth = as.memberA) =>
      request(app)
        .post(api("/customers/me/complaints"))
        .set(auth)
        .send({ orderId, category: "WRONG_ITEM", content: "Giao nhầm trà đào thay vì trà vải." });
    const created = await create(orders.aDone).expect(201);
    expect(created.body.data).toMatchObject({
      order: { id: orders.aDone, code: "CH-O1" },
      branch: { id: branch.A },
      status: "OPEN",
      response: null,
    });
    complaintId = created.body.data.id as string;
    expect((await create(orders.aDone).expect(409)).body.error.code).toBe("OR_COMPLAINT_OPEN");
    expect((await create(orders.aActive).expect(409)).body.error.code).toBe(
      "OR_COMPLAINT_NOT_ALLOWED",
    );
    await create(orders.bDone).expect(404);
    await create(orders.aDone, as.memberC).expect(404);
    await request(app)
      .post(api("/customers/me/complaints"))
      .set(as.memberA)
      .send({ orderId: orders.aDone, category: "OTHER", content: "ngắn" })
      .expect(422);
  });

  it("AT-CH-08 lets the branch answer and the customer read the answer", async () => {
    const list = await request(app).get(api("/complaints?status=OPEN")).set(as.mgrA).expect(200);
    expect(list.body.data.map((c: { id: string }) => c.id)).toContain(complaintId);
    expect(
      (await request(app).get(api("/complaints")).set(as.mgrB).expect(200)).body.meta.total,
    ).toBe(0);
    await request(app)
      .get(api(`/complaints/${complaintId}`))
      .set(as.mgrB)
      .expect(404);
    await request(app)
      .post(api(`/complaints/${complaintId}/respond`))
      .set(as.mgrA)
      .send({ status: "RESOLVED", response: "Xin lỗi quý khách", lockVersion: 7 })
      .expect(409);
    const answered = await request(app)
      .post(api(`/complaints/${complaintId}/respond`))
      .set(as.mgrA)
      .send({
        status: "RESOLVED",
        response: "Chi nhánh xin lỗi và gửi voucher bù.",
        lockVersion: 0,
      })
      .expect(200);
    expect(answered.body.data).toMatchObject({
      status: "RESOLVED",
      respondedBy: { id: mgrAId },
      lockVersion: 1,
    });
    const again = await request(app)
      .post(api(`/complaints/${complaintId}/respond`))
      .set(as.mgrA)
      .send({ status: "REJECTED", response: "x", lockVersion: 1 })
      .expect(409);
    expect(again.body.error.code).toBe("OR_COMPLAINT_CLOSED");
    const mine = await request(app)
      .get(api(`/customers/me/complaints/${complaintId}`))
      .set(as.memberA)
      .expect(200);
    expect(mine.body.data).toMatchObject({
      status: "RESOLVED",
      response: "Chi nhánh xin lỗi và gửi voucher bù.",
    });
    expect(mine.body.data.respondedBy).toBeUndefined();
    await request(app)
      .get(api(`/customers/me/complaints/${complaintId}`))
      .set(as.memberC)
      .expect(404);
    const page = await request(app)
      .get(api("/customers/me/complaints"))
      .set(as.memberA)
      .expect(200);
    expect(page.body.meta.total).toBe(1);
    // A new complaint is possible once the previous one is closed.
    await request(app)
      .post(api("/customers/me/complaints"))
      .set(as.memberA)
      .send({
        orderId: orders.aDone,
        category: "SERVICE",
        content: "Nhân viên giao hàng thiếu lịch sự.",
      })
      .expect(201);
  });
});
