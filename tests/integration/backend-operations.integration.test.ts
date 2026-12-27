import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import pino from "pino";
import type { Prisma } from "../../src/generated/prisma/client.js";
import { createApp } from "../../src/app.js";
import { loadConfig } from "../../src/config/env.js";
import { createContainer } from "../../src/bootstrap/container.js";
import { createPrismaClient } from "../../src/shared/infrastructure/database/prisma-client.js";

const runtimeUrl = process.env.TEST_DATABASE_URL;
const adminUrl = process.env.TEST_ADMIN_DATABASE_URL;
if (!runtimeUrl || !adminUrl) throw new Error("Run through scripts/test-integration.ts.");
const runtime = createPrismaClient(runtimeUrl, 10);
const db = createPrismaClient(adminUrl);
const browser = { Origin: "http://localhost:1800", "X-Requested-With": "MilktyWay" };
const password = "Test-password-2026!";
const api = (path: string) => `/api/v1${path}`;
type Actor = "pos" | "explicit" | "manager" | "reviewer" | "outsider";
const ids = {} as Record<Actor, string>;
const auth = {} as Record<Actor | "admin", Record<string, string>>;
let app: ReturnType<typeof createApp>;
let branchId: string;
let otherBranchId: string;
let terminalId: string;
let foreignTerminalId: string;
let variantId: string;
let sequence = 0;
let originalSales: Awaited<ReturnType<typeof db.operationSettings.findUnique>>;
let originalMatrix: Awaited<ReturnType<typeof db.permissionMatrix.findUniqueOrThrow>>;
const lines = (quantity = 1) => [{ variantId, quantity }];
const identityKey = () => ({ "Idempotency-Key": randomUUID() });

async function login(email: string) {
  const response = await request(app)
    .post(api("/auth/login"))
    .set(browser)
    .send({ email, password })
    .expect(200);
  return { ...browser, Authorization: `Bearer ${response.body.data.accessToken as string}` };
}
async function openShift() {
  return (
    await request(app)
      .post(api("/cash-shifts/open"))
      .set(auth.manager)
      .send({ terminalId, openingCashVnd: 0 })
      .expect(201)
  ).body.data.id as string;
}
async function closeFixture(id: string) {
  await db.cashShift.update({
    where: { id },
    data: { closedAt: new Date(), closedById: ids.manager, closingCashVnd: 0 },
  });
}
async function quote(extra: Record<string, unknown> = {}, actor = auth.pos) {
  return (
    await request(app)
      .post(api("/orders/quote"))
      .set(actor)
      .send({ branchId, channel: "COUNTER", lines: lines(), ...extra })
      .expect(200)
  ).body.data;
}
async function saleBody(shiftId: string, extra: Record<string, unknown> = {}) {
  const priced = await quote();
  return {
    terminalId,
    expectedShiftId: shiftId,
    channel: "COUNTER",
    lines: lines(),
    expectedTotalVnd: priced.totalVnd as number,
    payment: { method: "CARD" },
    ...extra,
  };
}
async function policy(enabled: boolean, maxAmountVnd = 2000) {
  const current = (await request(app).get(api("/settings/sales")).set(auth.admin).expect(200)).body
    .data;
  return (
    await request(app)
      .put(api("/settings/sales"))
      .set(auth.admin)
      .send({
        lockVersion: current.lockVersion,
        reason: "Configure manual discount limits",
        value: { ...current.value, manualDiscount: { enabled, maxPercent: 10, maxAmountVnd } },
      })
      .expect(200)
  ).body.data;
}
async function restoreGlobals() {
  await db.permissionMatrix.update({
    where: { id: "staff" },
    data: {
      overrides: originalMatrix.overrides as Prisma.InputJsonValue,
      lockVersion: originalMatrix.lockVersion,
    },
  });
  if (originalSales) {
    const { id, value, ...fields } = originalSales;
    await db.operationSettings.upsert({
      where: { id },
      create: { id, ...fields, value: value as Prisma.InputJsonValue },
      update: { ...fields, value: value as Prisma.InputJsonValue },
    });
  } else await db.operationSettings.deleteMany({ where: { id: "sales" } });
}

