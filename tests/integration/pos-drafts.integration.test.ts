import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import pino from "pino";
import { randomUUID } from "node:crypto";
import { createApp } from "../../src/app.js";
import { loadConfig } from "../../src/config/env.js";
import { createContainer } from "../../src/bootstrap/container.js";
import { createPrismaClient } from "../../src/shared/infrastructure/database/prisma-client.js";

// POS-01–06 held carts, M01 selling one, M04 list totals, M03/M05 recipe actors and priority,
// RCP-01–03 substitutions (doc/modules/order/09-pos-drafts.md, doc/modules/catalog/08-…).
// Branch DRA and its users belong to this file.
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
  ACCESS_TOKEN_SECRET: "e".repeat(64),
  OTP_HMAC_SECRET: "f".repeat(64),
  OTP_PROVIDER: "development",
});

let now = new Date();
let app: ReturnType<typeof createApp>;
let branchId = "";
const terminal: Record<"q1" | "q2", string> = {} as never;
const as: Record<"posA" | "posB" | "mgr" | "admin", Record<string, string>> = {} as never;
const userId: Record<"posA" | "posB", string> = {} as never;
let tea = { id: "", price: 0 };
const api = (path: string) => `/api/v1${path}`;
const line = (quantity = 1, note = "") => ({ variantId: tea.id, quantity, options: [], note });

async function login(email: string) {
  const response = await request(app)
    .post(api("/auth/login"))
    .set(browser)
    .send({ email, password: PASSWORD })
    .expect(200);
  return { ...browser, Authorization: `Bearer ${response.body.data.accessToken as string}` };
}
const hold = (body: Record<string, unknown>, auth = as.posA, key?: string) =>
  request(app)
    .post(api("/pos/drafts"))
    .set({ ...auth, ...(key ? { "Idempotency-Key": key } : {}) })
    .send({ terminalId: terminal.q1, ...body });

beforeAll(async () => {
  const container = await createContainer(config, runtime, { clock: () => now });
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
  branchId = (await db.branch.create({ data: { code: "DRA", name: "Chi nhánh giỏ giữ" } })).id;
  terminal.q1 = (await db.posTerminal.create({ data: { branchId, code: "Q1" } })).id;
  terminal.q2 = (await db.posTerminal.create({ data: { branchId, code: "Q2" } })).id;
  const passwordHash = await container.passwords.hash(PASSWORD);
  const since = new Date(Date.now() - 86_400_000);
  for (const [key, code, role, terminalId] of [
    ["posA", "DR-POS-A", "POS_STAFF", terminal.q1],
    ["posB", "DR-POS-B", "POS_STAFF", terminal.q2],
    ["mgr", "DR-MGR", "BRANCH_MANAGER", null],
  ] as const) {
    const user = await db.user.create({
      data: {
        employeeCode: code,
        fullName: code,
        email: `${code.toLowerCase()}@example.test`,
        passwordHash,
        role,
        assignments: { create: { branchId, terminalId, startedAt: since } },
      },
    });
    if (key !== "mgr") userId[key] = user.id;
    as[key] = await login(`${code.toLowerCase()}@example.test`);
  }
  as.admin = await login("admin@example.test");
  for (const terminalId of [terminal.q1, terminal.q2])
    await request(app)
      .post(api("/cash-shifts/open"))
      .set(as.mgr)
      .send({ terminalId, openingCashVnd: 500_000 })
      .expect(201);
  const variant = await db.productVariant.findUniqueOrThrow({ where: { sku: "TS01-M" } });
  tea = { id: variant.id, price: 0 };
  const quote = await request(app)
    .post(api("/orders/quote"))
    .set(as.posA)
    .send({ branchId, channel: "COUNTER", lines: [line()] })
    .expect(200);
  tea.price = quote.body.data.subtotalVnd as number;
});

afterAll(async () => {
  await runtime.$disconnect();
  await db.$disconnect();
});

