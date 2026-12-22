import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import pino from "pino";
import { createApp } from "../../src/app.js";
import { createContainer } from "../../src/bootstrap/container.js";
import { loadConfig } from "../../src/config/env.js";
import { createPrismaClient } from "../../src/shared/infrastructure/database/prisma-client.js";
import { createAuthService } from "../../src/modules/auth-users/index.js";
import { createPrismaAuthRepository } from "../../src/modules/auth-users/infrastructure/prisma-auth.repository.js";
import type { CreateStaffInput } from "../../src/modules/auth-users/domain/identity.js";

const runtimeUrl = process.env.TEST_DATABASE_URL;
const adminUrl = process.env.TEST_ADMIN_DATABASE_URL;
if (!runtimeUrl || !adminUrl)
  throw new Error("Run npm run test:integration with an isolated database.");
const runtime = createPrismaClient(runtimeUrl, 10);
const db = createPrismaClient(adminUrl);
const headers = { Origin: "http://localhost:1800", "X-Requested-With": "MilktyWay" };
const password = "Staff-account-test-2026!";
let app: ReturnType<typeof createApp>;
let container: Awaited<ReturnType<typeof createContainer>>;
let adminHeaders: typeof headers & { Authorization: string };
let branchOne: string;
let branchTwo: string;
let warehouseOne: string;
let warehouseTwo: string;
let centralWarehouse: string;
let terminalOne: string;
let terminalTwo: string;

function draft(overrides: Partial<CreateStaffInput> = {}): CreateStaffInput {
  const suffix = randomUUID();
  return {
    employeeCode: `NEW-${suffix}`,
    fullName: "Nhân viên mới",
    email: `${suffix}@example.test`,
    phone: "0901234567",
    password,
    role: "POS_STAFF",
    branchId: branchOne,
    warehouseId: null,
    terminalId: null,
    reason: "Tạo tài khoản kiểm thử",
    ...overrides,
  };
}
async function login(email: string, initialPassword = password) {
  const response = await request(app)
    .post("/api/v1/auth/login")
    .set(headers)
    .send({ email, password: initialPassword })
    .expect(200);
  const token: unknown = response.body.data.accessToken;
  if (typeof token !== "string") throw new Error("Expected access token.");
  return { ...headers, Authorization: `Bearer ${token}` };
}
async function createManager() {
  const input = draft({ role: "BRANCH_MANAGER" });
  const response = await request(app)
    .post("/api/v1/users")
    .set(adminHeaders)
    .send(input)
    .expect(201);
  return { id: response.body.data.id as string, input, auth: await login(input.email) };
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
    promotionService: container.promotionService, reportServices: container.reportServices,
    operationsService: container.operationsService, inventoryService: container.inventoryService, paymentService: container.paymentService,
    logger: pino({ enabled: false }),
    ready: async () => {},
  });
  const suffix = randomUUID().slice(0, 8);
  branchOne = (
    await db.branch.create({ data: { code: `NEW-A-${suffix}`, name: "Chi nhánh tạo tài khoản A" } })
  ).id;
  branchTwo = (
    await db.branch.create({ data: { code: `NEW-B-${suffix}`, name: "Chi nhánh tạo tài khoản B" } })
  ).id;
  warehouseOne = (
    await db.warehouse.create({
      data: { code: `NEW-WA-${suffix}`, name: "Kho A", branchId: branchOne },
    })
  ).id;
  warehouseTwo = (
    await db.warehouse.create({
      data: { code: `NEW-WB-${suffix}`, name: "Kho B", branchId: branchTwo },
    })
  ).id;
  centralWarehouse = (
    await db.warehouse.create({ data: { code: `NEW-C-${suffix}`, name: "Kho tổng" } })
  ).id;
  terminalOne = (await db.posTerminal.create({ data: { code: "POS-01", branchId: branchOne } })).id;
  terminalTwo = (await db.posTerminal.create({ data: { code: "POS-01", branchId: branchTwo } })).id;
  await db.rateLimitBucket.deleteMany();
  adminHeaders = await login("admin@example.test", "Test-password-2026!");
});
afterAll(async () => {
  await runtime.$disconnect();
  await db.$disconnect();
});

