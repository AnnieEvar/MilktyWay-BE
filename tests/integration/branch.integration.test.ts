import { randomUUID } from "node:crypto";
import { beforeAll, beforeEach, afterAll, describe, expect, it } from "vitest";
import request from "supertest";
import pino from "pino";
import { createApp } from "../../src/app.js";
import { loadConfig } from "../../src/config/env.js";
import { createContainer } from "../../src/bootstrap/container.js";
import { createPrismaClient } from "../../src/shared/infrastructure/database/prisma-client.js";

const runtimeUrl = process.env.TEST_DATABASE_URL;
const adminUrl = process.env.TEST_ADMIN_DATABASE_URL;
if (!runtimeUrl || !adminUrl)
  throw new Error("Run npm run test:integration to create an isolated PostgreSQL instance.");
const runtime = createPrismaClient(runtimeUrl, 10);
const admin = createPrismaClient(adminUrl);
const headers = { Origin: "http://localhost:1800", "X-Requested-With": "MilktyWay" };
const password = "Branch-test-password-2026!";
let app: ReturnType<typeof createApp>;
let branchId: string;
let otherBranchId: string;
let managerId: string;
let posId: string;
let terminalId: string;

async function login(role: "ADMIN" | "MANAGER" | "POS") {
  const response = await request(app)
    .post("/api/v1/auth/login")
    .set(headers)
    .send({ email: `br-${role.toLowerCase()}@example.test`, password })
    .expect(200);
  const token: unknown = response.body.data.accessToken;
  if (typeof token !== "string") throw new Error("Expected an access token.");
  return { ...headers, Authorization: `Bearer ${token}` };
}

beforeAll(async () => {
  const config = loadConfig({
    NODE_ENV: "test",
    DATABASE_URL: runtimeUrl,
    ACCESS_TOKEN_SECRET: "c".repeat(64),
    OTP_HMAC_SECRET: "d".repeat(64),
    OTP_PROVIDER: "development",
  });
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
  const passwordHash = await container.passwords.hash(password);
  branchId = (await admin.branch.create({ data: { code: "BR-TEST-A", name: "Branch test A" } })).id;
  otherBranchId = (
    await admin.branch.create({ data: { code: "BR-TEST-B", name: "Branch test B" } })
  ).id;
  for (const [name, role] of [
    ["ADMIN", "ADMIN"],
    ["MANAGER", "BRANCH_MANAGER"],
    ["POS", "POS_STAFF"],
  ] as const) {
    const user = await admin.user.create({
      data: {
        employeeCode: `BR-${name}`,
        fullName: name,
        email: `br-${name.toLowerCase()}@example.test`,
        passwordHash,
        role,
      },
    });
    if (name === "MANAGER") managerId = user.id;
    if (name === "POS") posId = user.id;
  }
});

beforeEach(async () => {
  await admin.rateLimitBucket.deleteMany();
  await admin.cashShift.deleteMany({
    where: { terminal: { branchId: { in: [branchId, otherBranchId] } } },
  });
  await admin.staffAssignment.deleteMany({ where: { userId: { in: [managerId, posId] } } });
  await admin.posTerminal.deleteMany({ where: { branchId: { in: [branchId, otherBranchId] } } });
  await admin.deliveryZone.deleteMany({ where: { branchId } });
  await admin.branch.updateMany({
    where: { id: { in: [branchId, otherBranchId] } },
    data: { isActive: true },
  });
  terminalId = (await admin.posTerminal.create({ data: { branchId, code: "POS-01" } })).id;
  await admin.staffAssignment.createMany({
    data: [
      { userId: managerId, branchId },
      { userId: posId, branchId, terminalId },
    ],
  });
});

afterAll(async () => {
  await runtime.$disconnect();
  await admin.$disconnect();
});