describe("POS-01–06 held carts", () => {
  let draftId = "";

  it("AT-DR-01 holds a cart once per request key and lists it for the counter", async () => {
    const key = randomUUID();
    const held = await hold(
      { label: "Bàn 3", customerPhone: "0911222333", lines: [line(2, "ít đá")] },
      as.posA,
      key,
    ).expect(201);
    expect(held.body.data).toMatchObject({
      code: "GH-DRA-0001",
      status: "HELD",
      label: "Bàn 3",
      cupCount: 2,
      subtotalVnd: tea.price * 2,
      heldBy: { id: userId.posA },
      terminal: { id: terminal.q1, code: "Q1" },
      lineCount: 1,
    });
    expect(held.body.data.lines[0]).toMatchObject({
      variantId: tea.id,
      quantity: 2,
      note: "ít đá",
      display: { sku: "TS01-M" },
    });
    draftId = held.body.data.id as string;
    const again = await hold({ lines: [line(5)] }, as.posA, key).expect(200);
    expect(again.body.data.id).toBe(draftId);

    const list = await request(app)
      .get(api(`/pos/drafts?terminalId=${terminal.q1}`))
      .set(as.posA)
      .expect(200);
    expect(list.body.meta.total).toBe(1);
    const productName = held.body.data.lines[0].display.productName as string;
    const byName = await request(app)
      .get(api(`/pos/drafts?q=${encodeURIComponent(productName.slice(0, 6))}`))
      .set(as.posB)
      .expect(200);
    expect(byName.body.data.map((d: { id: string }) => d.id)).toContain(draftId);
    expect(
      (await request(app).get(api("/pos/drafts?q=0911222")).set(as.mgr).expect(200)).body.meta
        .total,
    ).toBe(1);
    await request(app)
      .get(api(`/pos/drafts/${draftId}`))
      .set(as.mgr)
      .expect(200);
  });

  it("AT-DR-02 lets only the holder edit a held cart", async () => {
    const other = await request(app)
      .patch(api(`/pos/drafts/${draftId}`))
      .set(as.posB)
      .send({ lockVersion: 0, label: "Bàn 4" })
      .expect(409);
    expect(other.body.error.code).toBe("OR_DRAFT_NOT_OWNER");
    const edited = await request(app)
      .patch(api(`/pos/drafts/${draftId}`))
      .set(as.posA)
      .send({ lockVersion: 0, lines: [line(3, "ít đá")] })
      .expect(200);
    expect(edited.body.data).toMatchObject({ cupCount: 3, lockVersion: 1, label: "Bàn 3" });
    const stale = await request(app)
      .patch(api(`/pos/drafts/${draftId}`))
      .set(as.posA)
      .send({ lockVersion: 0, label: "x" })
      .expect(409);
    expect(stale.body.error).toMatchObject({
      code: "OR_VERSION_CONFLICT",
      details: { current: 1 },
    });
  });

  it("AT-DR-02b keeps the codes when the field is left out and clears them on []", async () => {
    const held = await hold({ promotionCodes: ["giam10"], lines: [line()] }).expect(201);
    const id = held.body.data.id as string;
    expect(held.body.data.promotionCodes).toEqual(["GIAM10"]);
    const kept = await request(app)
      .patch(api(`/pos/drafts/${id}`))
      .set(as.posA)
      .send({ lockVersion: 0, label: "Bàn 5" })
      .expect(200);
    expect(kept.body.data.promotionCodes).toEqual(["GIAM10"]);
    const cleared = await request(app)
      .patch(api(`/pos/drafts/${id}`))
      .set(as.posA)
      .send({ lockVersion: 1, promotionCodes: [] })
      .expect(200);
    expect(cleared.body.data.promotionCodes).toEqual([]);
    expect(
      (
        await request(app)
          .get(api(`/pos/drafts/${id}`))
          .set(as.posA)
          .expect(200)
      ).body.data.promotionCodes,
    ).toEqual([]);
    await db.posDraft.delete({ where: { id } });
  });

  it("AT-DR-03 claims a cart for one counter at a time and releases it on expiry", async () => {
    const resumed = await request(app)
      .post(api(`/pos/drafts/${draftId}/resume`))
      .set(as.posB)
      .send({ lockVersion: 1, terminalId: terminal.q2 })
      .expect(200);
    expect(resumed.body.data.draft).toMatchObject({
      status: "CLAIMED",
      claimedBy: { id: userId.posB },
      claimedTerminalId: terminal.q2,
      lockVersion: 2,
    });
    expect(resumed.body.data.quote).toMatchObject({ isValid: true, subtotalVnd: tea.price * 3 });
    const taken = await request(app)
      .post(api(`/pos/drafts/${draftId}/resume`))
      .set(as.posA)
      .send({ lockVersion: 2, terminalId: terminal.q1 })
      .expect(409);
    expect(taken.body.error).toMatchObject({
      code: "OR_DRAFT_CLAIMED",
      details: { claimedBy: { id: userId.posB } },
    });
    // After the 15-minute claim, the cart reads HELD again and A can take it back.
    now = new Date(now.getTime() + 16 * 60_000);
    // Access tokens live 15 minutes too: sign everyone in again at the new time.
    for (const [key, email] of [
      ["posA", "dr-pos-a@example.test"],
      ["posB", "dr-pos-b@example.test"],
      ["mgr", "dr-mgr@example.test"],
      ["admin", "admin@example.test"],
    ] as const)
      as[key] = await login(email);
    const back = await request(app)
      .get(api(`/pos/drafts/${draftId}`))
      .set(as.posA)
      .expect(200);
    expect(back.body.data).toMatchObject({ status: "HELD", claimedBy: null });
    await request(app)
      .post(api(`/pos/drafts/${draftId}/resume`))
      .set(as.posA)
      .send({ lockVersion: 2, terminalId: terminal.q1 })
      .expect(200);
  });

  it("AT-DR-04 sells the claimed cart exactly once (M01)", async () => {
    const key = randomUUID();
    const body = {
      draft: { id: draftId, lockVersion: 3 },
      terminalId: terminal.q1,
      channel: "COUNTER",
      lines: [line(3, "ít đá")],
      payment: { method: "CASH", tenderedVnd: tea.price * 3 },
      expectedTotalVnd: tea.price * 3,
    };
    // B no longer holds the claim: refused, and no order is written.
    const refused = await request(app)
      .post(api("/pos/orders"))
      .set({ ...as.posB, "Idempotency-Key": randomUUID() })
      .send({ ...body, terminalId: terminal.q2 })
      .expect(409);
    expect(refused.body.error.code).toBe("OR_DRAFT_CLAIMED");
    const sold = await request(app)
      .post(api("/pos/orders"))
      .set({ ...as.posA, "Idempotency-Key": key })
      .send(body)
      .expect(201);
    const retry = await request(app)
      .post(api("/pos/orders"))
      .set({ ...as.posA, "Idempotency-Key": key })
      .send(body)
      .expect(200);
    expect(retry.body.data.id).toBe(sold.body.data.id);
    const draft = (
      await request(app)
        .get(api(`/pos/drafts/${draftId}`))
        .set(as.posA)
        .expect(200)
    ).body.data;
    expect(draft).toMatchObject({ status: "CONVERTED", convertedOrderId: sold.body.data.id });
    expect(
      (
        await request(app)
          .post(api(`/pos/drafts/${draftId}/discard`))
          .set(as.posA)
          .send({ lockVersion: draft.lockVersion, reason: "x" })
          .expect(409)
      ).body.error.code,
    ).toBe("OR_DRAFT_CONVERTED");
    expect(await db.order.count({ where: { branchId } })).toBe(1);
  });

  it("AT-DR-05 discards by the holder or a manager, with an audit row", async () => {
    const mine = (await hold({ lines: [line()] }).expect(201)).body.data;
    const theirs = (await hold({ lines: [line()] }).expect(201)).body.data;
    const denied = await request(app)
      .post(api(`/pos/drafts/${mine.id}/discard`))
      .set(as.posB)
      .send({ lockVersion: 0, reason: "Khách bỏ về" })
      .expect(409);
    expect(denied.body.error.code).toBe("OR_DRAFT_NOT_OWNER");
    await request(app)
      .post(api(`/pos/drafts/${mine.id}/discard`))
      .set(as.posA)
      .send({ lockVersion: 0, reason: "Khách bỏ về" })
      .expect(200);
    const byManager = await request(app)
      .post(api(`/pos/drafts/${theirs.id}/discard`))
      .set(as.mgr)
      .send({ lockVersion: 0, reason: "Hết ca" })
      .expect(200);
    expect(byManager.body.data).toMatchObject({ status: "DISCARDED", discardReason: "Hết ca" });
    expect(
      await db.auditLog.count({ where: { targetId: mine.id, action: "POS_DRAFT_DISCARDED" } }),
    ).toBe(1);
    const active = await request(app)
      .get(api(`/pos/drafts?terminalId=${terminal.q1}`))
      .set(as.posA)
      .expect(200);
    expect(active.body.meta.total).toBe(0);
    const discarded = await request(app)
      .get(api("/pos/drafts?status=DISCARDED"))
      .set(as.posA)
      .expect(200);
    expect(discarded.body.meta.total).toBe(2);
  });
});

