import { afterAll, describe, expect, it } from "vitest";
import { createPrismaClient } from "../../src/shared/infrastructure/database/prisma-client.js";
import { pointsEarned, tierForPoints } from "../../src/modules/order/domain/totals.js";

// Order slice 1: migration constraints and the demo seed (doc/modules/order/02 §5, 04 §1).
const adminUrl = process.env.TEST_ADMIN_DATABASE_URL;
if (!adminUrl)
  throw new Error("Run npm run test:integration to create an isolated PostgreSQL instance.");
const db = createPrismaClient(adminUrl);

afterAll(async () => {
  await db.$disconnect();
});

const seedOrders = () =>
  db.order.findMany({
    where: { idempotencyKey: { startsWith: "seed-order-" } },
    include: { items: { include: { options: true } }, events: true, payments: true },
    orderBy: { idempotencyKey: "asc" },
  });

/** Postgres error code raised by a statement (23514 = check, 23505 = unique, P0001 = raise). */
async function pgError(statement: Promise<unknown>): Promise<string> {
  try {
    await statement;
  } catch (error) {
    const text = String((error as Error).message ?? error);
    for (const code of ["23514", "23505", "P0001"]) if (text.includes(code)) return code;
    if (/check constraint/i.test(text)) return "23514";
    if (/unique constraint|duplicate key/i.test(text)) return "23505";
    if (/append-only/i.test(text)) return "P0001";
    return text;
  }
  return "no error";
}

describe("order seed", () => {
  it("creates one demo terminal per branch, customers and points once", async () => {
    const branches = await db.branch.findMany({
      where: { code: { startsWith: "CN" } },
      include: { terminals: { where: { isActive: true } } },
    });
    expect(branches).toHaveLength(12);
    for (const branch of branches) expect(branch.terminals.map((t) => t.code)).toEqual(["Q1"]);

    const customers = await db.customer.findMany({
      where: { phone: { in: ["0900000001", "0900000002", "0900000003", "0901111111"] } },
      include: { loyaltyTransactions: true },
    });
    const byPhone = new Map(customers.map((c) => [c.phone, c]));
    expect(byPhone.get("0901111111")?.joinedAt).toBeNull();
    const balance = (phone: string) =>
      (byPhone.get(phone)?.loyaltyTransactions ?? []).reduce((sum, t) => sum + t.points, 0);
    // Seed runs twice in the test setup: the initial adjustment exists exactly once.
    expect(
      byPhone.get("0900000001")?.loyaltyTransactions.filter((t) => t.type === "ADJUST"),
    ).toHaveLength(1);
    expect(tierForPoints(balance("0900000001"))).toBe("VIP");
    expect(tierForPoints(balance("0900000003"))).toBe("BRONZE");
  });

  it("creates seven consistent online COD orders at CN01", async () => {
    const orders = await seedOrders();
    expect(orders.map((o) => o.status)).toEqual([
      "CONFIRMED",
      "PREPARING",
      "READY",
      "DELIVERING",
      "COMPLETED",
      "CANCELLED",
      "CONFIRMED",
    ]);
    for (const order of orders) {
      expect(order.code).toMatch(/^CN01-\d{6}-\d{4}$/);
      expect(order.code.endsWith(String(order.queueNumber).padStart(4, "0"))).toBe(true);
      expect(order.channel).toBe("ONLINE");
      expect(order.paymentMethod).toBe("COD");
      const lineSum = order.items.reduce((sum, item) => sum + item.lineTotalVnd, 0);
      expect(order.subtotalVnd).toBe(lineSum);
      expect(order.items.reduce((sum, item) => sum + item.discountVnd, 0)).toBe(
        order.memberDiscountVnd,
      );
      expect(order.totalVnd).toBe(
        order.subtotalVnd - order.memberDiscountVnd + order.shippingFeeVnd,
      );
      expect(order.events.at(0)?.fromStatus).toBeNull();
      expect(order.events.map((e) => e.toStatus).at(-1)).toBe(order.status);
    }
    // Queue numbers restart every Vietnam day (BR-19): seed orders run up to 4 hours back, so
    // between 00:00 and 04:00 some fall on the previous day. Codes stay unique.
    expect(new Set(orders.map((o) => o.code)).size).toBe(7);

    const [first, , , , completed, cancelled, withRequest] = orders;
    // 0001: TS01-L × 2 + BLACK_PEARL (50.000) and TT01-M; SILVER member, delivery fee charged.
    expect(first?.items[0]).toMatchObject({ sku: "TS01-L", quantity: 2, unitPriceVnd: 50000 });
    expect(first?.items[0]?.options.map((o) => o.optionGroupCode).sort()).toEqual([
      "ICE",
      "SUGAR",
      "TOPPING",
    ]);
    expect(first).toMatchObject({ memberTier: "SILVER", memberDiscountVnd: 5000 });

    // Guard ids: an undefined id in a Prisma filter would silently match every row.
    if (!completed || !withRequest) throw new Error("Seed orders missing.");
    expect(completed).toMatchObject({ paymentStatus: "PAID" });
    expect(completed.payments).toEqual([
      expect.objectContaining({
        method: "COD",
        status: "SUCCEEDED",
        amountVnd: completed.totalVnd,
      }),
    ]);
    const earned = await db.loyaltyTransaction.findMany({
      where: { orderId: completed.id, type: "EARN" },
    });
    expect(earned.map((t) => t.points)).toEqual([pointsEarned(completed.totalVnd)]);

    expect(cancelled).toMatchObject({ cancelReason: "STORE_REJECTED", paymentStatus: "UNPAID" });
    expect(
      await db.orderCancelRequest.count({ where: { orderId: withRequest.id, status: "PENDING" } }),
    ).toBe(1);
  });
});

