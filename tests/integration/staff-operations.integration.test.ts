import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import pino from "pino";
import { z } from "zod";
import { createApp } from "../../src/app.js";
import { createContainer } from "../../src/bootstrap/container.js";
import { loadConfig } from "../../src/config/env.js";
import { createPrismaClient } from "../../src/shared/infrastructure/database/prisma-client.js";
import { createPrismaOperationsRepository } from "../../src/modules/auth-users/staff-operations/infrastructure/prisma-operations.repository.js";
import { createPrismaOrderRepository } from "../../src/modules/order/infrastructure/prisma-order.repository.js";
import {
  salesSettings,
  notificationSettings,
} from "../../src/modules/auth-users/staff-operations/domain/operations.js";
import { inventoryAlertCandidates } from "../../src/modules/inventory/infrastructure/prisma-inventory-alerts.js";
import { businessDate } from "../../src/modules/order/domain/identity.js";

const runtimeUrl = process.env.TEST_DATABASE_URL;
const adminUrl = process.env.TEST_ADMIN_DATABASE_URL;
if (!runtimeUrl || !adminUrl) throw new Error("Run npm run test:integration.");
const db = createPrismaClient(adminUrl);
const runtime = createPrismaClient(runtimeUrl, 10);
const browser = { Origin: "http://localhost:1800", "X-Requested-With": "MilktyWay" };
const PASSWORD = "Test-password-2026!";
const api = (path: string) => `/api/v1${path}`;
const now = new Date();
let app: ReturnType<typeof createApp>;
let container: Awaited<ReturnType<typeof createContainer>>;
type ActorKey =
  | "manager"
  | "otherManager"
  | "pos"
  | "replacement"
  | "third"
  | "otherPos"
  | "password"
  | "warehouse"
  | "admin";
const ids = {} as Record<ActorKey, string>;
const auth = {} as Record<ActorKey, typeof browser & { Authorization: string }>;
let sequence = 0;
let branchId: string;
let otherBranch: string;
let warehouseId: string;
let terminalId: string;
const mailbox = new Map<string, string>();

async function login(email: string, password = PASSWORD) {
  const res = await request(app)
    .post(api("/auth/login"))
    .set(browser)
    .send({ email, password })
    .expect(200);
  return {
    headers: { ...browser, Authorization: `Bearer ${z.string().parse(res.body.data.accessToken)}` },
    res,
  };
}
async function createShift(userId = ids.pos, extra: Record<string, unknown> = {}) {
  const startsAt = new Date(now.getTime() + (2 + sequence++) * 86400000);
  const input = {
    userId,
    branchId,
    startsAt: startsAt.toISOString(),
    endsAt: new Date(startsAt.getTime() + 4 * 3600000).toISOString(),
    note: "Lịch thử nghiệm",
    ...extra,
  };
  const res = await request(app)
    .post(api("/staff/work-shifts"))
    .set(auth.manager)
    .send(input)
    .expect(201);
  return {
    input,
    shift: z.object({ id: z.uuid(), lockVersion: z.number() }).passthrough().parse(res.body.data),
  };
}
async function change(shiftId: string) {
  const input = {
    clientRequestId: randomUUID(),
    shiftId,
    replacementId: ids.replacement,
    reason: "Xin đổi ca có việc gia đình",
    shiftVersion: 0,
  };
  const res = await request(app)
    .post(api("/staff/shift-changes"))
    .set(auth.pos)
    .send(input)
    .expect(201);
  return { input, id: z.uuid().parse(res.body.data.id) };
}
const decision = (id: string, action: string, lockVersion: number, who: ActorKey = "replacement") =>
  request(app)
    .post(api(`/staff/shift-changes/${id}/decision`))
    .set(auth[who])
    .send({ action, lockVersion, reason: "Xử lý yêu cầu đổi ca" });

beforeAll(async () => {
  const config = loadConfig({
    NODE_ENV: "test",
    DATABASE_URL: runtimeUrl,
    ACCESS_TOKEN_SECRET: "s".repeat(64),
    OTP_HMAC_SECRET: "t".repeat(64),
    OTP_PROVIDER: "development",
    PAYMENT_MOCK_ENABLED: "true",
    ORDER_CONFIRM_TIMEOUT_MINUTES: "7",
  });
  container = await createContainer(config, runtime, {
    clock: () => now,
    otp: {
      deliver: async (message) => {
        mailbox.set(message.challengeId, message.code);
      },
    },
  });
  app = createApp({
    config,
    ...container,
    logger: pino({ enabled: false }),
    ready: async () => {},
  });
  await db.rateLimitBucket.deleteMany();
  branchId = (await db.branch.create({ data: { code: "SO-A", name: "Staff operations A" } })).id;
  otherBranch = (await db.branch.create({ data: { code: "SO-B", name: "Staff operations B" } })).id;
  warehouseId = (
    await db.warehouse.create({
      data: { code: "SO-W", name: "Staff operations warehouse", branchId, kind: "COUNTER" },
    })
  ).id;
  terminalId = (await db.posTerminal.create({ data: { code: "POS", branchId } })).id;
  const passwordHash = await container.passwords.hash(PASSWORD);
  for (const [key, role, assigned] of [
    ["manager", "BRANCH_MANAGER", branchId],
    ["otherManager", "BRANCH_MANAGER", otherBranch],
    ["pos", "POS_STAFF", branchId],
    ["replacement", "POS_STAFF", branchId],
    ["third", "POS_STAFF", branchId],
    ["otherPos", "POS_STAFF", otherBranch],
    ["password", "POS_STAFF", branchId],
    ["warehouse", "INVENTORY_STAFF", branchId],
  ] as const) {
    const user = await db.user.create({
      data: {
        employeeCode: `SO-${key}`,
        fullName: `Staff ${key}`,
        email: `so-${key.toLowerCase()}@example.test`,
        passwordHash,
        role,
        assignments: {
          create: {
            branchId: assigned,
            ...(role === "POS_STAFF" && assigned === branchId ? { terminalId } : {}),
            ...(role === "INVENTORY_STAFF" ? { warehouseId } : {}),
            startedAt: new Date(now.getTime() - 86400000),
          },
        },
      },
    });
    ids[key] = user.id;
    auth[key] = (await login(user.email)).headers;
  }
  auth.admin = (await login("admin@example.test")).headers;
  ids.admin = (await db.user.findUniqueOrThrow({ where: { email: "admin@example.test" } })).id;
});
afterAll(async () => {
  await db.operationSettings.deleteMany();
  await runtime.$disconnect();
  await db.$disconnect();
});

