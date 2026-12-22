import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import pino from "pino";
import { createApp } from "../../src/app.js";
import { createContainer } from "../../src/bootstrap/container.js";
import { loadConfig } from "../../src/config/env.js";
import { createPrismaClient } from "../../src/shared/infrastructure/database/prisma-client.js";
import { createInventoryService } from "../../src/modules/inventory/index.js";
import { createPrismaInventoryUnitOfWork } from "../../src/modules/inventory/infrastructure/prisma-inventory.repository.js";

const runtimeUrl = process.env.TEST_DATABASE_URL;
const adminUrl = process.env.TEST_ADMIN_DATABASE_URL;
if (!runtimeUrl || !adminUrl)
  throw new Error("Run npm run test:integration for an isolated PostgreSQL instance.");
const runtime = createPrismaClient(runtimeUrl, 10);
const db = createPrismaClient(adminUrl);
const headers = { Origin: "http://localhost:1800", "X-Requested-With": "MilktyWay" };
const prefix = "/api/v1/inventory";
let app: ReturnType<typeof createApp>;
let container: Awaited<ReturnType<typeof createContainer>>;
let unitId: string;

async function login(email = "admin@example.test") {
  const response = await request(app)
    .post("/api/v1/auth/login")
    .set(headers)
    .send({ email, password: "Test-password-2026!" })
    .expect(200);
  const token: unknown = response.body.data.accessToken;
  if (typeof token !== "string") throw new Error("Missing access token.");
  return { ...headers, Authorization: `Bearer ${token}` };
}

function draft(overrides: Record<string, unknown> = {}) {
  const code = `IN-${randomUUID()}`;
  return {
    code,
    name: `Nguyên liệu ${code}`,
    group: "DAIRY",
    baseUnitId: unitId,
    minimum: "12.125",
    storage: "Khô, thoáng",
    shelfLifeDays: 365,
    ...overrides,
  };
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
  unitId = (await db.unit.findUniqueOrThrow({ where: { code: "g" } })).id;
  await db.rateLimitBucket.deleteMany();
});

afterAll(async () => {
  await runtime.$disconnect();
  await db.$disconnect();
});