beforeAll(async () => {
  const config = loadConfig({
    NODE_ENV: "test",
    DATABASE_URL: runtimeUrl,
    ACCESS_TOKEN_SECRET: "b".repeat(64),
    OTP_HMAC_SECRET: "c".repeat(64),
    OTP_PROVIDER: "development",
  });
  const container = await createContainer(config, runtime);
  app = createApp({
    config,
    ...container,
    logger: pino({ enabled: false }),
    ready: async () => {},
  });
  originalSales = await db.operationSettings.findUnique({ where: { id: "sales" } });
  originalMatrix = await db.permissionMatrix.findUniqueOrThrow({ where: { id: "staff" } });
  const passwordHash = await container.passwords.hash(password);
  for (const actor of ["pos", "explicit", "manager", "reviewer", "outsider"] as const) {
    ids[actor] = (
      await db.user.create({
        data: {
          employeeCode: `BO-${actor.toUpperCase()}`,
          fullName: actor === "manager" || actor === "reviewer" ? "Same Manager" : actor,
          email: `bo-${actor}@example.test`,
          role: actor === "manager" || actor === "reviewer" ? "BRANCH_MANAGER" : "POS_STAFF",
          passwordHash,
        },
      })
    ).id;
  }
  variantId = (await db.productVariant.findUniqueOrThrow({ where: { sku: "TS01-M" } })).id;
});
beforeEach(async () => {
  await db.rateLimitBucket.deleteMany();
  await db.staffAssignment.deleteMany({ where: { userId: { in: Object.values(ids) } } });
  await db.user.updateMany({
    where: { id: { in: [ids.manager, ids.reviewer] } },
    data: { fullName: "Same Manager" },
  });
  sequence += 1;
  branchId = (
    await db.branch.create({ data: { code: `BO-${sequence}`, name: "Operations branch" } })
  ).id;
  otherBranchId = (
    await db.branch.create({ data: { code: `BO-X-${sequence}`, name: "Other branch" } })
  ).id;
  terminalId = (await db.posTerminal.create({ data: { branchId, code: "Q1" } })).id;
  foreignTerminalId = (
    await db.posTerminal.create({ data: { branchId: otherBranchId, code: "Q1" } })
  ).id;
  for (const actor of ["pos", "explicit", "manager", "reviewer", "outsider"] as const) {
    await db.staffAssignment.create({
      data: {
        userId: ids[actor],
        branchId: actor === "outsider" ? otherBranchId : branchId,
        terminalId: actor === "explicit" ? terminalId : null,
        startedAt: new Date(Date.now() - 86400000),
      },
    });
    auth[actor] = await login(`bo-${actor}@example.test`);
  }
  auth.admin = await login("admin@example.test");
});
afterEach(restoreGlobals);
afterAll(async () => {
  await runtime.$disconnect();
  await db.$disconnect();
});