describe("staff profiles and sessions", () => {
  it("requires staff authentication and protects browser writes", async () => {
    await request(app).get(api("/users/me/profile")).expect(401);
    await request(app)
      .patch(api("/users/me/profile"))
      .set("Authorization", auth.pos.Authorization)
      .send({ profileVersion: 0, fullName: "Changed" })
      .expect(403);
    const challenge = await request(app)
      .post(api("/customers/otp/request"))
      .set(browser)
      .send({ phone: "0909222323" })
      .expect(202);
    const challengeId = z.uuid().parse(challenge.body.data.challengeId);
    const verified = await request(app)
      .post(api("/customers/otp/verify"))
      .set(browser)
      .send({ challengeId, code: mailbox.get(challengeId) })
      .expect(200);
    await request(app)
      .get(api("/users/me/profile"))
      .set("Authorization", `Bearer ${verified.body.data.accessToken as string}`)
      .expect(403);
  });
  it("persists profile fields, detects stale updates, and never returns a password hash", async () => {
    const saved = await request(app)
      .patch(api("/users/me/profile"))
      .set(auth.pos)
      .send({
        profileVersion: 0,
        fullName: "Nhân viên kiểm thử",
        phone: "0909123456",
        address: "12 Nguyễn Huệ",
      })
      .expect(200);
    expect(saved.body.data).toMatchObject({
      fullName: "Nhân viên kiểm thử",
      address: "12 Nguyễn Huệ",
      profileVersion: 1,
    });
    expect(saved.body.data).not.toHaveProperty("passwordHash");
    await request(app)
      .patch(api("/users/me/profile"))
      .set(auth.pos)
      .send({ profileVersion: 0, fullName: "Lost update" })
      .expect(409);
    await request(app)
      .patch(api("/users/me/profile"))
      .set(auth.pos)
      .send({ profileVersion: 1, role: "ADMIN" })
      .expect(422);
    const read = await request(app).get(api("/users/me/profile")).set(auth.pos).expect(200);
    expect(read.body.data.address).toBe("12 Nguyễn Huệ");
    const audit = await db.auditLog.findFirstOrThrow({
      where: { targetId: ids.pos, action: "SO_PROFILE_UPDATED" },
    });
    expect(JSON.stringify(audit.details)).not.toContain("Nguyễn Huệ");
  });
  it("restricts managed profile reads and updates to subordinate branch scope", async () => {
    await request(app)
      .get(api(`/users/${ids.pos}/profile`))
      .set(auth.otherManager)
      .expect(404);
    await request(app)
      .get(api(`/users/${ids.pos}/profile`))
      .set(auth.replacement)
      .expect(403);
    await request(app)
      .get(api(`/users/${ids.manager}/profile`))
      .set(auth.otherManager)
      .expect(403);
    await request(app)
      .patch(api(`/users/${ids.pos}/profile`))
      .set(auth.manager)
      .send({ profileVersion: 1, address: "", reason: "Cập nhật theo đề nghị" })
      .expect(200);
  });
  it("lists live sessions without tokens and prevents revoking another user's session", async () => {
    const extra = await login("so-pos@example.test");
    const sessions = await request(app).get(api("/users/me/sessions")).set(auth.pos).expect(200);
    const rows = z
      .array(z.object({ id: z.uuid(), current: z.boolean() }).passthrough())
      .parse(sessions.body.data);
    expect(rows.filter((row) => row.current)).toHaveLength(1);
    expect(JSON.stringify(rows)).not.toMatch(/csrf|refresh|password/i);
    const other = z.object({ id: z.uuid() }).parse(rows.find((row) => !row.current));
    await request(app)
      .delete(api(`/users/me/sessions/${other.id}`))
      .set(auth.replacement)
      .expect(404);
    await request(app)
      .delete(api(`/users/me/sessions/${other.id}`))
      .set(auth.pos)
      .expect(200);
    await request(app).get(api("/auth/me")).set(extra.headers).expect(401);
  });
  it("verifies the current password and revokes every access and refresh session on success", async () => {
    const second = await login("so-password@example.test");
    await request(app)
      .post(api("/users/me/password"))
      .set(auth.password)
      .send({ currentPassword: "wrong", newPassword: "New-password-2026!" })
      .expect(401);
    await request(app).get(api("/auth/me")).set(auth.password).expect(200);
    await request(app)
      .post(api("/users/me/password"))
      .set(auth.password)
      .send({ currentPassword: PASSWORD, newPassword: "short" })
      .expect(422);
    const result = await request(app)
      .post(api("/users/me/password"))
      .set(auth.password)
      .send({ currentPassword: PASSWORD, newPassword: "New-password-2026!" })
      .expect(200);
    expect(result.body.data.reauthenticate).toBe(true);
    await request(app).get(api("/auth/me")).set(auth.password).expect(401);
    await request(app).get(api("/auth/me")).set(second.headers).expect(401);
    const cookies = second.res.headers["set-cookie"] as unknown as string[];
    await request(app)
      .post(api("/auth/refresh"))
      .set(browser)
      .set("Cookie", cookies.map((cookie) => z.string().parse(cookie.split(";")[0])).join("; "))
      .set("X-CSRF-Token", z.string().parse(second.res.body.data.csrfToken))
      .send({ kind: "STAFF" })
      .expect(401);
    await request(app)
      .post(api("/auth/login"))
      .set(browser)
      .send({ email: "so-password@example.test", password: PASSWORD })
      .expect(401);
    await login("so-password@example.test", "New-password-2026!");
  });
});

