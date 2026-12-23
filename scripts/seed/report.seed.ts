/**
 * Demo data for the report module (doc/modules/report/04-seed-and-acceptance.md §1).
 * Runs after the catalog, order and promotion seeds. Idempotent: a (branch, day) whose first order
 * exists is skipped, members are upserted by phone, expenses are only created once.
 * Prices come from the real pure rules (CA priceLines, OR totals, PM pricePromotions).
 * Never run against production.
 */
import { randomUUID } from "node:crypto";
import type { Prisma, PrismaClient } from "../../src/generated/prisma/client.js";
import { createPrismaCatalogRepository } from "../../src/modules/catalog/infrastructure/prisma-catalog.repository.js";
import { buildCatalogContext, priceLines } from "../../src/modules/catalog/domain/pricing.js";
import { computeTotals, tierForPoints } from "../../src/modules/order/domain/totals.js";
import { businessDate, dateOnly, orderCode } from "../../src/modules/order/domain/identity.js";
import { pricePromotions } from "../../src/modules/promotion/domain/pricing.js";
import { NO_USAGE, type PromotionRule } from "../../src/modules/promotion/domain/promotion.js";

const BRANCHES = ["CN01", "CN02", "CN03"];
const SEED_USER_CODE = "SEED-REPORT";
const PROMOTION_CODE = "KM-THANG";
const CHUNK = 1000;