describe("FE operations acceptance", () => {
  it("lets branch-only POS collect/reconcile, freezes pending handovers and resumes after rejection", async () => {
    const shiftId = await openShift();
    const body = await saleBody(shiftId, { payment: { method: "CASH", defer: true } });
    const create = async () =>
      (
        await request(app)
          .post(api("/pos/orders"))
          .set(auth.pos)
          .set(identityKey())
          .send(body)
          .expect(201)
      ).body.data;
    const first = await create();
    const second = await create();
    const payment = (
      await request(app)
        .post(api(`/orders/${first.id}/payments`))
        .set(auth.pos)
        .set(identityKey())
        .send({ method: "CASH", shiftId })
        .expect(201)
    ).body.data;
    await request(app)
      .post(api(`/payments/${payment.id}/confirm`))
      .set(auth.pos)
      .send({ outcome: "SUCCEEDED", tenderedVnd: body.expectedTotalVnd })
      .expect(200);
    await request(app)
      .get(api(`/cash-shifts/${shiftId}/reconciliation`))
      .set(auth.explicit)
      .expect(200);
    await request(app)
      .get(api(`/cash-shifts/${shiftId}/reconciliation`))
      .set(auth.outsider)
      .expect(403);
    await request(app)
      .post(api(`/orders/${second.id}/payments`))
      .set(auth.outsider)
      .set(identityKey())
      .send({ method: "CASH", shiftId })
      .expect(404);
    const handover = (
      await request(app)
        .post(api(`/cash-shifts/${shiftId}/handover/request`))
        .set(auth.pos)
        .send({
          reviewerId: ids.manager,
          closingCashVnd: body.expectedTotalVnd,
          note: "Counted at the counter",
        })
        .expect(200)
    ).body.data.handover;
    expect(handover.reviewerEmployeeCode).toBe("BO-MANAGER");
    const refused = await request(app)
      .post(api("/pos/orders"))
      .set(auth.pos)
      .set(identityKey())
      .send(body)
      .expect(409);
    expect(refused.body.error.code).toBe("OR_SHIFT_NOT_OPEN");
    const collect = () =>
      request(app)
        .post(api(`/orders/${second.id}/payments`))
        .set(auth.pos)
        .set(identityKey())
        .send({ method: "CASH", shiftId });
    expect((await collect().expect(409)).body.error.code).toBe("PA_HANDOVER_PENDING");
    await request(app)
      .post(api(`/cash-shifts/${shiftId}/handover/reject`))
      .set(auth.manager)
      .send({ handoverId: handover.id, reason: "Count again" })
      .expect(200);
    const after = (await collect().expect(201)).body.data;
    await request(app)
      .post(api(`/payments/${after.id}/confirm`))
      .set(auth.pos)
      .send({ outcome: "SUCCEEDED", tenderedVnd: body.expectedTotalVnd })
      .expect(200);
    await request(app)
      .post(api("/pos/orders"))
      .set(auth.pos)
      .set(identityKey())
      .send(await saleBody(shiftId))
      .expect(201);
    const preview = (
      await request(app)
        .get(api(`/cash-shifts/${shiftId}/handover-preview`))
        .set(auth.pos)
        .expect(200)
    ).body.data;
    expect(preview.lastRejection).toMatchObject({
      reason: "Count again",
      reviewerEmployeeCode: "BO-MANAGER",
    });
    expect(preview.cashReceivedVnd).toBe(2 * body.expectedTotalVnd);
  });

  it("keeps held carts intact on a changed shift and replays their original sale after another shift opens", async () => {
    const firstShift = await openShift();
    const held = (
      await request(app)
        .post(api("/pos/drafts"))
        .set(auth.pos)
        .set(identityKey())
        .send({ terminalId, channel: "COUNTER", lines: lines() })
        .expect(201)
    ).body.data;
    const body = await saleBody(firstShift, {
      draft: { id: held.id, lockVersion: held.lockVersion },
    });
    await closeFixture(firstShift);
    const nextShift = await openShift();
    const failedKey = identityKey();
    await request(app).post(api("/pos/orders")).set(auth.pos).set(failedKey).send(body).expect(409);
    expect(await db.order.count({ where: { idempotencyKey: failedKey["Idempotency-Key"] } })).toBe(
      0,
    );
    expect(await db.posDraft.findUniqueOrThrow({ where: { id: held.id } })).toMatchObject({
      status: "HELD",
      lockVersion: held.lockVersion,
    });
    const soldBody = { ...body, expectedShiftId: nextShift };
    const key = identityKey();
    const sold = (
      await request(app).post(api("/pos/orders")).set(auth.pos).set(key).send(soldBody).expect(201)
    ).body.data;
    await closeFixture(nextShift);
    await openShift();
    const replay = (
      await request(app).post(api("/pos/orders")).set(auth.pos).set(key).send(soldBody).expect(200)
    ).body.data;
    expect(replay.id).toBe(sold.id);
    expect((await db.order.findUniqueOrThrow({ where: { id: sold.id } })).shiftId).toBe(nextShift);
    expect(await db.payment.count({ where: { orderId: sold.id } })).toBe(1);
    await request(app)
      .post(api("/pos/orders"))
      .set(auth.pos)
      .set(identityKey())
      .send({ ...body, terminalId: foreignTerminalId })
      .expect(403);
  });

  it("returns scoped reviewers without users.read, rechecks access and retains the employee code", async () => {
    const shiftId = await openShift();
    const preview = () =>
      request(app)
        .get(api(`/cash-shifts/${shiftId}/handover-preview`))
        .set(auth.pos)
        .expect(200);
    await request(app).get(api("/users")).set(auth.pos).expect(403);
    expect((await preview()).body.data.eligibleReviewers).toEqual(
      expect.arrayContaining([
        { id: ids.manager, fullName: "Same Manager", employeeCode: "BO-MANAGER" },
        { id: ids.reviewer, fullName: "Same Manager", employeeCode: "BO-REVIEWER" },
      ]),
    );
    await db.staffAssignment.updateMany({
      where: { userId: ids.reviewer },
      data: { endedAt: new Date() },
    });
    const submit = (reviewerId: string) =>
      request(app)
        .post(api(`/cash-shifts/${shiftId}/handover/request`))
        .set(auth.pos)
        .send({ reviewerId, closingCashVnd: 0, note: "End of shift" });
    await submit(ids.reviewer).expect(422);
    await db.permissionMatrix.update({
      where: { id: "staff" },
      data: {
        overrides: {
          ...(originalMatrix.overrides as Record<string, boolean>),
          "BRANCH_MANAGER:shifts.verifyHandover": false,
        },
      },
    });
    expect((await preview()).body.data.eligibleReviewers).toEqual([]);
    await submit(ids.manager).expect(422);
    await db.permissionMatrix.update({
      where: { id: "staff" },
      data: { overrides: originalMatrix.overrides as Prisma.InputJsonValue },
    });
    const pending = (await submit(ids.manager).expect(200)).body.data.handover;
    await db.user.update({ where: { id: ids.manager }, data: { fullName: "Renamed Manager" } });
    await db.staffAssignment.updateMany({
      where: { userId: ids.manager },
      data: { endedAt: new Date() },
    });
    const confirm = () =>
      request(app)
        .post(api(`/cash-shifts/${shiftId}/handover/confirm`))
        .set(auth.manager)
        .send({
          handoverId: pending.id,
          confirmCash: true,
          confirmInventory: true,
          confirmRecount: true,
        });
    await confirm().expect(403);
    await db.staffAssignment.create({
      data: { userId: ids.manager, branchId, startedAt: new Date(Date.now() - 1000) },
    });
    const closed = (await confirm().expect(200)).body.data;
    expect(closed.handover).toMatchObject({
      reviewerName: "Same Manager",
      reviewerEmployeeCode: "BO-MANAGER",
    });
    const history = (
      await request(app)
        .get(api(`/cash-shifts?branchId=${branchId}&status=CLOSED`))
        .set(auth.pos)
        .expect(200)
    ).body.data;
    expect(history[0].handover.reviewerEmployeeCode).toBe("BO-MANAGER");
  });

  it("versions terminal changes and refuses open shifts, held carts, pending payments and archived terminals", async () => {
    const toggle = (
      isActive: boolean,
      lockVersion: number,
      actor = auth.manager,
      reason = "Update terminal availability",
    ) =>
      request(app)
        .patch(api(`/pos-terminals/${terminalId}`))
        .set(actor)
        .send({ isActive, lockVersion, reason });
    await toggle(false, 0, auth.pos).expect(403);
    await toggle(false, 0, auth.manager, " ").expect(422);
    const changed = await Promise.all([toggle(false, 0), toggle(false, 0)]);
    expect(changed.map((response) => response.status).sort()).toEqual([200, 409]);
    expect(
      await db.auditLog.count({
        where: { targetId: terminalId, action: "POS_TERMINAL_AVAILABILITY_CHANGED" },
      }),
    ).toBe(1);
    await toggle(true, 0).expect(409);
    expect((await toggle(true, 1).expect(200)).body.data).toMatchObject({
      id: terminalId,
      lockVersion: 2,
      isActive: true,
    });
    const draft = (
      await request(app)
        .post(api("/pos/drafts"))
        .set(auth.pos)
        .set(identityKey())
        .send({ terminalId, channel: "COUNTER", lines: lines() })
        .expect(201)
    ).body.data;
    expect((await toggle(false, 2).expect(409)).body.error.code).toBe("BR_TERMINAL_BUSY");
    await db.posDraft.update({
      where: { id: draft.id },
      data: {
        status: "DISCARDED",
        discardedAt: new Date(),
        discardedById: ids.pos,
        discardReason: "Resolved fixture",
      },
    });
    const shiftId = await openShift();
    expect((await toggle(false, 2).expect(409)).body.error.code).toBe("BR_OPEN_SHIFT_EXISTS");
    const body = await saleBody(shiftId, { payment: { method: "CASH", defer: true } });
    const sale = (
      await request(app)
        .post(api("/pos/orders"))
        .set(auth.pos)
        .set(identityKey())
        .send(body)
        .expect(201)
    ).body.data;
    const pending = (
      await request(app)
        .post(api(`/orders/${sale.id}/payments`))
        .set(auth.pos)
        .set(identityKey())
        .send({ method: "CASH", shiftId })
        .expect(201)
    ).body.data;
    await closeFixture(shiftId); // An old/imported closed shift may still have an unsettled payment.
    const busy = await toggle(false, 2).expect(409);
    expect(busy.body.error.details.pendingPaymentCount).toBe(1);
    await request(app)
      .post(api(`/payments/${pending.id}/cancel`))
      .set(auth.pos)
      .send({})
      .expect(200);
    expect((await toggle(false, 2).expect(409)).body.error.details.unpaidOrderCount).toBe(1);
    // Cancelling a payment permits retry; the existing timeout worker cancels the order.
    await db.order.update({
      where: { id: sale.id },
      data: {
        status: "CANCELLED",
        cancelReason: "PAYMENT_EXPIRED",
        cancelNote: "Expired fixture",
        cancelledAt: new Date(),
      },
    });
    await toggle(false, 2).expect(200);
    await db.posTerminal.update({ where: { id: terminalId }, data: { archivedAt: new Date() } });
    expect((await toggle(true, 3).expect(409)).body.error.code).toBe("BR_TERMINAL_ARCHIVED");
  });

  it("configures manual discounts, revalidates checkout and carries the net amount through invoices, refunds and reports", async () => {
    const shiftId = await openShift();
    const discount = { amountVnd: 1000, reason: "Approved customer service adjustment" };
    const quoteRequest = (actor: Record<string, string>, manualDiscount = discount) =>
      request(app)
        .post(api("/orders/quote"))
        .set(actor)
        .send({ branchId, channel: "COUNTER", lines: lines(2), manualDiscount });
    const defaults = (await request(app).get(api("/settings/sales")).set(auth.admin).expect(200))
      .body.data;
    expect(defaults.value.manualDiscount.enabled).toBe(false);
    expect((await quoteRequest(auth.manager).expect(409)).body.error.code).toBe(
      "OR_MANUAL_DISCOUNT_DISABLED",
    );
    const configured = await policy(true);
    await quoteRequest(auth.pos).expect(403);
    await quoteRequest(browser).expect(403);
    await db.permissionMatrix.update({
      where: { id: "staff" },
      data: {
        overrides: {
          ...(originalMatrix.overrides as Record<string, boolean>),
          "POS_STAFF:orders.manualDiscount": true,
        },
      },
    });
    const excessive = await quoteRequest(auth.pos, { ...discount, amountVnd: 2001 }).expect(422);
    expect(excessive.body.error.details.maxAllowedVnd).toBe(2000);
    const quoted = (await quoteRequest(auth.pos).expect(200)).body.data;
    expect(quoted.manualDiscountVnd).toBe(1000);
    expect(quoted.lines[0].discountVnd).toBe(1000);
    const oldForm = { ...configured.value };
    delete oldForm.manualDiscount;
    const saved = (
      await request(app)
        .put(api("/settings/sales"))
        .set(auth.admin)
        .send({
          lockVersion: configured.lockVersion,
          value: oldForm,
          reason: "Save settings from an older form",
        })
        .expect(200)
    ).body.data;
    expect(saved.value.manualDiscount).toEqual(configured.value.manualDiscount);
    const body = {
      terminalId,
      expectedShiftId: shiftId,
      channel: "COUNTER",
      lines: lines(2),
      manualDiscount: discount,
      payment: { method: "CARD" },
      expectedTotalVnd: quoted.totalVnd,
    };
    const key = identityKey();
    await policy(true, 500);
    await request(app).post(api("/pos/orders")).set(auth.pos).set(key).send(body).expect(422);
    expect(await db.order.count({ where: { idempotencyKey: key["Idempotency-Key"] } })).toBe(0);
    await policy(true);
    const order = (
      await request(app).post(api("/pos/orders")).set(auth.pos).set(key).send(body).expect(201)
    ).body.data;
    expect(order).toMatchObject({
      manualDiscountVnd: 1000,
      manualDiscountReason: discount.reason,
      totalVnd: quoted.totalVnd,
    });
    expect(order.payments[0].amountVnd).toBe(quoted.totalVnd);
    expect(
      await db.auditLog.count({
        where: { targetId: order.id, branchId, action: "ORDER_MANUAL_DISCOUNT_APPLIED" },
      }),
    ).toBe(1);
    await policy(false);
    expect(
      (await request(app).post(api("/pos/orders")).set(auth.pos).set(key).send(body).expect(200))
        .body.data.id,
    ).toBe(order.id);
    const invoice = (
      await request(app)
        .post(api(`/orders/${order.id}/invoice`))
        .set(auth.pos)
        .send({})
        .expect(201)
    ).body.data;
    expect(invoice.discountVnd).toBe(1000);
    await db.order.update({
      where: { id: order.id },
      data: { status: "COMPLETED", completedAt: new Date(), businessDate: new Date("2025-07-15") },
    });
    const reportPath = api(`/reports/sales?from=2025-07-15&to=2025-07-15&branchId=${branchId}`);
    const figures = (await request(app).get(reportPath).set(auth.manager).expect(200)).body.data
      .totals;
    expect(figures).toMatchObject({
      manualDiscountVnd: 1000,
      discountVnd: 1000,
      netSalesVnd: quoted.totalVnd,
    });
    const returned = (
      await request(app)
        .post(api("/returns"))
        .set(auth.pos)
        .set(identityKey())
        .send({
          orderId: order.id,
          mode: "REFUND",
          reason: "Return discounted drinks",
          lines: [{ orderItemId: order.items[0].id, quantity: 2, disposition: "DISCARD" }],
        })
        .expect(201)
    ).body.data;
    expect(returned.returnValueVnd).toBe(quoted.totalVnd);
    await request(app)
      .post(api(`/returns/${returned.id}/decision`))
      .set(auth.manager)
      .send({ decision: "APPROVE", lockVersion: 0, reason: "Verified items" })
      .expect(200);
    await request(app)
      .post(api(`/returns/${returned.id}/complete`))
      .set(auth.manager)
      .send({ lockVersion: 1 })
      .expect(200);
    const afterRefund = (await request(app).get(reportPath).set(auth.manager).expect(200)).body.data
      .totals;
    expect(afterRefund).toMatchObject({
      refundedVnd: quoted.totalVnd,
      netSalesVnd: 0,
      manualDiscountVnd: 1000,
    });
    const liveInvoice = (
      await request(app)
        .get(api(`/orders/${order.id}/invoice`))
        .set(auth.pos)
        .expect(200)
    ).body.data;
    expect(liveInvoice).toMatchObject({ refundedVnd: quoted.totalVnd, netTotalVnd: 0 });
  }, 60_000);

  it("creates returns idempotently, enforces scope/version and exposes a single settlement history", async () => {
    const shiftId = await openShift();
    const order = (
      await request(app)
        .post(api("/pos/orders"))
        .set(auth.pos)
        .set(identityKey())
        .send(await saleBody(shiftId))
        .expect(201)
    ).body.data;
    await db.order.update({
      where: { id: order.id },
      data: { status: "COMPLETED", completedAt: new Date() },
    });
    const payload = {
      orderId: order.id,
      mode: "REFUND",
      reason: "Customer returned the drink",
      lines: [{ orderItemId: order.items[0].id, quantity: 1, disposition: "DISCARD" }],
    };
    await request(app).post(api("/returns")).set(auth.pos).send(payload).expect(400);
    const key = identityKey();
    const create = () => request(app).post(api("/returns")).set(auth.pos).set(key).send(payload);
    const responses = await Promise.all([create(), create()]);
    expect(responses.map((response) => response.status).sort()).toEqual([200, 201]);
    const [firstCreated, secondCreated] = responses;
    const id = firstCreated.body.data.id as string;
    expect(secondCreated.body.data.id).toBe(id);
    expect(firstCreated.body.data).not.toHaveProperty("requestHash");
    await request(app)
      .post(api("/returns"))
      .set(auth.pos)
      .set(key)
      .send({ ...payload, reason: "Different request" })
      .expect(409);
    await request(app).post(api("/returns")).set(auth.manager).set(key).send(payload).expect(409);
    await request(app)
      .get(api(`/returns/${id}`))
      .set(auth.outsider)
      .expect(404);
    const decision = { decision: "APPROVE", lockVersion: 0, reason: "Verified returned item" };
    await request(app)
      .post(api(`/returns/${id}/decision`))
      .set(auth.pos)
      .send(decision)
      .expect(403);
    await request(app)
      .post(api(`/returns/${id}/decision`))
      .set(auth.manager)
      .send(decision)
      .expect(200);
    await request(app)
      .post(api(`/returns/${id}/decision`))
      .set(auth.manager)
      .send(decision)
      .expect(409);
    await request(app)
      .post(api(`/returns/${id}/complete`))
      .set(auth.pos)
      .send({ lockVersion: 1 })
      .expect(403);
    const complete = () =>
      request(app)
        .post(api(`/returns/${id}/complete`))
        .set(auth.manager)
        .send({ lockVersion: 1 })
        .expect(200);
    const settled = await Promise.all([complete(), complete()]);
    const [firstSettled, secondSettled] = settled;
    expect(firstSettled.body.data.refundIds).toEqual(secondSettled.body.data.refundIds);
    expect(await db.refund.count({ where: { returnReferenceId: id } })).toBe(1);
    const detail = (
      await request(app)
        .get(api(`/returns/${id}`))
        .set(auth.pos)
        .expect(200)
    ).body.data;
    expect(detail.history.map((event: { action: string }) => event.action)).toEqual([
      "SALES_RETURN_CREATED",
      "SALES_RETURN_APPROVED",
      "SALES_RETURN_COMPLETED",
    ]);
    expect(detail).toMatchObject({
      createdBy: { employeeCode: "BO-POS" },
      decidedBy: { employeeCode: "BO-MANAGER" },
      completedBy: { employeeCode: "BO-MANAGER" },
      pendingSteps: [],
    });
    expect((await create().expect(200)).body.data.status).toBe("COMPLETED");
    expect(await db.salesReturn.count({ where: { orderId: order.id } })).toBe(1);
    await request(app)
      .get(api("/returns?from=2026-12-31T00:00:00Z&to=2026-12-01T00:00:00Z"))
      .set(auth.pos)
      .expect(422);
  });

  it("rechecks current branch access when replaying an order or return after staff reassignment", async () => {
    const shiftId = await openShift();
    const body = await saleBody(shiftId);
    const saleKey = identityKey();
    const sold = (
      await request(app).post(api("/pos/orders")).set(auth.pos).set(saleKey).send(body).expect(201)
    ).body.data;
    await db.order.update({
      where: { id: sold.id },
      data: { status: "COMPLETED", completedAt: new Date() },
    });
    const payload = {
      orderId: sold.id,
      mode: "REFUND",
      reason: "Return before staff moved branches",
      lines: [{ orderItemId: sold.items[0].id, quantity: 1, disposition: "DISCARD" }],
    };
    const returnKey = identityKey();
    const returned = (
      await request(app)
        .post(api("/returns"))
        .set(auth.pos)
        .set(returnKey)
        .send(payload)
        .expect(201)
    ).body.data;
    await db.staffAssignment.deleteMany({ where: { userId: ids.pos } });
    await db.staffAssignment.create({
      data: { userId: ids.pos, branchId: otherBranchId, startedAt: new Date(Date.now() - 1000) },
    });
    await request(app).post(api("/pos/orders")).set(auth.pos).set(saleKey).send(body).expect(404);
    await request(app).post(api("/returns")).set(auth.pos).set(returnKey).send(payload).expect(404);
    await request(app)
      .get(api(`/returns/${returned.id}`))
      .set(auth.pos)
      .expect(404);
    expect(await db.order.count({ where: { idempotencyKey: saleKey["Idempotency-Key"] } })).toBe(1);
    expect(
      await db.salesReturn.count({ where: { idempotencyKey: returnKey["Idempotency-Key"] } }),
    ).toBe(1);
  });
});