describe("roster and shift changes", () => {
  it("enforces management scope, active assignments and bounded future shifts", async () => {
    const { input } = await createShift();
    await request(app).post(api("/staff/work-shifts")).set(auth.pos).send(input).expect(403);
    await request(app)
      .post(api("/staff/work-shifts"))
      .set(auth.otherManager)
      .send(input)
      .expect(404);
    await request(app)
      .post(api("/staff/work-shifts"))
      .set(auth.manager)
      .send({ ...input, userId: ids.otherPos })
      .expect(422);
    await request(app)
      .post(api("/staff/work-shifts"))
      .set(auth.manager)
      .send({ ...input, startsAt: now.toISOString() })
      .expect(422);
    await request(app)
      .post(api("/staff/work-shifts"))
      .set(auth.manager)
      .send({
        ...input,
        endsAt: new Date(new Date(input.startsAt).getTime() + 25 * 3600000).toISOString(),
      })
      .expect(422);
  });
  it("prevents concurrent overlapping schedules while allowing adjoining shifts", async () => {
    const { input } = await createShift();
    await request(app).post(api("/staff/work-shifts")).set(auth.manager).send(input).expect(409);
    const startsAt = input.endsAt;
    const endsAt = new Date(new Date(startsAt).getTime() + 3600000).toISOString();
    await request(app)
      .post(api("/staff/work-shifts"))
      .set(auth.manager)
      .send({ ...input, startsAt, endsAt })
      .expect(201);
    const parallel = {
      ...input,
      startsAt: new Date(now.getTime() + 90 * 86400000).toISOString(),
      endsAt: new Date(now.getTime() + 90 * 86400000 + 3600000).toISOString(),
    };
    const results = await Promise.all([
      request(app).post(api("/staff/work-shifts")).set(auth.manager).send(parallel),
      request(app).post(api("/staff/work-shifts")).set(auth.manager).send(parallel),
    ]);
    expect(results.map((res) => res.status).sort()).toEqual([201, 409]);
  });
  it("shows only one's own roster to staff and provides safe replacement choices", async () => {
    const { shift } = await createShift();
    const query = {
      from: now.toISOString(),
      to: new Date(now.getTime() + 92 * 86400000).toISOString(),
      pageSize: 100,
    };
    const own = await request(app)
      .get(api("/staff/work-shifts"))
      .set(auth.pos)
      .query(query)
      .expect(200);
    expect(
      z
        .array(z.object({ userId: z.uuid() }))
        .parse(own.body.data)
        .every((row) => row.userId === ids.pos),
    ).toBe(true);
    await request(app)
      .get(api("/staff/work-shifts"))
      .set(auth.pos)
      .query({ ...query, userId: ids.replacement })
      .expect(403);
    const replacements = await request(app)
      .get(api("/staff/shift-replacements"))
      .set(auth.pos)
      .query({ shiftId: shift.id })
      .expect(200);
    for (const row of z.array(z.record(z.string(), z.unknown())).parse(replacements.body.data)) {
      expect(Object.keys(row).sort()).toEqual(["employeeCode", "fullName", "id", "role"]);
    }
    expect(replacements.body.data).toContainEqual(expect.objectContaining({ id: ids.replacement }));
    expect(replacements.body.data).not.toContainEqual(
      expect.objectContaining({ id: ids.otherPos }),
    );
    await request(app)
      .get(api("/staff/shift-replacements"))
      .set(auth.third)
      .query({ shiftId: shift.id })
      .expect(403);
  });
  it("validates replacement role, branch and request idempotency", async () => {
    const { shift } = await createShift();
    const { input, id } = await change(shift.id);
    const replay = await request(app)
      .post(api("/staff/shift-changes"))
      .set(auth.pos)
      .send(input)
      .expect(201);
    expect(replay.body.data.id).toBe(id);
    await request(app)
      .post(api("/staff/shift-changes"))
      .set(auth.pos)
      .send({ ...input, reason: "Changed request payload" })
      .expect(409);
    await request(app).post(api("/staff/shift-changes")).set(auth.third).send(input).expect(404);
    await request(app)
      .post(api("/staff/shift-changes"))
      .set(auth.pos)
      .send({ ...input, clientRequestId: randomUUID(), replacementId: ids.otherPos })
      .expect(422);
    await request(app)
      .post(api("/staff/shift-changes"))
      .set(auth.pos)
      .send({ ...input, clientRequestId: randomUUID(), replacementId: ids.warehouse })
      .expect(422);
    await request(app)
      .post(api("/staff/shift-changes"))
      .set(auth.pos)
      .send({ ...input, clientRequestId: randomUUID() })
      .expect(409);
    await decision(id, "CANCEL", 0, "pos").expect(200);
    await decision(id, "ACCEPT", 1).expect(409);
  });
  it("requires consent and independent approval, transfers the roster atomically and audits it", async () => {
    const { shift } = await createShift();
    const { id } = await change(shift.id);
    await decision(id, "APPROVE", 0, "manager").expect(409);
    await decision(id, "ACCEPT", 0, "third").expect(404);
    await decision(id, "ACCEPT", 0).expect(200);
    await decision(id, "APPROVE", 1, "otherManager").expect(404);
    await decision(id, "APPROVE", 1, "pos").expect(403);
    const approved = await decision(id, "APPROVE", 1, "manager").expect(200);
    expect(approved.body.data).toMatchObject({
      status: "APPROVED",
      shift: { userId: ids.replacement, lockVersion: 1 },
    });
    await decision(id, "APPROVE", 2, "manager").expect(409);
    expect(await db.staffWorkShift.findUniqueOrThrow({ where: { id: shift.id } })).toMatchObject({
      userId: ids.replacement,
    });
    expect(
      await db.auditLog.count({ where: { targetId: id, action: "SO_SHIFT_CHANGE_APPROVED" } }),
    ).toBe(1);
    expect(await db.staffNotification.count({ where: { eventKey: `change:${id}:APPROVED` } })).toBe(
      2,
    );
  });
  it("rechecks replacement availability after acceptance and prevents stale approval", async () => {
    const { shift, input } = await createShift();
    const { id } = await change(shift.id);
    await decision(id, "ACCEPT", 0).expect(200);
    await request(app)
      .post(api("/staff/work-shifts"))
      .set(auth.manager)
      .send({ ...input, userId: ids.replacement })
      .expect(201);
    await decision(id, "APPROVE", 1, "manager").expect(409);
    expect((await db.staffShiftChange.findUniqueOrThrow({ where: { id } })).status).toBe(
      "PENDING_APPROVAL",
    );
    expect((await db.staffWorkShift.findUniqueOrThrow({ where: { id: shift.id } })).userId).toBe(
      ids.pos,
    );
    await decision(id, "REJECT", 1, "manager").expect(200);
  });
  it("processes concurrent approvals once and blocks cancelling an open change", async () => {
    const { shift } = await createShift();
    const { id } = await change(shift.id);
    await request(app)
      .post(api(`/staff/work-shifts/${shift.id}/cancel`))
      .set(auth.manager)
      .send({ lockVersion: 0, reason: "Hủy lịch làm việc" })
      .expect(409);
    await decision(id, "ACCEPT", 0).expect(200);
    const results = await Promise.all([
      decision(id, "APPROVE", 1, "manager"),
      decision(id, "APPROVE", 1, "manager"),
    ]);
    expect(results.map((res) => res.status).sort()).toEqual([200, 409]);
    expect(
      await db.auditLog.count({ where: { targetId: id, action: "SO_SHIFT_CHANGE_APPROVED" } }),
    ).toBe(1);
  });
  it("supports decline, requester cancellation and cancelling the future roster", async () => {
    const { shift } = await createShift();
    const first = await change(shift.id);
    await decision(first.id, "DECLINE", 0).expect(200);
    const second = await change(shift.id);
    await decision(second.id, "CANCEL", 0, "pos").expect(200);
    await request(app)
      .post(api(`/staff/work-shifts/${shift.id}/cancel`))
      .set(auth.manager)
      .send({ lockVersion: 0, reason: "Hủy lịch làm việc" })
      .expect(200);
    await request(app)
      .post(api(`/staff/work-shifts/${shift.id}/cancel`))
      .set(auth.manager)
      .send({ lockVersion: 1, reason: "Hủy lịch làm việc" })
      .expect(409);
    const unrelated = await request(app)
      .get(api("/staff/shift-changes"))
      .set(auth.third)
      .expect(200);
    expect(unrelated.body.meta.total).toBe(0);
  });
});