describe("ADMIN -> branch manager -> operational staff creation", () => {
  it("creates a working manager login, then lets the manager create branch POS and warehouse staff", async () => {
    const manager = await createManager();
    const me = await request(app).get("/api/v1/auth/me").set(manager.auth).expect(200);
    expect(me.body.data).toMatchObject({
      role: "BRANCH_MANAGER",
      scopes: [{ kind: "BRANCH", branchIds: [branchOne] }],
    });
    expect(me.body.data.permissions).toContain("users.create");
    const adminOptions = await request(app)
      .get("/api/v1/users/creation-options")
      .set(adminHeaders)
      .expect(200);
    expect(adminOptions.body.data.roles).toContain("BRANCH_MANAGER");
    expect(adminOptions.body.data.warehouses).toContainEqual(
      expect.objectContaining({ id: centralWarehouse, branchId: null }),
    );
    const options = await request(app)
      .get("/api/v1/users/creation-options")
      .set(manager.auth)
      .expect(200);
    expect(options.body.data.roles).toEqual(["POS_STAFF", "INVENTORY_STAFF"]);
    expect(options.body.data.branches.map((branch: { id: string }) => branch.id)).toEqual([
      branchOne,
    ]);
    expect(options.body.data.warehouses.map((warehouse: { id: string }) => warehouse.id)).toEqual([
      warehouseOne,
    ]);
    expect(options.body.data.terminals.map((terminal: { id: string }) => terminal.id)).toEqual([
      terminalOne,
    ]);
    for (const input of [
      draft({ terminalId: terminalOne }),
      draft({ role: "INVENTORY_STAFF", warehouseId: warehouseOne }),
    ]) {
      const response = await request(app)
        .post("/api/v1/users")
        .set(manager.auth)
        .send(input)
        .expect(201);
      expect(response.headers["set-cookie"]).toBeUndefined();
      expect(response.body.data).not.toHaveProperty("accessToken");
      expect(response.body.data).toMatchObject({
        role: input.role,
        status: "ACTIVE",
        phone: input.phone,
        assignments: [
          expect.objectContaining({
            branchId: branchOne,
            warehouseId: input.warehouseId,
            terminalId: input.terminalId,
          }),
        ],
      });
      const auth = await login(input.email);
      await request(app).get("/api/v1/auth/me").set(auth).expect(200);
      const stored = await db.user.findUniqueOrThrow({ where: { email: input.email } });
      expect(stored.passwordHash).not.toBe(password);
      expect(await container.passwords.verify(stored.passwordHash, password)).toBe(true);
      const audit = await db.auditLog.findFirstOrThrow({
        where: { targetId: stored.id, action: "USER_CREATED" },
      });
      expect(audit.actorId).toBe(manager.id);
      expect(JSON.stringify({ response: response.body, audit })).not.toMatch(
        /passwordHash|password_hash/,
      );
      expect(JSON.stringify({ response: response.body, audit })).not.toContain(password);
    }
    const other = draft({ branchId: branchTwo });
    await request(app).post("/api/v1/users").set(adminHeaders).send(other).expect(201);
    const list = await request(app).get("/api/v1/users?pageSize=100").set(manager.auth).expect(200);
    expect(list.body.data.some((item: { email: string }) => item.email === other.email)).toBe(
      false,
    );
    expect(
      list.body.data.every((item: { role: string }) =>
        ["POS_STAFF", "INVENTORY_STAFF"].includes(item.role),
      ),
    ).toBe(true);
  });

  it("keeps ADMIN internal, including rejecting elevation through the access endpoint", async () => {
    await request(app)
      .post("/api/v1/users")
      .set(adminHeaders)
      .send({ ...draft(), role: "ADMIN" })
      .expect(422);
    const input = draft();
    const created = await request(app)
      .post("/api/v1/users")
      .set(adminHeaders)
      .send(input)
      .expect(201);
    await request(app)
      .patch(`/api/v1/users/${created.body.data.id}/access`)
      .set(adminHeaders)
      .send({ role: "ADMIN", reason: "Bypass creation restriction" })
      .expect(403);
    expect((await db.user.findUniqueOrThrow({ where: { email: input.email } })).role).toBe(
      "POS_STAFF",
    );
  });

  it("rejects managers creating peers, cross-branch users, or central-warehouse staff", async () => {
    const manager = await createManager();
    for (const patch of [
      { role: "BRANCH_MANAGER" as const },
      { branchId: branchTwo },
      { branchId: null },
      { role: "INVENTORY_STAFF" as const, branchId: null, warehouseId: centralWarehouse },
    ]) {
      const input = draft(patch);
      await request(app).post("/api/v1/users").set(manager.auth).send(input).expect(403);
      expect(await db.user.count({ where: { email: input.email } })).toBe(0);
    }
    for (const patch of [
      { terminalId: terminalTwo },
      { role: "INVENTORY_STAFF" as const, warehouseId: warehouseTwo },
    ]) {
      await request(app).post("/api/v1/users").set(manager.auth).send(draft(patch)).expect(422);
    }
  });

  it("lets ADMIN assign central inventory staff but requires valid role-specific locations", async () => {
    const central = draft({
      role: "INVENTORY_STAFF",
      branchId: null,
      warehouseId: centralWarehouse,
    });
    const response = await request(app)
      .post("/api/v1/users")
      .set(adminHeaders)
      .send(central)
      .expect(201);
    expect(response.body.data.scopes).toEqual([
      { kind: "WAREHOUSE", warehouseIds: [centralWarehouse] },
    ]);
    for (const patch of [
      { role: "BRANCH_MANAGER" as const, terminalId: terminalOne },
      { role: "BRANCH_MANAGER" as const, branchId: null },
      { warehouseId: warehouseOne },
      { role: "INVENTORY_STAFF" as const },
      { role: "INVENTORY_STAFF" as const, warehouseId: warehouseOne, terminalId: terminalOne },
    ])
      await request(app).post("/api/v1/users").set(adminHeaders).send(draft(patch)).expect(403);
    for (const patch of [{ branchId: randomUUID() }, { terminalId: randomUUID() }])
      await request(app).post("/api/v1/users").set(adminHeaders).send(draft(patch)).expect(422);
    await db.branch.update({ where: { id: branchTwo }, data: { isActive: false } });
    try {
      await request(app)
        .post("/api/v1/users")
        .set(adminHeaders)
        .send(draft({ branchId: branchTwo }))
        .expect(422);
    } finally {
      await db.branch.update({ where: { id: branchTwo }, data: { isActive: true } });
    }
  });

  it("rejects guest/POS/inventory creation and untrusted writes", async () => {
    await request(app).post("/api/v1/users").set(headers).send(draft()).expect(401);
    await request(app).get("/api/v1/users/creation-options").expect(401);
    for (const email of ["pos1@example.test", "warehouse@example.test"]) {
      const auth = await login(email, "Test-password-2026!");
      await request(app).post("/api/v1/users").set(auth).send(draft()).expect(403);
      await request(app).get("/api/v1/users/creation-options").set(auth).expect(403);
    }
    await request(app)
      .post("/api/v1/users")
      .set({ Authorization: adminHeaders.Authorization })
      .send(draft())
      .expect(403);
    await request(app)
      .post("/api/v1/users")
      .set({ ...adminHeaders, Origin: "https://evil.example" })
      .send(draft())
      .expect(403);
  });

  it("normalizes identifiers, rejects duplicate creates without resetting accounts, and validates the form", async () => {
    const input = draft();
    const responses = await Promise.all(
      [1, 2].map(() => request(app).post("/api/v1/users").set(adminHeaders).send(input)),
    );
    expect(responses.map((response) => response.status).sort()).toEqual([201, 409]);
    const stored = await db.user.findUniqueOrThrow({ where: { email: input.email } });
    expect(stored.employeeCode).toBe(input.employeeCode.toUpperCase());
    expect(await db.staffAssignment.count({ where: { userId: stored.id } })).toBe(1);
    expect(
      await db.auditLog.count({ where: { targetId: stored.id, action: "USER_CREATED" } }),
    ).toBe(1);
    await request(app)
      .post("/api/v1/users")
      .set(adminHeaders)
      .send(
        draft({
          email: ` ${input.email.toUpperCase()} `,
          password: "Another-valid-password-2026!",
        }),
      )
      .expect(409);
    await request(app)
      .post("/api/v1/users")
      .set(adminHeaders)
      .send(draft({ employeeCode: stored.employeeCode.toLowerCase() }))
      .expect(409);
    expect((await db.user.findUniqueOrThrow({ where: { id: stored.id } })).passwordHash).toBe(
      stored.passwordHash,
    );
    for (const patch of [
      { password: "short" },
      { password: "" },
      { phone: "not-phone" },
      { role: "manager" },
      { employeeCode: "" },
      { status: "ACTIVE" },
      { passwordHash: "injected" },
    ]) {
      const response = await request(app)
        .post("/api/v1/users")
        .set(adminHeaders)
        .send({ ...draft(), ...patch })
        .expect(422);
      expect(JSON.stringify(response.body)).not.toContain("injected");
    }
  });

  it("rolls back both user and assignment if the audit write fails", async () => {
    const context = await container.service.authenticate(adminHeaders.Authorization.slice(7));
    const service = createAuthService({
      repository: container.repository,
      passwords: container.passwords,
      tokens: container.tokens,
      settings: {
        accessTtlSeconds: 900,
        sessionTtlSeconds: 604800,
        rememberSessionTtlSeconds: 2592000,
        idleTtlSeconds: 86400,
      },
      clock: () => new Date(),
      otp: { deliver: async () => {} },
      unitOfWork: {
        run: (work) =>
          runtime.$transaction((tx) =>
            work({
              ...createPrismaAuthRepository(tx),
              audit: async () => {
                throw new Error("Audit unavailable");
              },
            }),
          ),
      },
    });
    const input = draft();
    const assignmentsBefore = await db.staffAssignment.count({ where: { branchId: branchOne } });
    await expect(service.createStaff(context, input)).rejects.toThrow("Audit unavailable");
    expect(await db.user.count({ where: { email: input.email } })).toBe(0);
    expect(await db.staffAssignment.count({ where: { branchId: branchOne } })).toBe(
      assignmentsBefore,
    );
  });

  it("rechecks manager access after hashing and refuses a session revoked during creation", async () => {
    const manager = await createManager();
    const context = await container.service.authenticate(manager.auth.Authorization.slice(7));
    const service = createAuthService({
      repository: container.repository,
      unitOfWork: container.unitOfWork,
      passwords: {
        ...container.passwords,
        hash: async (value) => {
          const digest = await container.passwords.hash(value);
          await db.authSession.update({
            where: { id: context.sessionId },
            data: { revokedAt: new Date() },
          });
          return digest;
        },
      },
      tokens: container.tokens,
      settings: {
        accessTtlSeconds: 900,
        sessionTtlSeconds: 604800,
        rememberSessionTtlSeconds: 2592000,
        idleTtlSeconds: 86400,
      },
      clock: () => new Date(),
      otp: { deliver: async () => {} },
    });
    const input = draft();
    await expect(service.createStaff(context, input)).rejects.toMatchObject({ status: 401 });
    expect(await db.user.count({ where: { email: input.email } })).toBe(0);
  });
});
