/**
 * Demo/test seed for the order module (doc/modules/order/04-seed-and-acceptance.md §1).
 * Runs after the catalog seed. Idempotent: terminals and customers are upserted by business key,
 * initial points and demo orders are only created when absent. Never run against production.
 */
import type { PrismaClient } from "../../src/generated/prisma/client.js";
import { createPrismaCatalogRepository } from "../../src/modules/catalog/infrastructure/prisma-catalog.repository.js";
import { buildCatalogContext, priceLines } from "../../src/modules/catalog/domain/pricing.js";
import {
  computeTotals,
  pointsEarned,
  tierForPoints,
} from "../../src/modules/order/domain/totals.js";
import { businessDate, dateOnly, orderCode } from "../../src/modules/order/domain/identity.js";
import type { OrderStatus } from "../../src/modules/order/domain/order.js";

/** Synthetic staff id for seeded actions (actor columns have no FK). */
export const SEED_STAFF_ID = "00000000-0000-4000-8000-000000000003";

/** One POS counter per branch (team decision 18/12/2026): every demo branch CN01–CN12 has Q1. */
const TERMINAL_CODE = "Q1";
const TERMINAL_BRANCHES = Array.from(
  { length: 12 },
  (_, i) => `CN${String(i + 1).padStart(2, "0")}`,
);

const CUSTOMERS: { phone: string; name: string; member: boolean; points: number }[] = [
  { phone: "0900000001", name: "Khách hàng demo", member: true, points: 1250 },
  { phone: "0900000002", name: "Nguyễn Minh Anh", member: true, points: 250 },
  { phone: "0900000003", name: "Trần Quốc Bảo", member: true, points: 0 },
  { phone: "0901111111", name: "Lê Hoàng Yến", member: false, points: 0 },
];
const INITIAL_POINTS_NOTE = "Điểm khởi tạo";

interface SeedLine {
  sku: string;
  quantity: number;
  toppings?: string[];
}
interface SeedOrder {
  key: string;
  /** Logged-in customer placing the order; null for a guest. */
  customerPhone: string | null;
  recipient: { name: string; phone: string };
  lines: SeedLine[];
  status: OrderStatus;
  minutesAgo: number;
  rejectNote?: string;
  pendingCancelReason?: string;
}

/** CN01 locks TS03 and TT02 in the catalog seed, so the demo orders avoid them. */
const ORDERS: SeedOrder[] = [
  {
    key: "seed-order-0001",
    customerPhone: "0900000002",
    recipient: { name: "Nguyễn Minh Anh", phone: "0900000002" },
    lines: [
      { sku: "TS01-L", quantity: 2, toppings: ["BLACK_PEARL"] },
      { sku: "TT01-M", quantity: 1 },
    ],
    status: "CONFIRMED",
    minutesAgo: 12,
  },
  {
    key: "seed-order-0002",
    customerPhone: null,
    recipient: { name: "Lê Hoàng Yến", phone: "0901111111" },
    lines: [{ sku: "TS05-M", quantity: 2 }],
    status: "PREPARING",
    minutesAgo: 20,
  },
  {
    key: "seed-order-0003",
    customerPhone: "0900000001",
    recipient: { name: "Khách hàng demo", phone: "0900000001" },
    lines: [{ sku: "CB01-ONE", quantity: 1 }],
    status: "READY",
    minutesAgo: 30,
  },
  {
    key: "seed-order-0004",
    customerPhone: null,
    recipient: { name: "Trần Quốc Bảo", phone: "0902222222" },
    lines: [{ sku: "TS04-M", quantity: 2 }],
    status: "DELIVERING",
    minutesAgo: 45,
  },
  {
    key: "seed-order-0005",
    customerPhone: "0900000002",
    recipient: { name: "Nguyễn Minh Anh", phone: "0900000002" },
    lines: [
      { sku: "TS01-M", quantity: 2 },
      { sku: "TT01-M", quantity: 1 },
    ],
    status: "COMPLETED",
    minutesAgo: 180,
  },
  {
    key: "seed-order-0006",
    customerPhone: null,
    recipient: { name: "Phạm Gia Hân", phone: "0904444444" },
    lines: [{ sku: "TS06-M", quantity: 1 }],
    status: "CANCELLED",
    minutesAgo: 240,
    rejectNote: "Chi nhánh tạm hết nguyên liệu",
  },
  {
    key: "seed-order-0007",
    customerPhone: "0900000001",
    recipient: { name: "Khách hàng demo", phone: "0900000001" },
    lines: [{ sku: "TT03-M", quantity: 1 }],
    status: "CONFIRMED",
    minutesAgo: 5,
    pendingCancelReason: "Tôi đặt nhầm món, muốn đổi sang món khác",
  },
];