describe("persistent scoped inbox", () => {
  it("keeps per-user read state, checks ownership, and archives only read messages", async () => {
    const first = await request(app)
      .get(api("/notifications"))
      .set(auth.pos)
      .query({ category: "shifts" })
      .expect(200);
    const row = z.object({ id: z.uuid() }).parse(first.body.data[0]);
    expect(first.body.unreadCount).toBeGreaterThan(0);
    await request(app)
      .patch(api(`/notifications/${row.id}`))
      .set(auth.third)
      .send({ read: true })
      .expect(404);
    await request(app)
      .patch(api(`/notifications/${row.id}`))
      .set(auth.pos)
      .send({ read: true })
      .expect(200);
    expect(
      (await db.staffNotification.findUniqueOrThrow({ where: { id: row.id } })).readAt,
    ).not.toBeNull();
    await request(app)
      .post(api("/notifications/inbox"))
      .set(auth.pos)
      .send({ action: "ARCHIVE_READ", before: now.toISOString() })
      .expect(200);
    expect(
      (await db.staffNotification.findUniqueOrThrow({ where: { id: row.id } })).archivedAt,
    ).not.toBeNull();
    expect(
      await db.staffNotification.count({
        where: { userId: ids.pos, readAt: null, archivedAt: { not: null } },
      }),
    ).toBe(0);
    await request(app)
      .post(api("/notifications/inbox"))
      .set(auth.pos)
      .send({ action: "READ", before: now.toISOString() })
      .expect(200);
    const after = await request(app)
      .get(api("/notifications"))
      .set(auth.pos)
      .query({ unreadOnly: "true" })
      .expect(200);
    expect(after.body.unreadCount).toBe(0);
    await request(app)
      .post(api("/notifications/inbox"))
      .set(auth.pos)
      .send({ action: "READ", before: new Date(now.getTime() + 1000).toISOString() })
      .expect(422);
  });
  it("reapplies branch and category scope after an assignment changes", async () => {
    const repo = createPrismaOperationsRepository(db);
    await repo.notify(
      ids.third,
      {
        eventKey: "scope-test",
        category: "sales",
        title: "Scoped",
        message: "Branch scoped",
        path: "/sales",
        tone: "info",
        branchId,
        warehouseId: null,
      },
      now,
    );
    const notification = await db.staffNotification.findUniqueOrThrow({
      where: { userId_eventKey: { userId: ids.third, eventKey: "scope-test" } },
    });
    await db.staffAssignment.updateMany({
      where: { userId: ids.third, endedAt: null },
      data: { endedAt: now },
    });
    await db.staffAssignment.create({
      data: { userId: ids.third, branchId: otherBranch, startedAt: now },
    });
    await request(app)
      .patch(api(`/notifications/${notification.id}`))
      .set(auth.third)
      .send({ read: true })
      .expect(404);
    const list = await request(app).get(api("/notifications")).set(auth.third).expect(200);
    expect(list.body.data).not.toContainEqual(expect.objectContaining({ id: notification.id }));
    const hiddenCategory = await request(app)
      .get(api("/notifications"))
      .set(auth.pos)
      .query({ category: "inventory" })
      .expect(200);
    expect(hiddenCategory.body.data).toEqual([]);
  });
});