describe("order constraints", () => {
  it("rejects inconsistent money, channel columns and cancellations", async () => {
    const order = (await seedOrders())[0];
    if (!order) throw new Error("Seed order missing.");
    const id = order.id;
    expect(
      await pgError(db.order.update({ where: { id }, data: { totalVnd: order.totalVnd + 1 } })),
    ).toBe("23514");
    expect(await pgError(db.order.update({ where: { id }, data: { deliveryAddress: null } }))).toBe(
      "23514",
    );
    expect(await pgError(db.order.update({ where: { id }, data: { status: "CANCELLED" } }))).toBe(
      "23514",
    );
    expect(
      await pgError(db.order.update({ where: { id }, data: { recipientPhone: "12345" } })),
    ).toBe("23514");
    const item = order.items[0];
    if (!item) throw new Error("Seed item missing.");
    expect(
      await pgError(
        db.orderItem.update({
          where: { id: item.id },
          data: { lineTotalVnd: item.lineTotalVnd + 1 },
        }),
      ),
    ).toBe("23514");
  });

  it("keeps one pending cancel request per order and one earn per order", async () => {
    const orders = await seedOrders();
    const withRequest = orders[6];
    const completed = orders[4];
    if (!withRequest?.customerId || !completed?.customerId) throw new Error("Seed orders missing.");
    expect(
      await pgError(
        db.orderCancelRequest.create({
          data: { orderId: withRequest.id, customerId: withRequest.customerId, reason: "Lần hai" },
        }),
      ),
    ).toBe("23505");
    expect(
      await pgError(
        db.loyaltyTransaction.create({
          data: {
            customerId: completed.customerId,
            orderId: completed.id,
            type: "EARN",
            points: 1,
          },
        }),
      ),
    ).toBe("23505");
  });

  it("makes the status history append-only", async () => {
    const event = (await seedOrders())[0]?.events[0];
    if (!event) throw new Error("Seed event missing.");
    expect(
      await pgError(db.orderStatusEvent.update({ where: { id: event.id }, data: { note: "x" } })),
    ).toBe("P0001");
    expect(await pgError(db.orderStatusEvent.delete({ where: { id: event.id } }))).toBe("P0001");
  });
});