describe("inventory definitions aligned with FE", () => {
  it("migrates existing Vietnamese definitions without replacing recipe references", async () => {
    const client = new Client({ connectionString: adminUrl });
    const schemaName = `in_migration_${randomUUID().replaceAll("-", "")}`;
    const itemId = randomUUID();
    await client.connect();
    try {
      await client.query("BEGIN");
      await client.query(`CREATE SCHEMA "${schemaName}"`);
      await client.query(`SET LOCAL search_path TO "${schemaName}"`);
      await client.query(`
        CREATE TYPE inventory_item_kind AS ENUM ('RAW', 'PREPARED', 'PACKAGING');
        CREATE TABLE inventory_items (inventory_item_id uuid PRIMARY KEY, code text UNIQUE,
          name text, kind inventory_item_kind);
        CREATE TABLE recipe_references (inventory_item_id uuid REFERENCES inventory_items);
      `);
      await client.query("INSERT INTO inventory_items VALUES ($1, 'NL-001', $2, 'RAW')", [
        itemId,
        "TRÀ ĐEN ASSAM".normalize("NFD"),
      ]);
      await client.query("INSERT INTO recipe_references VALUES ($1)", [itemId]);
      const migration = await readFile(
        new URL(
          "../../prisma/migrations/202612040001_inventory_reference_data/migration.sql",
          import.meta.url,
        ),
        "utf8",
      );
      await client.query(migration);
      const result = await client.query(
        "SELECT i.*, r.inventory_item_id AS recipe_item_id FROM inventory_items i JOIN recipe_references r USING (inventory_item_id)",
      );
      expect(result.rows[0]).toMatchObject({
        inventory_item_id: itemId,
        recipe_item_id: itemId,
        name_key: "trà đen assam",
        group: "TEA",
        minimum: "0.000",
        shelf_life_days: null,
        lock_version: 0,
      });
    } finally {
      await client.query("ROLLBACK");
      await client.end();
    }
  });

  it("requires staff inventory access for reads and ADMIN for global definitions", async () => {
    await request(app).get(`${prefix}/items`).expect(401);
    const pos = await login("pos1@example.test");
    await request(app).get(`${prefix}/items`).set(pos).expect(403);
    for (const email of ["manager1@example.test", "warehouse@example.test"]) {
      const auth = await login(email);
      await request(app).get(`${prefix}/units`).set(auth).expect(200);
      await request(app).get(`${prefix}/items`).set(auth).expect(200);
      await request(app).post(`${prefix}/items`).set(auth).send(draft()).expect(403);
      await request(app)
        .patch(`${prefix}/items/${randomUUID()}`)
        .set(auth)
        .send({ lockVersion: 0, minimum: "1" })
        .expect(403);
    }
  });

  it("preserves existing catalog references and searches/paginates metadata without inventing stock", async () => {
    const auth = await login();
    const recipeItem = await db.recipeItem.findFirstOrThrow();
    const original = await db.inventoryItem.findUniqueOrThrow({
      where: { id: recipeItem.inventoryItemId },
    });
    const response = await request(app)
      .get(`${prefix}/items?q=${encodeURIComponent(original.code.toLowerCase())}&pageSize=1`)
      .set(auth)
      .expect(200);
    expect(response.body.meta).toEqual({ page: 1, pageSize: 1, total: 1 });
    expect(response.body.data[0]).toMatchObject({
      id: original.id,
      baseUnitId: original.baseUnitId,
      minimum: "0.000",
    });
    expect(response.body.data[0]).not.toHaveProperty("stock");
    expect(response.body.data[0]).not.toHaveProperty("availableQuantity");
    expect(response.body.data[0]).not.toHaveProperty("nameKey");
    const vietnameseSearch = await request(app)
      .get(`${prefix}/items?q=${encodeURIComponent("TRÀ ĐEN ASSAM")}`)
      .set(auth)
      .expect(200);
    expect(vietnameseSearch.body.data).toContainEqual(expect.objectContaining({ code: "NL-001" }));
    const units = await request(app).get(`${prefix}/units`).set(auth).expect(200);
    expect(units.body.data).toContainEqual(
      expect.objectContaining({ id: unitId, code: "g", dimension: "MASS" }),
    );
    const prepared = await request(app)
      .get(`${prefix}/items?group=PREPARED&kind=PREPARED&pageSize=100`)
      .set(auth)
      .expect(200);
    expect(prepared.body.meta.total).toBeGreaterThan(0);
    expect(
      prepared.body.data.every(
        (item: { group: string; kind: string }) =>
          item.group === "PREPARED" && item.kind === "PREPARED",
      ),
    ).toBe(true);
  });

  it("creates the FE fields, derives kind, and records actor/before/after atomically", async () => {
    const auth = await login();
    const input = draft({ code: ` in-${randomUUID()} `, name: ` Sữa ${randomUUID()} ` });
    const created = await request(app).post(`${prefix}/items`).set(auth).send(input).expect(201);
    expect(created.body.data).toMatchObject({
      code: input.code.trim().toUpperCase(),
      name: input.name.trim(),
      group: "DAIRY",
      kind: "RAW",
      dimension: "MASS",
      baseUnit: "g",
      minimum: "12.125",
      storage: "Khô, thoáng",
      shelfLifeDays: 365,
      lockVersion: 0,
    });
    const audit = await db.auditLog.findFirstOrThrow({
      where: { targetId: created.body.data.id, action: "IN_ITEM_CREATED" },
    });
    const actor = await db.user.findUniqueOrThrow({ where: { email: "admin@example.test" } });
    expect(audit.actorId).toBe(actor.id);
    expect(audit.details).toMatchObject({
      before: null,
      after: { minimum: "12.125", name: input.name.trim() },
    });
    const packaging = await request(app)
      .post(`${prefix}/items`)
      .set(auth)
      .send(draft({ group: "PACKAGING", shelfLifeDays: null }))
      .expect(201);
    expect(packaging.body.data.kind).toBe("PACKAGING");
    const prep = await request(app)
      .post(`${prefix}/items`)
      .set(auth)
      .send(draft({ group: "PREPARED" }))
      .expect(201);
    expect(prep.body.data.kind).toBe("PREPARED");
  });

  it("rejects concurrent duplicate codes and duplicate names ignoring case", async () => {
    const auth = await login();
    const input = draft();
    const results = await Promise.all(
      [1, 2].map(() => request(app).post(`${prefix}/items`).set(auth).send(input)),
    );
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    const duplicate = await request(app)
      .post(`${prefix}/items`)
      .set(auth)
      .send(draft({ name: input.name.toUpperCase() }))
      .expect(409);
    expect(duplicate.body.error.code).toBe("IN_ITEM_CONFLICT");
    await request(app)
      .post(`${prefix}/items`)
      .set(auth)
      .send(draft({ name: input.name.normalize("NFD") }))
      .expect(409);
    const stored = await db.inventoryItem.findUniqueOrThrow({
      where: { code: input.code.toUpperCase() },
    });
    expect(await db.auditLog.count({ where: { targetId: stored.id } })).toBe(1);
  });

  it("validates decimal precision, references, shelf life, and immutable catalog fields", async () => {
    const auth = await login();
    for (const minimum of ["-1", "1.0001", "1e3", "1000000000", 12]) {
      await request(app).post(`${prefix}/items`).set(auth).send(draft({ minimum })).expect(422);
    }
    for (const shelfLifeDays of [0, -1, 1.5]) {
      await request(app)
        .post(`${prefix}/items`)
        .set(auth)
        .send(draft({ shelfLifeDays }))
        .expect(422);
    }
    const missingUnit = await request(app)
      .post(`${prefix}/items`)
      .set(auth)
      .send(draft({ baseUnitId: randomUUID() }))
      .expect(422);
    expect(missingUnit.body.error.code).toBe("IN_UNIT_NOT_FOUND");
    await request(app)
      .post(`${prefix}/items`)
      .set(auth)
      .send(draft({ kind: "PREPARED" }))
      .expect(422);
    const created = await request(app).post(`${prefix}/items`).set(auth).send(draft()).expect(201);
    for (const patch of [
      { code: "NEW" },
      { baseUnitId: unitId },
      { kind: "PREPARED" },
      { isActive: false },
      {},
    ]) {
      await request(app)
        .patch(`${prefix}/items/${created.body.data.id}`)
        .set(auth)
        .send({ lockVersion: 0, ...patch })
        .expect(422);
    }
    await request(app).get(`${prefix}/items?includeInactive=1`).set(auth).expect(422);
    await request(app).get(`${prefix}/items?status=low`).set(auth).expect(422);
  });

  it("preserves omitted fields, clears nullable shelf life and prevents lost threshold updates", async () => {
    const auth = await login();
    const created = await request(app).post(`${prefix}/items`).set(auth).send(draft()).expect(201);
    const id: string = created.body.data.id;
    const updated = await request(app)
      .patch(`${prefix}/items/${id}`)
      .set(auth)
      .send({ lockVersion: 0, minimum: "0", shelfLifeDays: null })
      .expect(200);
    expect(updated.body.data).toMatchObject({
      minimum: "0.000",
      shelfLifeDays: null,
      storage: created.body.data.storage,
      baseUnitId: unitId,
      lockVersion: 1,
    });
    const concurrent = await Promise.all(
      ["3.001", "4.002"].map((minimum) =>
        request(app).patch(`${prefix}/items/${id}`).set(auth).send({ lockVersion: 1, minimum }),
      ),
    );
    expect(concurrent.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(concurrent.find((r) => r.status === 409)?.body.error.code).toBe("IN_VERSION_CONFLICT");
    expect(await db.auditLog.count({ where: { targetId: id, action: "IN_ITEM_UPDATED" } })).toBe(2);
    await request(app).get(`${prefix}/items/${randomUUID()}`).set(auth).expect(404);
    await request(app)
      .patch(`${prefix}/items/${randomUUID()}`)
      .set(auth)
      .send({ lockVersion: 0, minimum: "1" })
      .expect(404);
  });

  it("rolls back creation when its audit write fails", async () => {
    const actor = await db.user.findUniqueOrThrow({
      where: { email: "admin@example.test" },
      include: { assignments: true },
    });
    const uow = createPrismaInventoryUnitOfWork(runtime);
    const service = createInventoryService({
      identity: { me: async () => ({ kind: "STAFF", user: actor }) },
      unitOfWork: {
        run: (work) =>
          uow.run((repo) =>
            work({
              ...repo,
              audit: async () => {
                throw new Error("Audit unavailable");
              },
            }),
          ),
      },
    });
    const code = `IN-${randomUUID()}`;
    await expect(
      service.createItem(
        { sessionId: randomUUID(), subjectId: actor.id, kind: "STAFF" },
        {
          code,
          name: code,
          group: "TEA",
          baseUnitId: unitId,
          minimum: "0",
          storage: "",
          shelfLifeDays: null,
        },
      ),
    ).rejects.toThrow("Audit unavailable");
    expect(await db.inventoryItem.count({ where: { code } })).toBe(0);
  });

  it("enforces the trusted write boundary and database metadata invariants", async () => {
    const auth = await login();
    await request(app)
      .post(`${prefix}/items`)
      .set({ Authorization: auth.Authorization })
      .send(draft())
      .expect(403);
    await request(app)
      .post(`${prefix}/items`)
      .set({ ...auth, Origin: "https://untrusted.example" })
      .send(draft())
      .expect(403);
    const code = `IN-${randomUUID()}`;
    await expect(
      db.inventoryItem.create({
        data: {
          code,
          name: code,
          nameKey: code.toLowerCase(),
          kind: "RAW",
          baseUnitId: unitId,
          minimum: "-1",
        },
      }),
    ).rejects.toThrow();
    await expect(
      db.inventoryItem.create({
        data: {
          code,
          name: code,
          nameKey: code.toLowerCase(),
          kind: "RAW",
          group: "PREPARED",
          baseUnitId: unitId,
        },
      }),
    ).rejects.toThrow();
    const original = await db.inventoryItem.findUniqueOrThrow({ where: { code: "NL-001" } });
    await db.inventoryItem.update({ where: { id: original.id }, data: { isActive: false } });
    try {
      const activeOnly = await request(app).get(`${prefix}/items?q=NL-001`).set(auth).expect(200);
      expect(activeOnly.body.meta.total).toBe(0);
      const all = await request(app)
        .get(`${prefix}/items?q=NL-001&includeInactive=true`)
        .set(auth)
        .expect(200);
      expect(all.body.meta.total).toBe(1);
    } finally {
      await db.inventoryItem.update({ where: { id: original.id }, data: { isActive: true } });
    }
  });
});