describe("settings and effective sales policies", () => {
  it("restricts writes to admin and validates schemas and versions", async () => {
    const current = await request(app).get(api("/settings/general")).set(auth.pos).expect(200);
    expect(current.body.data.lockVersion).toBeNull();
    const effective = await request(app).get(api("/settings/sales")).set(auth.pos).expect(200);
    expect(effective.body.data.value.confirmationTimeoutMinutes).toBe(7);
    await request(app).get(api("/settings/notifications")).set(auth.manager).expect(403);
    const body = {
      lockVersion: null,
      value: { companyName: "Công ty kiểm thử", billFooter: "Hẹn gặp lại" },
      reason: "Cập nhật thông tin chuỗi",
    };
    await request(app).put(api("/settings/general")).set(auth.manager).send(body).expect(403);
    const saved = await request(app)
      .put(api("/settings/general"))
      .set(auth.admin)
      .send(body)
      .expect(200);
    expect(saved.body.data).toMatchObject({
      lockVersion: 0,
      value: { companyName: "Công ty kiểm thử", billFooter: "Hẹn gặp lại" },
    });
    await request(app).put(api("/settings/general")).set(auth.admin).send(body).expect(409);
    await request(app)
      .put(api("/settings/general"))
      .set(auth.admin)
      .send({ ...body, lockVersion: 0, value: { malicious: true } })
      .expect(422);
    await request(app)
      .put(api("/settings/general"))
      .set(auth.admin)
      .send({ ...body, lockVersion: 0, value: { companyName: "Chuỗi mới" } })
      .expect(200);
    await request(app)
      .put(api("/settings/general"))
      .set(auth.admin)
      .send({ ...body, lockVersion: 0 })
      .expect(409);
  });
  it("uses configured confirmation time and auto-accept mode for new COD orders", async () => {
    const variant = await db.productVariant.findUniqueOrThrow({ where: { sku: "TS01-M" } });
    const lines = [{ variantId: variant.id, quantity: 1, options: [] }];
    async function place() {
      const quote = await request(app)
        .post(api("/orders/quote"))
        .set(browser)
        .send({ branchId, channel: "ONLINE", lines })
        .expect(200);
      return request(app)
        .post(api("/orders"))
        .set(browser)
        .set("Idempotency-Key", randomUUID())
        .send({
          branchId,
          lines,
          recipient: { name: "Khách thử", phone: "0909222323", address: "12 Nguyễn Huệ, TP HCM" },
          paymentMethod: "COD",
          expectedTotalVnd: quote.body.data.totalVnd,
        })
        .expect(201);
    }
    await request(app)
      .put(api("/settings/sales"))
      .set(auth.admin)
      .send({
        lockVersion: null,
        value: salesSettings.parse({ confirmationTimeoutMinutes: 10 }),
        reason: "Đặt thời hạn xác nhận",
      })
      .expect(200);
    const manual = await place();
    expect(manual.body.data.status).toBe("PENDING_CONFIRMATION");
    const manualId = z.uuid().parse(manual.body.data.id);
    const stored = await db.order.findUniqueOrThrow({ where: { id: manualId } });
    expect(stored.confirmDueAt?.getTime()).toBe(now.getTime() + 10 * 60000);
    await request(app)
      .put(api("/settings/sales"))
      .set(auth.admin)
      .send({
        lockVersion: 0,
        value: salesSettings.parse({
          onlineAcceptance: "auto",
          loyaltySpendPerPointVnd: 20000,
          loyaltyRetention: "endyear",
        }),
        reason: "Bật tự động nhận đơn",
      })
      .expect(200);
    const auto = await place();
    expect(auto.body.data.status).toBe("CONFIRMED");
    expect(
      (await db.order.findUniqueOrThrow({ where: { id: z.uuid().parse(auto.body.data.id) } }))
        .confirmDueAt,
    ).toBeNull();
    expect(
      (await db.order.findUniqueOrThrow({ where: { id: manualId } })).confirmDueAt?.getTime(),
    ).toBe(now.getTime() + 10 * 60000);
  });
  it("ignores expired loyalty credits while keeping unexpired and legacy points", async () => {
    const customer = await db.customer.create({
      data: {
        phone: "0909222324",
        fullName: "Loyalty test",
        verifiedAt: now,
        joinedAt: now,
        consentAt: now,
      },
    });
    const repo = createPrismaOrderRepository(db);
    await db.loyaltyTransaction.createMany({
      data: [
        {
          customerId: customer.id,
          type: "EARN",
          points: 50,
          expiresAt: new Date(now.getTime() - 1),
        },
        {
          customerId: customer.id,
          type: "EARN",
          points: 20,
          expiresAt: new Date(now.getTime() + 86400000),
        },
        { customerId: customer.id, type: "EARN", points: 5 },
      ],
    });
    expect(await repo.pointsBalance(customer.id, now)).toBe(25);
    expect(await repo.pointsBalance(customer.id, new Date(now.getTime() + 2 * 86400000))).toBe(5);
  });
});