/** Small deterministic PRNG (mulberry32) so every machine seeds the same data. */
function random(seed: string) {
  let h = 2166136261;
  for (const ch of seed) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  let a = h >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const pick = <T>(rnd: () => number, items: readonly T[]) =>
  items[Math.floor(rnd() * items.length)] as T;
const between = (rnd: () => number, min: number, max: number) =>
  min + Math.floor(rnd() * (max - min + 1));
const addDays = (date: string, days: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
const vnTime = (date: string, minutes: number) =>
  new Date(
    `${date}T${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}:00+07:00`,
  );

/** Peak-heavy hour weights from 07h to 21h. */
const HOURS = [7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21];
const HOUR_WEIGHTS = [6, 9, 7, 4, 8, 10, 7, 4, 4, 5, 8, 9, 10, 8, 4];
function hourOf(rnd: () => number) {
  const total = HOUR_WEIGHTS.reduce((a, b) => a + b, 0);
  let r = rnd() * total;
  for (let i = 0; i < HOURS.length; i += 1) {
    r -= HOUR_WEIGHTS[i] as number;
    if (r < 0) return HOURS[i] as number;
  }
  return 12;
}

const MEMBER_NAMES = ["Anh", "Bình", "Chi", "Dũng", "Giang", "Hà", "Khánh", "Linh", "Minh", "Ngọc"];
const ADDRESSES = [
  "12 Nguyễn Huệ, Quận 1",
  "45 Lê Lợi, Quận 1",
  "88 Võ Văn Tần, Quận 3",
  "210 Trần Hưng Đạo, Quận 5",
];

async function chunks<T>(rows: T[], write: (batch: T[]) => Promise<unknown>) {
  for (let i = 0; i < rows.length; i += CHUNK) await write(rows.slice(i, i + CHUNK));
}

export async function seedReports(
  prisma: PrismaClient,
  options: { days?: number; now?: Date } = {},
) {
  const now = options.now ?? new Date();
  const days = options.days ?? 183;
  const today = businessDate(now);
  const lastDay = addDays(today, -1);
  const firstDay = addDays(lastDay, -(days - 1));

  // --- Seed staff account (locked, cannot log in) used as shift opener and expense author ------
  const seedUser = await prisma.user.upsert({
    where: { employeeCode: SEED_USER_CODE },
    update: {},
    create: {
      employeeCode: SEED_USER_CODE,
      email: "seed-report@milktyway.local",
      fullName: "Dữ liệu demo báo cáo",
      passwordHash: "!locked-seed-account",
      role: "BRANCH_MANAGER",
      status: "LOCKED",
    },
  });

  // --- Demo members spread over the four tiers -----------------------------------------------
  const joinedAt = vnTime(addDays(firstDay, -30), 9 * 60);
  const members: { id: string; phone: string; name: string; points: number }[] = [];
  for (let i = 1; i <= 40; i += 1) {
    const phone = `09120000${String(i).padStart(2, "0")}`;
    const name = `Khách ${MEMBER_NAMES[i % MEMBER_NAMES.length] as string} ${i}`;
    const points = i <= 4 ? 1200 + i * 50 : i <= 10 ? 600 + i * 10 : i <= 22 ? 250 + i : i * 3;
    const customer = await prisma.customer.upsert({
      where: { phone },
      update: {},
      create: { phone, fullName: name, verifiedAt: joinedAt, joinedAt, consentAt: joinedAt },
    });
    if ((await prisma.loyaltyTransaction.count({ where: { customerId: customer.id } })) === 0)
      await prisma.loyaltyTransaction.create({
        data: {
          customerId: customer.id,
          type: "ADJUST",
          points,
          note: "Điểm khởi tạo (demo báo cáo)",
        },
      });
    members.push({ id: customer.id, phone, name, points });
  }

  // --- A promotion with a large budget for the campaign report ----------------------------------
  const milkTea = await prisma.category.findUnique({ where: { code: "milk-tea" } });
  if (!milkTea) throw new Error("Category milk-tea must exist before seeding reports.");
  const promotion =
    (await prisma.promotion.findUnique({ where: { code: PROMOTION_CODE } })) ??
    (await prisma.promotion.create({
      data: {
        code: PROMOTION_CODE,
        name: "Giảm 15% trà sữa (demo báo cáo)",
        status: "ACTIVE",
        discountType: "PERCENT",
        discountValue: 15,
        categoryId: milkTea.id,
        channels: ["COUNTER", "TAKEAWAY", "ONLINE"],
        startsOn: dateOnly(firstDay),
        endsOn: dateOnly(addDays(today, 365)),
        hourFrom: "00:00",
        hourTo: "23:59",
        budgetVnd: 1_000_000_000,
        usageLimit: 1_000_000,
        stackWithMemberTier: true,
        stacking: "STACKABLE",
        priority: 2,
        createdById: seedUser.id,
        activatedAt: vnTime(firstDay, 0),
      },
    }));
  const rule: PromotionRule = {
    id: promotion.id,
    code: promotion.code,
    name: promotion.name,
    status: "ACTIVE",
    discountType: "PERCENT",
    discountValue: 15,
    buyQuantity: null,
    giftQuantity: null,
    productId: null,
    categoryId: milkTea.id,
    minQuantity: 1,
    channels: ["COUNTER", "TAKEAWAY", "ONLINE"],
    branchMode: "ALL",
    branchIds: [],
    startsOn: firstDay,
    endsOn: addDays(today, 365),
    hourFrom: "00:00",
    hourTo: "23:59",
    budgetVnd: 1_000_000_000,
    usageLimit: 1_000_000,
    usageScope: "CHAIN",
    oncePerMember: false,
    stackWithMemberTier: true,
    stacking: "STACKABLE",
    priority: 2,
    lockVersion: promotion.lockVersion,
  };

  // --- Catalog: sellable drinks and toppings ---------------------------------------------------
  const branches = await prisma.branch.findMany({
    where: { code: { in: BRANCHES } },
    include: { terminals: true },
  });
  const ctx = buildCatalogContext(
    await createPrismaCatalogRepository(prisma).loadCatalogData({ branchId: null, at: now }),
    now,
  );
  const drinks = [...ctx.variants.values()]
    .filter(
      ({ product, variant }) =>
        product.type === "DRINK" && product.status === "ACTIVE" && variant.isActive,
    )
    .map(({ variant }) => variant.id);
  const toppings = [...ctx.values.values()]
    .filter((v) => ctx.groups.get(v.optionGroupId)?.code === "TOPPING")
    .map((v) => v.id);
  if (drinks.length === 0) throw new Error("No sellable drinks for the report seed.");

  for (const branch of branches) {
    const terminal = branch.terminals.find((t) => t.code === "Q1");
    if (!terminal)
      throw new Error(`Terminal Q1 of ${branch.code} must exist before seeding reports.`);
    for (let day = firstDay; day <= lastDay; day = addDays(day, 1)) {
      const prefix = `seed-report-${branch.code}-${day}`;
      if (await prisma.order.findUnique({ where: { idempotencyKey: `${prefix}-0001` } })) continue;
      const rnd = random(prefix);
      const shiftId = randomUUID();
      await prisma.cashShift.create({
        data: {
          id: shiftId,
          terminalId: terminal.id,
          openedById: seedUser.id,
          closedById: seedUser.id,
          openedAt: vnTime(day, 6 * 60 + 30),
          closedAt: vnTime(day, 22 * 60 + 30),
          openingCashVnd: 500_000,
          closingCashVnd: 500_000,
        },
      });

      const orders: Prisma.OrderCreateManyInput[] = [];
      const items: Prisma.OrderItemCreateManyInput[] = [];
      const options: Prisma.OrderItemOptionCreateManyInput[] = [];
      const events: Prisma.OrderStatusEventCreateManyInput[] = [];
      const payments: Prisma.PaymentCreateManyInput[] = [];
      const redemptions: Prisma.OrderPromotionCreateManyInput[] = [];
      const count = between(rnd, 15, 35);

      for (let n = 1; n <= count; n += 1) {
        const r = rnd();
        const channel = r < 0.55 ? "COUNTER" : r < 0.7 ? "TAKEAWAY" : "ONLINE";
        const online = channel === "ONLINE";
        const createdAt = vnTime(day, hourOf(rnd) * 60 + between(rnd, 0, 59));
        const lines = Array.from({ length: between(rnd, 1, 3) }, () => ({
          variantId: pick(rnd, drinks),
          quantity: rnd() < 0.75 ? 1 : 2,
          options: rnd() < 0.35 && toppings.length ? [{ optionValueId: pick(rnd, toppings) }] : [],
        }));
        const priced = priceLines(ctx, lines);
        if (!priced.isValid) continue;
        const member = rnd() < 0.3 ? pick(rnd, members) : null;
        const tier = member ? tierForPoints(member.points) : null;
        const lineTotals = priced.lines.map((l) => l.lineTotalVnd ?? 0);
        const base = computeTotals({
          channel,
          lineTotalsVnd: lineTotals,
          tier,
          shipping: { feeVnd: 15_000, freeFromVnd: 150_000 },
        });
        const promo = pricePromotions({
          codes: rnd() < 0.1 ? [PROMOTION_CODE] : [],
          promotions: new Map([[PROMOTION_CODE, rule]]),
          usage: new Map([[rule.id, NO_USAGE]]),
          activeBranchIds: [branch.id],
          branchId: branch.id,
          channel,
          now: { date: day, time: "12:00" },
          hasMember: member !== null,
          lines: priced.lines.map((l, i) => ({
            productId: l.snapshot?.productId ?? null,
            categoryId: l.snapshot
              ? (ctx.products.get(l.snapshot.productId)?.categoryId ?? null)
              : null,
            quantity: l.quantity,
            lineTotalVnd: lineTotals[i] ?? 0,
            valid: l.status === "OK",
          })),
          memberDiscountVnd: base.memberDiscountVnd,
        });
        const total = Math.max(
          0,
          base.subtotalVnd -
            promo.memberDiscountVnd -
            promo.promotionDiscountVnd +
            base.shippingFeeVnd,
        );
        const cancelled = rnd() < 0.03;
        const status = cancelled ? "CANCELLED" : "COMPLETED";
        const id = randomUUID();
        const sequence = 5000 + n;
        const completedAt = new Date(createdAt.getTime() + 15 * 60_000);
        const method = online
          ? "COD"
          : pick(rnd, ["CASH", "CASH", "CARD", "BANK_TRANSFER"] as const);
        orders.push({
          id,
          code: orderCode(branch.code, day, sequence),
          queueNumber: sequence,
          businessDate: dateOnly(day),
          branchId: branch.id,
          channel,
          status,
          cancelReason: cancelled ? "STORE_CANCELLED" : null,
          cancelNote: cancelled ? "Hết nguyên liệu (demo)" : null,
          paymentMethod: method,
          paymentStatus: cancelled ? (online ? "UNPAID" : "VOIDED") : "PAID",
          customerId: member?.id ?? null,
          customerName: member?.name ?? null,
          customerPhone: !online && member ? member.phone : null,
          memberTier: tier,
          recipientName: online ? (member?.name ?? "Khách online") : null,
          recipientPhone: online ? (member?.phone ?? "0909000000") : null,
          deliveryAddress: online ? pick(rnd, ADDRESSES) : null,
          subtotalVnd: base.subtotalVnd,
          memberDiscountVnd: promo.memberDiscountVnd,
          promotionDiscountVnd: promo.promotionDiscountVnd,
          shippingFeeVnd: base.shippingFeeVnd,
          totalVnd: total,
          terminalId: online ? null : terminal.id,
          shiftId: online ? null : shiftId,
          createdById: online ? null : seedUser.id,
          idempotencyKey: `${prefix}-${String(n).padStart(4, "0")}`,
          requestHash: "seed-report",
          confirmedAt: createdAt,
          completedAt: cancelled ? null : completedAt,
          cancelledAt: cancelled ? completedAt : null,
          createdAt,
        });
        priced.lines.forEach((line, index) => {
          const snapshot = line.snapshot;
          if (!snapshot) return;
          const itemId = randomUUID();
          items.push({
            id: itemId,
            orderId: id,
            lineNo: index + 1,
            variantId: snapshot.variantId,
            productId: snapshot.productId,
            productCode: snapshot.productCode,
            productName: snapshot.productName,
            productType: snapshot.productType,
            sku: snapshot.sku,
            sizeCode: snapshot.sizeCode,
            quantity: line.quantity,
            basePriceVnd: snapshot.basePriceVnd,
            unitPriceVnd: snapshot.unitPriceVnd,
            lineTotalVnd: line.lineTotalVnd ?? 0,
            discountVnd:
              (promo.memberLineDiscountsVnd[index] ?? 0) +
              (promo.promotionLineDiscountsVnd[index] ?? 0),
            comboItems: snapshot.comboItems as Prisma.InputJsonValue,
          });
          snapshot.options.forEach((option, position) =>
            options.push({ ...option, orderItemId: itemId, sortOrder: position + 1 }),
          );
        });
        const initial = online ? "PENDING_CONFIRMATION" : "CONFIRMED";
        events.push(
          {
            orderId: id,
            fromStatus: null,
            toStatus: initial,
            actorType: "SYSTEM",
            reason: "CREATED",
            note: "",
            createdAt,
          },
          {
            orderId: id,
            fromStatus: initial,
            toStatus: status,
            actorType: "STAFF",
            actorId: seedUser.id,
            reason: cancelled ? "STORE_CANCELLED" : null,
            note: "",
            createdAt: completedAt,
          },
        );
        if (!cancelled || !online)
          payments.push({
            orderId: id,
            method,
            status: cancelled ? "VOIDED" : "SUCCEEDED",
            amountVnd: total,
            shiftId: online ? null : shiftId,
            createdById: seedUser.id,
            createdAt,
            completedAt: online ? completedAt : createdAt,
            voidedAt: cancelled ? completedAt : null,
            voidedById: cancelled ? seedUser.id : null,
          });
        for (const result of promo.promotions)
          if (result.result === "APPLIED")
            redemptions.push({
              orderId: id,
              promotionId: rule.id,
              branchId: branch.id,
              businessDate: dateOnly(day),
              customerId: member?.id ?? null,
              code: rule.code,
              name: rule.name,
              discountType: "PERCENT",
              promotionVersion: rule.lockVersion,
              discountVnd: result.discountVnd,
              eligibleSubtotalVnd: result.eligibleSubtotalVnd,
              status: cancelled ? "RELEASED" : "APPLIED",
              releasedAt: cancelled ? completedAt : null,
              createdAt,
            });
      }

      await prisma.$transaction(
        async (tx) => {
          await chunks(orders, (batch) => tx.order.createMany({ data: batch }));
          await chunks(items, (batch) => tx.orderItem.createMany({ data: batch }));
          await chunks(options, (batch) => tx.orderItemOption.createMany({ data: batch }));
          await chunks(events, (batch) => tx.orderStatusEvent.createMany({ data: batch }));
          await chunks(payments, (batch) => tx.payment.createMany({ data: batch }));
          await chunks(redemptions, (batch) => tx.orderPromotion.createMany({ data: batch }));
          // A remote database (Supabase) needs more than the 5 s default for one day of orders.
        },
        { timeout: 60_000, maxWait: 15_000 },
      );
    }
  }

  await seedExpenses(prisma, seedUser.id, today);
}

/** 04 §1.2: approved vouchers for CN01/CN02 (6 months) and CN03 (3 months), a few open ones. */
async function seedExpenses(prisma: PrismaClient, authorId: string, today: string) {
  if ((await prisma.expense.count({ where: { createdById: authorId } })) > 0) return;
  const branches = new Map(
    (await prisma.branch.findMany({ where: { code: { in: BRANCHES } } })).map((b) => [b.code, b]),
  );
  const month = (offset: number) => {
    const [y, m] = today.split("-").map(Number) as [number, number];
    return new Date(Date.UTC(y, m - 1 + offset, 1)).toISOString().slice(0, 7);
  };
  const plans: Record<string, Partial<Record<string, number>>> = {
    CN01: {
      RENT: 25_000_000,
      PAYROLL: 30_000_000,
      UTILITIES: 4_000_000,
      MAINTENANCE: 500_000,
      SUPPLIES: 800_000,
      WASTE: 300_000,
    },
    CN02: {
      RENT: 18_000_000,
      PAYROLL: 24_000_000,
      UTILITIES: 3_000_000,
      MAINTENANCE: 400_000,
      SUPPLIES: 600_000,
      WASTE: 200_000,
    },
    CN03: { RENT: 40_000_000, PAYROLL: 35_000_000 },
  };
  const reviewedAt = new Date();
  for (const [code, plan] of Object.entries(plans)) {
    const branch = branches.get(code);
    if (!branch) continue;
    const months = code === "CN03" ? 3 : 6;
    for (let i = months; i >= 1; i -= 1) {
      const m = month(-i);
      if (`${m}-05` < "2026-01-01") continue;
      for (const [category, amount] of Object.entries(plan))
        await createExpense(prisma, branch, {
          category,
          amount: amount as number,
          date: `${m}-05`,
          description: `${category === "RENT" ? "Tiền thuê mặt bằng" : category === "PAYROLL" ? "Lương nhân viên" : "Chi phí vận hành"} tháng ${m.slice(5)}/${m.slice(0, 4)}`,
          authorId,
          status: "APPROVED",
          reviewedAt,
        });
    }
    const yesterday = addDays(today, -1) >= `${month(0)}-01` ? addDays(today, -1) : today;
    await createExpense(prisma, branch, {
      category: "SUPPLIES",
      amount: 750_000,
      date: yesterday,
      description: "Mua ly, nắp, ống hút (chờ duyệt)",
      authorId,
      status: "PENDING",
    });
    if (code === "CN02")
      await createExpense(prisma, branch, {
        category: "MAINTENANCE",
        amount: 1_200_000,
        date: yesterday,
        description: "Sửa máy dập nắp",
        authorId,
        status: "REJECTED",
        reviewedAt,
        note: "Thiếu hóa đơn sửa chữa",
      });
  }
}

async function createExpense(
  prisma: PrismaClient,
  branch: { id: string; code: string },
  input: {
    category: string;
    amount: number;
    date: string;
    description: string;
    authorId: string;
    status: "APPROVED" | "PENDING" | "REJECTED";
    reviewedAt?: Date;
    note?: string;
  },
) {
  const [row] = await prisma.$queryRaw<{ last_value: number }[]>`
    INSERT INTO expense_sequences (branch_id, last_value) VALUES (${branch.id}::uuid, 1)
    ON CONFLICT (branch_id) DO UPDATE SET last_value = expense_sequences.last_value + 1
    RETURNING last_value`;
  const reviewed = input.status !== "PENDING";
  await prisma.expense.create({
    data: {
      code: `PC-${branch.code}-${String(row?.last_value ?? 1).padStart(4, "0")}`,
      branchId: branch.id,
      category: input.category as "RENT",
      amountVnd: BigInt(input.amount),
      expenseDate: dateOnly(input.date),
      description: input.description,
      attachmentName: reviewed ? `${input.category.toLowerCase()}-${input.date}.pdf` : null,
      status: input.status,
      createdById: input.authorId,
      reviewedById: reviewed ? input.authorId : null,
      reviewedAt: reviewed ? (input.reviewedAt ?? new Date()) : null,
      reviewNote: input.note ?? null,
    },
  });
}