describe("M04 order list totals", () => {
  it("AT-DR-06 returns totals of the whole filter to staff who may read reports", async () => {
    const order = await db.order.findFirstOrThrow({ where: { branchId } });
    await db.order.update({
      where: { id: order.id },
      data: { status: "COMPLETED", completedAt: now },
    });
    const list = await request(app)
      .get(api(`/orders?branchId=${branchId}&pageSize=1`))
      .set(as.mgr)
      .expect(200);
    expect(list.body.meta.summary).toMatchObject({
      basis: "COMPLETED",
      completedOrderCount: 1,
      grossSalesVnd: tea.price * 3,
      refundedVnd: 0,
      netSalesVnd: tea.price * 3,
      cogsPercent: 40,
      cogsVnd: Math.round((tea.price * 3 * 40) / 100),
    });
    const pos = await request(app).get(api("/orders")).set(as.posA).expect(200);
    expect(pos.body.meta.summary).toBeUndefined();
  });
});

describe("M03/M05 recipes and RCP substitutions", () => {
  let aloe = { id: "", lockVersion: 0 };
  let substitute = "";
  let previewId = "";

  beforeAll(async () => {
    const recipe = await db.recipe.findUniqueOrThrow({ where: { code: "RC-ALOE-V1" } });
    aloe = { id: recipe.id, lockVersion: recipe.lockVersion };
    const source = await db.inventoryItem.findUniqueOrThrow({ where: { code: "NL-015" } });
    substitute = (
      await db.inventoryItem.create({
        data: {
          code: "NL-DR-ALOE",
          name: "Nha đam thay thế",
          nameKey: "nha dam thay the dr",
          kind: source.kind,
          baseUnitId: source.baseUnitId,
        },
      })
    ).id;
  });

  it("AT-DR-07 changes the priority of a live recipe without a new version", async () => {
    const updated = await request(app)
      .patch(api(`/catalog/recipes/${aloe.id}`))
      .set(as.admin)
      .send({ lockVersion: aloe.lockVersion, priority: 1 })
      .expect(200);
    expect(updated.body.data).toMatchObject({ status: "APPROVED", priority: 1 });
    expect(updated.body.data.actors.createdBy).toHaveProperty("fullName");
    aloe.lockVersion = updated.body.data.lockVersion as number;
    await request(app)
      .patch(api(`/catalog/recipes/${aloe.id}`))
      .set(as.admin)
      .send({ lockVersion: aloe.lockVersion, priority: 4 })
      .expect(422);
  });

  it("AT-DR-08 previews a substitution and reports recipes that cannot take it", async () => {
    const tea = await db.recipe.findUniqueOrThrow({ where: { code: "RC-TS01-M-V1" } });
    const from = await db.inventoryItem.findUniqueOrThrow({ where: { code: "NL-015" } });
    const mixed = await request(app)
      .post(api("/catalog/recipes/substitutions/preview"))
      .set(as.admin)
      .send({
        fromInventoryItemId: from.id,
        toInventoryItemId: substitute,
        recipeIds: [aloe.id, tea.id],
      })
      .expect(201);
    expect(mixed.body.data.applicable).toBe(false);
    const teaEntry = mixed.body.data.recipes.find(
      (r: { recipeId: string }) => r.recipeId === tea.id,
    );
    expect(teaEntry.problems.map((p: { code: string }) => p.code)).toContain("NOT_IN_RECIPE");
    const refused = await request(app)
      .post(api("/catalog/recipes/substitutions"))
      .set(as.admin)
      .send({
        previewId: mixed.body.data.previewId,
        reason: "Đổi nhà cung cấp",
        disposition: "SELL_THROUGH",
      })
      .expect(422);
    expect(refused.body.error.code).toBe("CA_SUBSTITUTION_NOT_APPLICABLE");

    const ok = await request(app)
      .post(api("/catalog/recipes/substitutions/preview"))
      .set(as.admin)
      .send({ fromInventoryItemId: from.id, toInventoryItemId: substitute, recipeIds: [aloe.id] })
      .expect(201);
    expect(ok.body.data).toMatchObject({ applicable: true });
    expect(ok.body.data.recipes[0]).toMatchObject({
      recipeId: aloe.id,
      nextVersionNo: 2,
      before: [{ inventoryItemId: from.id, quantity: "30.000" }],
      after: [{ inventoryItemId: substitute, quantity: "30.000" }],
      costAfterVnd: null,
    });
    previewId = ok.body.data.previewId as string;
  });

  it("AT-DR-09 applies it as a version awaiting approval and keeps the history", async () => {
    const applied = await request(app)
      .post(api("/catalog/recipes/substitutions"))
      .set(as.admin)
      .send({ previewId, reason: "Đổi nhà cung cấp", disposition: "SELL_THROUGH" })
      .expect(201);
    const created = applied.body.data.recipes[0].recipe;
    expect(created).toMatchObject({ versionNo: 2, status: "PENDING_APPROVAL", priority: 1 });
    // The live version is untouched until the new one is approved.
    expect((await db.recipe.findUniqueOrThrow({ where: { id: aloe.id } })).status).toBe("APPROVED");
    const again = await request(app)
      .post(api("/catalog/recipes/substitutions"))
      .set(as.admin)
      .send({ previewId, reason: "x", disposition: "SELL_THROUGH" })
      .expect(409);
    expect(again.body.error.code).toBe("CA_SUBSTITUTION_APPLIED");
    for (const id of [aloe.id, created.id as string]) {
      const history = await request(app)
        .get(api(`/catalog/recipes/${id}/substitutions`))
        .set(as.mgr)
        .expect(200);
      expect(history.body.data).toEqual([
        expect.objectContaining({
          disposition: "SELL_THROUGH",
          reason: "Đổi nhà cung cấp",
          fromItem: expect.objectContaining({ code: "NL-015" }),
          toItem: expect.objectContaining({ code: "NL-DR-ALOE" }),
          sourceRecipeId: aloe.id,
          newRecipeId: created.id,
        }),
      ]);
    }
    const pending = await request(app)
      .get(api(`/catalog/recipes/${created.id as string}`))
      .set(as.admin)
      .expect(200);
    expect(pending.body.data.actors.submittedBy).toMatchObject({ fullName: expect.any(String) });
  });

  it("AT-DR-10 refuses a preview made stale by a later change", async () => {
    const from = await db.inventoryItem.findUniqueOrThrow({ where: { code: "NL-015" } });
    const preview = await request(app)
      .post(api("/catalog/recipes/substitutions/preview"))
      .set(as.admin)
      .send({ fromInventoryItemId: from.id, toInventoryItemId: substitute, recipeIds: [aloe.id] })
      .expect(201);
    await request(app)
      .patch(api(`/catalog/recipes/${aloe.id}`))
      .set(as.admin)
      .send({ lockVersion: aloe.lockVersion, priority: 2 })
      .expect(200);
    const stale = await request(app)
      .post(api("/catalog/recipes/substitutions"))
      .set(as.admin)
      .send({ previewId: preview.body.data.previewId, reason: "x", disposition: "DISCARD_REMAKE" })
      .expect(409);
    expect(stale.body.error.code).toBe("CA_SUBSTITUTION_STALE");
  });
});