describe("notification worker", () => {
  it("uses auto-accept only after a prepaid order is paid", async () => {
    const variant = await db.productVariant.findUniqueOrThrow({ where: { sku: "TS01-M" } });
    const lines = [{ variantId: variant.id, quantity: 1, options: [] }];
    const quote = await request(app)
      .post(api("/orders/quote"))
      .set(browser)
      .send({ branchId, channel: "ONLINE", lines })
      .expect(200);
    const order = await request(app)
      .post(api("/orders"))
      .set(browser)
      .set("Idempotency-Key", randomUUID())
      .send({
        branchId,
        lines,
        recipient: { name: "Khách thử", phone: "0909222323", address: "12 Nguyễn Huệ, TP HCM" },
        paymentMethod: "BANK_TRANSFER",
        expectedTotalVnd: quote.body.data.totalVnd,
      })
      .expect(201);
    expect(order.body.data.status).toBe("AWAITING_PAYMENT");
    const orderId = z.uuid().parse(order.body.data.id);
    const payment = await request(app)
      .post(api(`/orders/${orderId}/payments`))
      .set(browser)
      .set("X-Order-Token", z.string().parse(order.body.data.paymentAccessToken))
      .set("Idempotency-Key", randomUUID())
      .send({ method: "BANK_TRANSFER" })
      .expect(201);
    const checkout = new URL(z.string().parse(payment.body.data.checkoutUrl));
    await request(app)
      .post(api(`/payments/${z.uuid().parse(payment.body.data.id)}/mock`))
      .set({ ...browser, Origin: "http://localhost:3000" })
      .send({ token: checkout.hash.slice(1), outcome: "SUCCEEDED" })
      .expect(200);
    expect(await db.order.findUniqueOrThrow({ where: { id: orderId } })).toMatchObject({
      status: "CONFIRMED",
      paymentStatus: "PAID",
      confirmDueAt: null,
      confirmedAt: now,
    });
  });
  it("applies the opening cash policy and configured loyalty rate and expiry to completed orders", async () => {
    await request(app)
      .post(api("/cash-shifts/open"))
      .set(auth.manager)
      .send({ terminalId })
      .expect(422);
    await request(app)
      .put(api("/settings/sales"))
      .set(auth.admin)
      .send({
        lockVersion: 1,
        value: salesSettings.parse({
          onlineAcceptance: "auto",
          requireCashDeclaration: false,
          loyaltySpendPerPointVnd: 20000,
          loyaltyRetention: "endyear",
        }),
        reason: "Cho phép mở ca không khai báo quỹ",
      })
      .expect(200);
    const opened = await request(app)
      .post(api("/cash-shifts/open"))
      .set(auth.manager)
      .send({ terminalId })
      .expect(201);
    expect(opened.body.data.openingCashVnd).toBe(0);
    const customer = await db.customer.create({
      data: {
        phone: "0909222325",
        fullName: "Member policy test",
        verifiedAt: now,
        joinedAt: now,
        consentAt: now,
      },
    });
    const variant = await db.productVariant.findUniqueOrThrow({ where: { sku: "TS01-M" } });
    const lines = [{ variantId: variant.id, quantity: 3, options: [] }];
    const quote = await request(app)
      .post(api("/orders/quote"))
      .set(auth.pos)
      .send({ branchId, channel: "COUNTER", lines, customerPhone: customer.phone })
      .expect(200);
    const placed = await request(app)
      .post(api("/pos/orders"))
      .set(auth.pos)
      .set("Idempotency-Key", randomUUID())
      .send({
        terminalId,
        channel: "COUNTER",
        lines,
        customerPhone: customer.phone,
        expectedTotalVnd: quote.body.data.totalVnd,
        payment: { method: "CASH", tenderedVnd: 1000000 },
      })
      .expect(201);
    const orderId = z.uuid().parse(placed.body.data.id);
    for (const [action, expectedStatus] of [
      ["START", "CONFIRMED"],
      ["READY", "PREPARING"],
      ["COMPLETE", "READY"],
    ]) {
      await request(app)
        .post(api(`/orders/${orderId}/progress`))
        .set(auth.pos)
        .send({ action, expectedStatus })
        .expect(200);
    }
    const earned = await db.loyaltyTransaction.findFirstOrThrow({
      where: { orderId, type: "EARN" },
    });
    expect(earned.points).toBe(Math.floor(z.number().parse(placed.body.data.totalVnd) / 20000));
    const localYear = new Date(now.getTime() + 7 * 3600000).getUTCFullYear();
    expect(earned.expiresAt?.toISOString()).toBe(
      new Date(Date.UTC(localYear + 1, 0, 1) - 7 * 3600000).toISOString(),
    );
    const payment = await db.payment.findFirstOrThrow({ where: { orderId, status: "SUCCEEDED" } });
    await request(app)
      .post(api(`/payments/${payment.id}/refunds`))
      .set(auth.manager)
      .set("Idempotency-Key", randomUUID())
      .send({
        amountVnd: payment.amountVnd,
        reason: "Hoàn lại đơn kiểm thử",
        shiftId: z.uuid().parse(opened.body.data.id),
      })
      .expect(201);
    const reversal = await db.loyaltyTransaction.findFirstOrThrow({
      where: { orderId, type: "REVOKE" },
    });
    expect(reversal.expiresAt).toEqual(earned.expiresAt);
    const repo = createPrismaOrderRepository(db);
    expect(await repo.pointsBalance(customer.id, now)).toBe(0);
    expect(await repo.pointsBalance(customer.id, new Date(Date.UTC(localYear + 2, 0, 1)))).toBe(0);
  });
  it("alerts on pending online orders, prepared batches and sustained estimated losses", async () => {
    const pending = await db.order.findFirstOrThrow({
      where: { branchId, status: "PENDING_CONFIRMATION" },
    });
    await db.order.update({
      where: { id: pending.id },
      data: { createdAt: new Date(now.getTime() - 4 * 60000) },
    });
    const unit = await db.unit.findUniqueOrThrow({ where: { code: "g" } });
    const item = await db.inventoryItem.create({
      data: {
        code: "SO-PREPARED",
        name: "SO cooked batch",
        nameKey: "so cooked batch",
        baseUnitId: unit.id,
        kind: "PREPARED",
        group: "PREPARED",
      },
    });
    const recipe = await db.recipe.create({
      data: {
        code: "SO-PREP",
        targetType: "INVENTORY_ITEM",
        outputItemId: item.id,
        versionNo: 1,
        yieldQuantity: 10,
        changeReason: "Recipe fixture",
        createdById: ids.admin,
      },
    });
    const lot = await db.inventoryLot.create({
      data: {
        code: "SO-PREP-LOT",
        inventoryItemId: item.id,
        warehouseId,
        quantity: 2,
        unitCost: 1,
        quality: "PASS",
      },
    });
    const batch = await db.inventoryBatch.create({
      data: {
        code: "SO-PREP-BATCH",
        warehouseId,
        recipeId: recipe.id,
        recipeSnapshot: {},
        shift: "Morning",
        plannedQuantity: 10,
        actualQuantity: 10,
        wasteQuantity: 0,
        status: "COMPLETED",
        quality: "PASS",
        operatorId: ids.warehouse,
        approverId: ids.admin,
        completedAt: new Date(now.getTime() - 5 * 3600000),
        outputLotId: lot.id,
      },
    });
    const month = businessDate(now).slice(0, 7);
    const [year, monthNumber] = month.split("-").map(Number) as [number, number];
    for (let offset = 1; offset <= 3; offset++) {
      await db.expense.create({
        data: {
          code: `SO-LOSS-${offset}`,
          branchId,
          category: "RENT",
          amountVnd: 10000000,
          expenseDate: new Date(Date.UTC(year, monthNumber - 1 - offset, 1)),
          description: "Monthly loss fixture",
          status: "APPROVED",
          createdById: ids.manager,
          reviewedById: ids.admin,
          reviewedAt: now,
        },
      });
    }
    await container.operationsService.generateAlerts();
    expect(
      await db.staffNotification.count({
        where: { userId: ids.pos, eventKey: `online:${pending.id}:unconfirmed` },
      }),
    ).toBe(1);
    expect(
      await db.staffNotification.count({
        where: { userId: ids.warehouse, eventKey: `batch:${batch.id}:overdue` },
      }),
    ).toBe(1);
    expect(
      await db.staffNotification.count({
        where: { userId: ids.admin, eventKey: `finance:${branchId}:${month}` },
      }),
    ).toBe(1);
    expect(
      await db.staffNotification.count({
        where: { userId: ids.manager, eventKey: `finance:${branchId}:${month}` },
      }),
    ).toBe(0);
    // Current permissions are also applied to old persisted messages.
    await createPrismaOperationsRepository(db).notify(
      ids.pos,
      {
        eventKey: "finance:historical",
        category: "system",
        title: "Restricted finance",
        message: "Old admin message",
        path: "/reports/profit-loss",
        tone: "danger",
        branchId,
        warehouseId: null,
      },
      now,
    );
    const inbox = await request(app)
      .get(api("/notifications"))
      .set(auth.pos)
      .query({ category: "system" })
      .expect(200);
    expect(inbox.body.data).toEqual([]);
  });
  it("generates real inventory alerts once per stage, respects audience and alert mutes", async () => {
    const unit = await db.unit.findUniqueOrThrow({ where: { code: "g" } });
    const item = await db.inventoryItem.create({
      data: {
        code: "SO-LOW",
        name: "Staff ops low stock",
        nameKey: "staff ops low stock",
        group: "TEA",
        kind: "RAW",
        baseUnitId: unit.id,
        minimum: 20,
      },
    });
    const expiryDate = new Date(
      `${businessDate(new Date(now.getTime() + 5 * 86400000))}T00:00:00Z`,
    );
    const lot = await db.inventoryLot.create({
      data: {
        code: "SO-LOT",
        inventoryItemId: item.id,
        warehouseId,
        quantity: 5,
        unitCost: 1,
        quality: "PASS",
        expiryDate,
      },
    });
    await container.operationsService.generateAlerts();
    await container.operationsService.generateAlerts();
    const eventKey = `expiry:${lot.id}:warning`;
    expect(await db.staffNotification.count({ where: { userId: ids.warehouse, eventKey } })).toBe(
      1,
    );
    expect(await db.staffNotification.count({ where: { userId: ids.pos, eventKey } })).toBe(0);
    expect(
      await db.staffNotification.count({ where: { userId: ids.otherManager, eventKey } }),
    ).toBe(0);
    expect(await db.staffNotification.count({ where: { userId: ids.manager, eventKey } })).toBe(1);
    const stockKey = `stock:${warehouseId}:${item.id}:${businessDate(now)}`;
    expect(
      await db.staffNotification.count({ where: { userId: ids.warehouse, eventKey: stockKey } }),
    ).toBe(1);
    const archived = await db.staffNotification.findUniqueOrThrow({
      where: { userId_eventKey: { userId: ids.warehouse, eventKey } },
    });
    await db.staffNotification.update({
      where: { id: archived.id },
      data: { readAt: now, archivedAt: now },
    });
    await container.operationsService.generateAlerts();
    expect(await db.staffNotification.count({ where: { userId: ids.warehouse, eventKey } })).toBe(
      1,
    );
    const repo = createPrismaOperationsRepository(db);
    await repo.saveSettings(
      "notifications",
      null,
      notificationSettings.parse({ lowStock: false, expiringLots: false }),
      ids.admin,
    );
    await db.inventoryLot.update({
      where: { id: lot.id },
      data: {
        expiryDate: new Date(`${businessDate(new Date(now.getTime() + 86400000))}T00:00:00Z`),
      },
    });
    await container.operationsService.generateAlerts();
    expect(
      await db.staffNotification.count({
        where: { userId: ids.warehouse, eventKey: `expiry:${lot.id}:48h` },
      }),
    ).toBe(0);
    await repo.saveSettings("notifications", 0, notificationSettings.parse({}), ids.admin);
    await container.operationsService.generateAlerts();
    expect(
      await db.staffNotification.count({
        where: { userId: ids.warehouse, eventKey: `expiry:${lot.id}:48h` },
      }),
    ).toBe(1);
    await db.inventoryThresholdMute.create({
      data: {
        warehouseId,
        inventoryItemId: item.id,
        scopeKey: warehouseId,
        reason: "Tạm tắt cảnh báo",
        updatedBy: ids.admin,
      },
    });
    const candidates = await inventoryAlertCandidates(db, new Date(now.getTime() + 86400000));
    expect(
      candidates.some((row) => row.eventKey.startsWith(`stock:${warehouseId}:${item.id}:`)),
    ).toBe(false);
  });
});