/** Status path of an online COD order up to `target`. */
function pathTo(target: OrderStatus): OrderStatus[] {
  const forward: OrderStatus[] = [
    "PENDING_CONFIRMATION",
    "CONFIRMED",
    "PREPARING",
    "READY",
    "DELIVERING",
    "COMPLETED",
  ];
  if (target === "CANCELLED") return ["PENDING_CONFIRMATION", "CANCELLED"];
  return forward.slice(0, forward.indexOf(target) + 1);
}

export async function seedOrders(prisma: PrismaClient, now = new Date()) {
  const branches = new Map(
    (await prisma.branch.findMany({ where: { code: { in: TERMINAL_BRANCHES } } })).map((branch) => [
      branch.code,
      branch,
    ]),
  );

  for (const branchCode of TERMINAL_BRANCHES) {
    const branch = branches.get(branchCode);
    if (!branch) throw new Error(`Branch ${branchCode} must exist before seeding orders.`);
    await prisma.posTerminal.upsert({
      where: { branchId_code: { branchId: branch.id, code: TERMINAL_CODE } },
      update: {},
      create: { branchId: branch.id, code: TERMINAL_CODE },
    });
    // Databases seeded before 18/12 have Q2/Q3: switch them off (kept for shift/order history)
    // unless a shift is still open on them.
    await prisma.posTerminal.updateMany({
      where: {
        branchId: branch.id,
        code: { not: TERMINAL_CODE },
        isActive: true,
        cashShifts: { none: { closedAt: null } },
      },
      data: { isActive: false },
    });
  }

  const customers = new Map<string, { id: string; points: number; member: boolean }>();
  for (const customer of CUSTOMERS) {
    const joinedAt = customer.member ? now : null;
    const row = await prisma.customer.upsert({
      where: { phone: customer.phone },
      update: {},
      create: {
        phone: customer.phone,
        fullName: customer.name,
        verifiedAt: now,
        joinedAt,
        consentAt: joinedAt,
      },
    });
    if (
      customer.points > 0 &&
      !(await prisma.loyaltyTransaction.findFirst({
        where: { customerId: row.id, type: "ADJUST", note: INITIAL_POINTS_NOTE },
      }))
    )
      await prisma.loyaltyTransaction.create({
        data: {
          customerId: row.id,
          type: "ADJUST",
          points: customer.points,
          note: INITIAL_POINTS_NOTE,
        },
      });
    const balance = await prisma.loyaltyTransaction.aggregate({
      where: { customerId: row.id },
      _sum: { points: true },
    });
    customers.set(customer.phone, {
      id: row.id,
      points: balance._sum.points ?? 0,
      member: row.joinedAt !== null,
    });
  }

  const branch = branches.get("CN01");
  if (!branch) throw new Error("Branch CN01 must exist before seeding orders.");
  const ctx = buildCatalogContext(
    await createPrismaCatalogRepository(prisma).loadCatalogData({ branchId: branch.id, at: now }),
    now,
  );
  const variantIds = new Map([...ctx.variants.values()].map((e) => [e.variant.sku, e.variant.id]));
  const toppingIds = new Map(
    [...ctx.values.values()]
      .filter((value) => ctx.groups.get(value.optionGroupId)?.code === "TOPPING")
      .map((value) => [value.code, value.id]),
  );

  for (const seed of ORDERS) {
    if (await prisma.order.findUnique({ where: { idempotencyKey: seed.key } })) continue;

    const priced = priceLines(
      ctx,
      seed.lines.map((line) => {
        const variantId = variantIds.get(line.sku);
        if (!variantId) throw new Error(`Unknown SKU ${line.sku}.`);
        return {
          variantId,
          quantity: line.quantity,
          options: (line.toppings ?? []).map((code) => {
            const optionValueId = toppingIds.get(code);
            if (!optionValueId) throw new Error(`Unknown topping ${code}.`);
            return { optionValueId };
          }),
        };
      }),
    );
    if (!priced.isValid)
      throw new Error(
        `Seed order ${seed.key} has invalid lines at CN01: ${JSON.stringify(priced)}`,
      );

    const customer = seed.customerPhone ? customers.get(seed.customerPhone) : undefined;
    const tier = customer?.member ? tierForPoints(customer.points) : null;
    const lines = priced.lines.map((line) => {
      if (!line.snapshot || line.lineTotalVnd === null) throw new Error("Unpriced seed line.");
      return { snapshot: line.snapshot, quantity: line.quantity, lineTotalVnd: line.lineTotalVnd };
    });
    const totals = computeTotals({
      channel: "ONLINE",
      lineTotalsVnd: lines.map((line) => line.lineTotalVnd),
      tier,
      shipping: { feeVnd: 15000, freeFromVnd: 150000 },
    });

    const createdAt = new Date(now.getTime() - seed.minutesAgo * 60_000);
    const date = businessDate(createdAt);
    const sequence = await prisma.orderSequence.upsert({
      where: { branchId_businessDate: { branchId: branch.id, businessDate: dateOnly(date) } },
      update: { lastValue: { increment: 1 } },
      create: { branchId: branch.id, businessDate: dateOnly(date), lastValue: 1 },
    });

    const path = pathTo(seed.status);
    const at = (step: number) => new Date(createdAt.getTime() + step * 2 * 60_000);
    const stepOf = (status: OrderStatus) => path.indexOf(status);
    const reached = (status: OrderStatus) => (stepOf(status) >= 0 ? at(stepOf(status)) : null);
    const completed = seed.status === "COMPLETED";
    const cancelled = seed.status === "CANCELLED";

    const order = await prisma.order.create({
      data: {
        code: orderCode(branch.code, date, sequence.lastValue),
        queueNumber: sequence.lastValue,
        businessDate: dateOnly(date),
        branchId: branch.id,
        channel: "ONLINE",
        status: seed.status,
        cancelReason: cancelled ? "STORE_REJECTED" : null,
        cancelNote: cancelled ? (seed.rejectNote ?? null) : null,
        paymentMethod: "COD",
        paymentStatus: completed ? "PAID" : "UNPAID",
        customerId: customer?.id ?? null,
        memberTier: tier,
        recipientName: seed.recipient.name,
        recipientPhone: seed.recipient.phone,
        deliveryAddress: "12 Nguyễn Huệ, Phường Bến Nghé, Quận 1, TP. Hồ Chí Minh",
        subtotalVnd: totals.subtotalVnd,
        memberDiscountVnd: totals.memberDiscountVnd,
        shippingFeeVnd: totals.shippingFeeVnd,
        totalVnd: totals.totalVnd,
        idempotencyKey: seed.key,
        requestHash: "seed",
        confirmedAt: reached("CONFIRMED"),
        readyAt: reached("READY"),
        completedAt: reached("COMPLETED"),
        cancelledAt: reached("CANCELLED"),
        createdAt,
        items: {
          create: lines.map((line, index) => ({
            lineNo: index + 1,
            variantId: line.snapshot.variantId,
            productId: line.snapshot.productId,
            productCode: line.snapshot.productCode,
            productName: line.snapshot.productName,
            productType: line.snapshot.productType,
            sku: line.snapshot.sku,
            sizeCode: line.snapshot.sizeCode,
            quantity: line.quantity,
            basePriceVnd: line.snapshot.basePriceVnd,
            unitPriceVnd: line.snapshot.unitPriceVnd,
            lineTotalVnd: line.lineTotalVnd,
            discountVnd: totals.lineDiscountsVnd[index] ?? 0,
            comboItems: line.snapshot.comboItems,
            options: {
              create: line.snapshot.options.map((option, position) => ({
                optionValueId: option.optionValueId,
                optionGroupCode: option.optionGroupCode,
                code: option.code,
                name: option.name,
                quantity: option.quantity,
                unitPriceVnd: option.unitPriceVnd,
                isDefaultApplied: option.isDefaultApplied,
                sortOrder: position + 1,
              })),
            },
          })),
        },
        events: {
          create: path.map((status, step) => ({
            fromStatus: step === 0 ? null : (path[step - 1] ?? null),
            toStatus: status,
            actorType: step === 0 ? (customer ? "CUSTOMER" : "SYSTEM") : "STAFF",
            actorId: step === 0 ? (customer?.id ?? null) : SEED_STAFF_ID,
            reason: step === 0 ? "CREATED" : status === "CANCELLED" ? "STORE_REJECTED" : null,
            note: status === "CANCELLED" ? (seed.rejectNote ?? "") : "",
            createdAt: at(step),
          })),
        },
      },
    });

    if (completed) {
      await prisma.payment.create({
        data: {
          orderId: order.id,
          method: "COD",
          status: "SUCCEEDED",
          amountVnd: totals.totalVnd,
          createdById: SEED_STAFF_ID,
          createdAt: at(stepOf("COMPLETED")),
          completedAt: at(stepOf("COMPLETED")),
        },
      });
      const earned = pointsEarned(totals.totalVnd);
      if (customer?.member && earned > 0)
        await prisma.loyaltyTransaction.create({
          data: { customerId: customer.id, orderId: order.id, type: "EARN", points: earned },
        });
    }

    if (seed.pendingCancelReason && customer)
      await prisma.orderCancelRequest.create({
        data: { orderId: order.id, customerId: customer.id, reason: seed.pendingCancelReason },
      });
  }
}