describe("branch operations through HTTP and PostgreSQL", () => {
  it("lists active branches publicly and reserves inactive branches and writes for ADMIN", async () => {
    await admin.branch.update({ where: { id: otherBranchId }, data: { isActive: false } });
    const publicList = await request(app).get("/api/v1/branches?includeInactive=false").expect(200);
    expect(publicList.body.data.map((item: { id: string }) => item.id)).toContain(branchId);
    expect(publicList.body.data.map((item: { id: string }) => item.id)).not.toContain(
      otherBranchId,
    );
    await request(app).get("/api/v1/branches?includeInactive=true").expect(403);
    await request(app)
      .get("/api/v1/branches?includeInactive=true")
      .set(await login("MANAGER"))
      .expect(403);
    const privateList = await request(app)
      .get("/api/v1/branches?includeInactive=true")
      .set(await login("ADMIN"))
      .expect(200);
    expect(privateList.body.data.map((item: { id: string }) => item.id)).toContain(otherBranchId);
    await request(app)
      .post("/api/v1/branches")
      .set(headers)
      .send({ code: "NO-AUTH", name: "Unauthorized" })
      .expect(401);
    await request(app)
      .post("/api/v1/branches")
      .set(await login("POS"))
      .send({ code: "NO-POS", name: "Unauthorized" })
      .expect(403);
  });

  it("creates and patches branches without resetting omitted fields and rejects duplicate codes", async () => {
    const auth = await login("ADMIN");
    const created = await request(app)
      .post("/api/v1/branches")
      .set(auth)
      .send({
        code: " br-created ",
        name: "New branch",
        address: "123 Demo Street",
        acceptsOnline: false,
      })
      .expect(201);
    expect(created.body.data.code).toBe("BR-CREATED");
    const updated = await request(app)
      .patch(`/api/v1/branches/${created.body.data.id}`)
      .set(auth)
      .send({ name: "Renamed" })
      .expect(200);
    expect(updated.body.data.address).toBe("123 Demo Street");
    expect(updated.body.data.acceptsOnline).toBe(false);
    await request(app)
      .post("/api/v1/branches")
      .set(auth)
      .send({ code: "BR-CREATED", name: "Duplicate" })
      .expect(409);
    await request(app).patch(`/api/v1/branches/${branchId}`).set(auth).send({}).expect(422);
    await request(app)
      .patch(`/api/v1/branches/${branchId}`)
      .set(auth)
      .send({ maxPendingOnline: -1 })
      .expect(422);
  });

  it("replaces delivery zones, rejects duplicate areas, and hides disabled areas from public lists", async () => {
    const auth = await login("ADMIN");
    const url = `/api/v1/branches/${branchId}/delivery-zones`;
    await request(app)
      .put(url)
      .set(auth)
      .send({
        zones: [
          { areaCode: "WARD-1", name: "Ward 1", feeVnd: 15000 },
          { areaCode: "WARD-2", name: "Ward 2", isActive: false },
        ],
      })
      .expect(200);
    const list = await request(app).get("/api/v1/branches").expect(200);
    const branch = list.body.data.find((item: { id: string }) => item.id === branchId);
    expect(branch.deliveryZones).toHaveLength(1);
    await request(app)
      .put(url)
      .set(auth)
      .send({
        zones: [
          { areaCode: "DUP", name: "One" },
          { areaCode: "dup", name: "Two" },
        ],
      })
      .expect(422);
    expect(await admin.deliveryZone.count({ where: { branchId } })).toBe(2);
    await request(app).put(url).set(auth).send({ zones: [] }).expect(200);
    expect(await admin.deliveryZone.count({ where: { branchId } })).toBe(0);
  });

  it("allows only one terminal per assigned branch, including concurrent creates", async () => {
    const manager = await login("MANAGER");
    const duplicate = await request(app)
      .post("/api/v1/pos-terminals")
      .set(manager)
      .send({ branchId, code: "POS-03" })
      .expect(409);
    expect(duplicate.body.error.code).toBe("BR_TERMINAL_ALREADY_EXISTS");
    await request(app)
      .post("/api/v1/pos-terminals")
      .set(manager)
      .send({ branchId: otherBranchId, code: "POS-03" })
      .expect(403);
    await admin.staffAssignment.deleteMany({ where: { userId: managerId } });
    await admin.staffAssignment.create({ data: { userId: managerId, branchId: otherBranchId } });
    const create = (code: string) =>
      request(app)
        .post("/api/v1/pos-terminals")
        .set(manager)
        .send({ branchId: otherBranchId, code });
    const concurrent = await Promise.all([create("Q1"), create("Q2")]);
    expect(concurrent.map((result) => result.status).sort()).toEqual([201, 409]);
    expect(
      await admin.posTerminal.count({ where: { branchId: otherBranchId, archivedAt: null } }),
    ).toBe(1);
    const pos = await login("POS");
    const list = await request(app)
      .get(`/api/v1/pos-terminals?branchId=${branchId}`)
      .set(pos)
      .expect(200);
    expect(list.body.meta.total).toBe(1);
    expect(list.body.data[0].id).toBe(terminalId);
    await admin.posTerminal.create({
      data: { branchId, code: "LEGACY", archivedAt: new Date(), isActive: false },
    });
    const historyHidden = await request(app)
      .get(`/api/v1/pos-terminals?branchId=${branchId}`)
      .set(await login("ADMIN"))
      .expect(200);
    expect(historyHidden.body.data.map((item: { id: string }) => item.id)).toEqual([terminalId]);
    await request(app).get(`/api/v1/pos-terminals?branchId=${otherBranchId}`).set(pos).expect(403);
  });

  it("toggles availability and returns the handover for recount at the same terminal", async () => {
    const manager = await login("MANAGER");
    const pos = await login("POS");
    const toggle = (isActive: boolean, lockVersion: number) =>
      request(app)
        .patch("/api/v1/pos-terminals/" + terminalId)
        .set(manager)
        .send({ isActive, lockVersion, reason: "Change availability" });
    await toggle(false, 0).expect(200);
    await toggle(true, 1).expect(200);
    const opened = await request(app)
      .post("/api/v1/cash-shifts/open")
      .set(manager)
      .send({ terminalId, openingCashVnd: 0 })
      .expect(201);
    const path = "/api/v1/cash-shifts/" + opened.body.data.id;
    await toggle(false, 2).expect(409);
    const preview = () =>
      request(app)
        .get(path + "/handover-preview")
        .set(pos)
        .expect(200);
    expect((await preview()).body.data.eligibleReviewers).toEqual([
      { id: managerId, employeeCode: "BR-MANAGER", fullName: "MANAGER" },
    ]);
    const submit = () =>
      request(app)
        .post(path + "/handover/request")
        .set(pos)
        .send({ reviewerId: managerId, closingCashVnd: 0, note: "Counted" })
        .expect(200);
    const pending = await submit();
    const saleKey = randomUUID();
    await request(app)
      .post("/api/v1/pos/orders")
      .set(pos)
      .set({ "Idempotency-Key": saleKey })
      .send({
        terminalId,
        expectedShiftId: opened.body.data.id,
        channel: "COUNTER",
        lines: [{ variantId: randomUUID(), quantity: 1 }],
        expectedTotalVnd: 0,
        payment: { method: "CARD" },
      })
      .expect(409);
    expect(await admin.order.count({ where: { idempotencyKey: saleKey } })).toBe(0);
    const reject = () =>
      request(app)
        .post(path + "/handover/reject")
        .set(manager)
        .send({ handoverId: pending.body.data.handover.id, reason: "Count again" });
    await reject()
      .expect(200)
      .expect(({ body }) => expect(body.data.status).toBe("OPEN"));
    expect((await preview()).body.data.lastRejection.reason).toBe("Count again");
    await submit();
    await reject().expect(409);
  });

  it("opens, lists, summarizes, and closes a shift using the authenticated staff identity", async () => {
    const manager = await login("MANAGER");
    const pos = await login("POS");
    const opened = await request(app)
      .post("/api/v1/cash-shifts/open")
      .set(manager)
      .send({ terminalId, openingCashVnd: 500000 })
      .expect(201);
    const id: string = opened.body.data.id;
    expect(opened.body.data.openedById).toBe(managerId);
    expect(opened.body.data.status).toBe("OPEN");
    await request(app)
      .patch(`/api/v1/branches/${branchId}`)
      .set(await login("ADMIN"))
      .send({ isActive: false })
      .expect(409);
    const list = await request(app)
      .get(`/api/v1/cash-shifts?branchId=${branchId}&status=OPEN`)
      .set(pos)
      .expect(200);
    expect(list.body.meta.total).toBe(1);
    await request(app).get(`/api/v1/cash-shifts/${id}/summary`).set(pos).expect(403);
    await request(app).get(`/api/v1/cash-shifts/${id}/summary`).set(manager).expect(200);
    const pending = await request(app)
      .post(`/api/v1/cash-shifts/${id}/close`)
      .set(pos)
      .send({ closingCashVnd: 750000, note: "End of demo shift", reviewerId: managerId })
      .expect(200);
    expect(pending.body.data).toMatchObject({ status: "HANDOVER_PENDING", closedAt: null });
    await request(app)
      .get(`/api/v1/pos-terminals/${terminalId}/status`)
      .set(pos)
      .expect(200)
      .expect(({ body }) => expect(body.data.status).toBe("HANDOVER_PENDING"));
    // HANDOVER-02: the reviewer sends the count back; the cashier counts again and resends.
    const rejectBody = {
      handoverId: pending.body.data.handover.id,
      reason: "Thiếu 50.000đ, đếm lại",
    };
    await request(app)
      .post(`/api/v1/cash-shifts/${id}/handover/reject`)
      .set(pos)
      .send(rejectBody)
      .expect(403);
    const rejected = await request(app)
      .post(`/api/v1/cash-shifts/${id}/handover/reject`)
      .set(manager)
      .send(rejectBody)
      .expect(200);
    expect(rejected.body.data).toMatchObject({
      status: "OPEN",
      handover: null,
      closedAt: null,
      lastRejection: {
        handoverId: rejectBody.handoverId,
        reviewerId: managerId,
        reason: "Thiếu 50.000đ, đếm lại",
      },
    });
    await request(app)
      .post(`/api/v1/cash-shifts/${id}/handover/reject`)
      .set(manager)
      .send(rejectBody)
      .expect(409);
    expect(
      await admin.auditLog.count({ where: { targetId: id, action: "CASH_HANDOVER_REJECTED" } }),
    ).toBe(1);
    const notice = await admin.staffNotification.findFirstOrThrow({
      where: { eventKey: `cash-handover-rejected:${rejectBody.handoverId}` },
    });
    expect(notice.message).toContain("Thiếu 50.000đ");
    await request(app)
      .get(`/api/v1/pos-terminals/${terminalId}/status`)
      .set(pos)
      .expect(200)
      .expect(({ body }) => expect(body.data.status).toBe("OPEN"));
    const resent = await request(app)
      .post(`/api/v1/cash-shifts/${id}/handover/request`)
      .set(pos)
      .send({ closingCashVnd: 750000, note: "Đã đếm lại", reviewerId: managerId })
      .expect(200);
    expect(resent.body.data).toMatchObject({ status: "HANDOVER_PENDING", lastRejection: null });
    expect(resent.body.data.handover.id).not.toBe(rejectBody.handoverId);
    const handover = {
      handoverId: resent.body.data.handover.id,
      confirmCash: true,
      confirmInventory: true,
      confirmRecount: true,
    };
    await request(app)
      .post(`/api/v1/cash-shifts/${id}/handover/confirm`)
      .set(pos)
      .send(handover)
      .expect(403);
    const closed = await request(app)
      .post(`/api/v1/cash-shifts/${id}/handover/confirm`)
      .set(manager)
      .send(handover)
      .expect(200);
    await request(app)
      .post(`/api/v1/cash-shifts/${id}/handover/confirm`)
      .set(manager)
      .send(handover)
      .expect(409);
    expect(closed.body.data).toMatchObject({
      status: "CLOSED",
      closedById: managerId,
      openingCashVnd: 500000,
      closingCashVnd: 750000,
    });
    await request(app)
      .post(`/api/v1/cash-shifts/${id}/close`)
      .set(pos)
      .send({ closingCashVnd: 750000, reviewerId: managerId })
      .expect(409);
    await request(app)
      .post("/api/v1/cash-shifts/open")
      .set(manager)
      .send({ terminalId, openingCashVnd: 500000 })
      .expect(201);
  });

  it("HANDOVER-01 lists the managers a cashier can choose and records the chosen code", async () => {
    const extra = async (
      code: string,
      fullName: string,
      status: "ACTIVE" | "LOCKED",
      at: string,
    ) => {
      const user = await admin.user.create({
        data: {
          employeeCode: code,
          fullName,
          email: `${code.toLowerCase()}@example.test`,
          passwordHash: "x",
          role: "BRANCH_MANAGER",
          status,
        },
      });
      await admin.staffAssignment.create({ data: { userId: user.id, branchId: at } });
      return user.id;
    };
    const twin = await extra("BR-MGR-TWIN", "MANAGER", "ACTIVE", branchId);
    const elsewhere = await extra("BR-MGR-B", "AAA Other branch", "ACTIVE", otherBranchId);
    const locked = await extra("BR-MGR-LOCKED", "AAA Locked", "LOCKED", branchId);
    try {
      const manager = await login("MANAGER");
      const pos = await login("POS");
      const id: string = (
        await request(app)
          .post("/api/v1/cash-shifts/open")
          .set(manager)
          .send({ terminalId, openingCashVnd: 100000 })
          .expect(201)
      ).body.data.id;
      // POS_STAFF has no users.read, yet gets the candidates; same names differ by code.
      const preview = await request(app)
        .get(`/api/v1/cash-shifts/${id}/handover-preview`)
        .set(pos)
        .expect(200);
      expect(preview.body.data.eligibleReviewers).toEqual([
        { id: managerId, fullName: "MANAGER", employeeCode: "BR-MANAGER" },
        { id: twin, fullName: "MANAGER", employeeCode: "BR-MGR-TWIN" },
      ]);
      // The manager previewing is not a candidate for themself.
      const own = await request(app)
        .get(`/api/v1/cash-shifts/${id}/handover-preview`)
        .set(manager)
        .expect(200);
      expect(own.body.data.eligibleReviewers.map((r: { id: string }) => r.id)).toEqual([twin]);
      for (const reviewerId of [elsewhere, locked])
        await request(app)
          .post(`/api/v1/cash-shifts/${id}/handover/request`)
          .set(pos)
          .send({ closingCashVnd: 100000, note: "Ca của quản lý", reviewerId })
          .expect(422);

      // The permission matrix takes the right away from managers: nobody can confirm.
      await admin.permissionMatrix.update({
        where: { id: "staff" },
        data: { overrides: { "BRANCH_MANAGER:shifts.verifyHandover": false } },
      });
      try {
        const none = await request(app)
          .get(`/api/v1/cash-shifts/${id}/handover-preview`)
          .set(pos)
          .expect(200);
        expect(none.body.data.eligibleReviewers).toEqual([]);
        const refused = await request(app)
          .post(`/api/v1/cash-shifts/${id}/handover/request`)
          .set(pos)
          .send({ closingCashVnd: 100000, note: "Ca của quản lý", reviewerId: managerId })
          .expect(422);
        expect(refused.body.error.code).toBe("BR_INVALID_REVIEWER");
      } finally {
        await admin.permissionMatrix.update({ where: { id: "staff" }, data: { overrides: {} } });
      }

      const requested = await request(app)
        .post(`/api/v1/cash-shifts/${id}/handover/request`)
        .set(pos)
        .send({ closingCashVnd: 100000, note: "Ca của quản lý", reviewerId: twin })
        .expect(200);
      expect(requested.body.data.handover).toMatchObject({
        reviewerId: twin,
        reviewerName: "MANAGER",
        reviewerEmployeeCode: "BR-MGR-TWIN",
      });
      const listed = await request(app)
        .get(`/api/v1/cash-shifts?branchId=${branchId}&status=OPEN`)
        .set(manager)
        .expect(200);
      expect(listed.body.data[0].handover.reviewerEmployeeCode).toBe("BR-MGR-TWIN");
    } finally {
      await admin.staffAssignment.deleteMany({
        where: { userId: { in: [twin, elsewhere, locked] } },
      });
      await admin.user.deleteMany({ where: { id: { in: [twin, elsewhere, locked] } } });
    }
  });

  it("prevents duplicate open shifts and operations outside the assigned branch", async () => {
    const manager = await login("MANAGER");
    const open = () =>
      request(app)
        .post("/api/v1/cash-shifts/open")
        .set(manager)
        .send({ terminalId, openingCashVnd: 0 });
    const concurrent = await Promise.all([open(), open()]);
    expect(concurrent.map((response) => response.status).sort()).toEqual([201, 409]);
    expect(await admin.cashShift.count({ where: { terminalId, closedAt: null } })).toBe(1);
    const pos = await login("POS");
    await request(app)
      .post("/api/v1/cash-shifts/open")
      .set(pos)
      .send({ terminalId, openingCashVnd: 0 })
      .expect(403);
    const foreign = await admin.posTerminal.create({
      data: { branchId: otherBranchId, code: "POS-FOREIGN" },
    });
    await request(app)
      .post("/api/v1/cash-shifts/open")
      .set(manager)
      .send({ terminalId: foreign.id, openingCashVnd: 0 })
      .expect(403);
    await admin.posTerminal.update({ where: { id: terminalId }, data: { isActive: false } });
    await request(app)
      .post("/api/v1/cash-shifts/open")
      .set(manager)
      .send({ terminalId, openingCashVnd: 0 })
      .expect(409);
  });
});
