import { Prisma, type PrismaClient } from "../../../generated/prisma/client.js";
import { AppError, notFound } from "../../../shared/application/errors.js";
import { createPrismaCatalogRepository } from "../../catalog/infrastructure/prisma-catalog.repository.js";
import { createPrismaPromotionRepository } from "../../promotion/infrastructure/prisma-promotion.repository.js";
import { hasPendingHandover } from "../../branch/domain/handover-state.js";
import { salesSettings } from "../../auth-users/index.js";
import { createPrismaDraftRepository } from "./prisma-draft.repository.js";
import { consumeStockForOrder } from "../../inventory/infrastructure/order-consumption.js";
import { dateOnly } from "../domain/identity.js";
import type { OrderStatus } from "../domain/order.js";
import type {
  OrderListCriteria,
  OrderRecord,
  OrderRepository,
  OrderSummaryRecord,
  OrderUnitOfWork,
} from "../application/ports/order.repository.js";

type Database = PrismaClient | Prisma.TransactionClient;

const branchSelect = { select: { id: true, code: true, name: true } } as const;
const orderInclude = {
  branch: branchSelect,
  items: { orderBy: { lineNo: "asc" }, include: { options: { orderBy: { sortOrder: "asc" } } } },
  events: { orderBy: { createdAt: "asc" } },
  payments: { orderBy: { createdAt: "asc" } },
  cancelRequests: { orderBy: { createdAt: "asc" } },
  promotions: {
    orderBy: { createdAt: "asc" },
    select: { code: true, name: true, discountType: true, discountVnd: true, status: true },
  },
} as const;
const summarySelect = {
  id: true,
  code: true,
  queueNumber: true,
  branch: branchSelect,
  channel: true,
  status: true,
  paymentMethod: true,
  paymentStatus: true,
  customerName: true,
  customerPhone: true,
  recipientName: true,
  totalVnd: true,
  promotionDiscountVnd: true,
  shiftId: true,
  createdAt: true,
  _count: { select: { items: true } },
  items: { orderBy: { lineNo: "asc" }, take: 1, select: { productName: true } },
  cancelRequests: { where: { status: "PENDING" }, take: 1, select: { id: true } },
} as const;
type SummaryRow = Prisma.OrderGetPayload<{ select: typeof summarySelect }>;

const toSummary = (row: SummaryRow): OrderSummaryRecord => ({
  id: row.id,
  code: row.code,
  queueNumber: row.queueNumber,
  branch: row.branch,
  channel: row.channel,
  status: row.status,
  paymentMethod: row.paymentMethod,
  paymentStatus: row.paymentStatus,
  customerName: row.customerName,
  customerPhone: row.customerPhone,
  recipientName: row.recipientName,
  totalVnd: row.totalVnd,
  promotionDiscountVnd: row.promotionDiscountVnd,
  shiftId: row.shiftId,
  itemCount: row._count.items,
  firstItemName: row.items[0]?.productName ?? null,
  hasPendingCancelRequest: row.cancelRequests.length > 0,
  createdAt: row.createdAt,
});

const countsOf = (rows: { status: OrderStatus; _count: { _all: number } }[]) =>
  Object.fromEntries(rows.map((row) => [row.status, row._count._all])) as Partial<
    Record<OrderStatus, number>
  >;

/** Filters of the staff order list (S2), shared with the report CSV export (RP R9). */
export function orderListWhere(filter: OrderListCriteria): Prisma.OrderWhereInput {
  const q = filter.q?.trim();
  const digits = q?.replace(/\D/g, "") ?? "";
  return {
    ...(filter.branchIds ? { branchId: { in: filter.branchIds } } : {}),
    ...(filter.statuses?.length ? { status: { in: filter.statuses } } : {}),
    ...(filter.channel ? { channel: filter.channel } : {}),
    ...(filter.shiftId ? { shiftId: filter.shiftId } : {}),
    ...(filter.views
      ? {
          AND: [
            {
              OR: [
                { channel: "ONLINE", status: { in: filter.views.online } },
                { channel: { not: "ONLINE" }, status: { in: filter.views.inStore } },
              ],
            },
          ],
        }
      : {}),
    ...(filter.paymentStatus ? { paymentStatus: filter.paymentStatus } : {}),
    ...(filter.from || filter.to
      ? {
          businessDate: {
            ...(filter.from ? { gte: dateOnly(filter.from) } : {}),
            ...(filter.to ? { lte: dateOnly(filter.to) } : {}),
          },
        }
      : {}),
    ...(q
      ? {
          OR: [
            { code: { contains: q, mode: "insensitive" } },
            { customerName: { contains: q, mode: "insensitive" } },
            { recipientName: { contains: q, mode: "insensitive" } },
            ...(digits.length >= 3
              ? [{ customerPhone: { contains: digits } }, { recipientPhone: { contains: digits } }]
              : []),
          ],
        }
      : {}),
  };
}

export function createPrismaOrderRepository(db: Database): OrderRepository {
  const promotions = createPrismaPromotionRepository(db);
  return {
    ...createPrismaDraftRepository(db),
    async manualDiscountPolicy() {
      const settings = await db.operationSettings.findUnique({ where: { id: "sales" } });
      return salesSettings.parse(settings?.value ?? {}).manualDiscount;
    },
    findRulesByCodes: (codes) => promotions.findRulesByCodes(codes),
    activeBranchIds: () => promotions.activeBranchIds(),
    usageFor: (ids, view) => promotions.usageFor(ids, view),
    releaseForOrder: (orderId, at) => promotions.releaseForOrder(orderId, at),
    findBranch: (branchId) =>
      db.branch.findUnique({
        where: { id: branchId },
        select: {
          id: true,
          code: true,
          name: true,
          isActive: true,
          acceptsOnline: true,
          maxPendingOnline: true,
        },
      }),
    async findTerminal(terminalId) {
      const terminal = await db.posTerminal.findUnique({
        where: { id: terminalId },
        select: { id: true, code: true, branchId: true, isActive: true, archivedAt: true },
      });
      return terminal
        ? {
            id: terminal.id,
            code: terminal.code,
            branchId: terminal.branchId,
            isActive: terminal.isActive && terminal.archivedAt === null,
          }
        : null;
    },
    async openShiftIds(terminalId) {
      const shifts = await db.cashShift.findMany({
        where: { terminalId, closedAt: null },
        select: { id: true, handover: true },
      });
      return shifts.filter((shift) => !hasPendingHandover(shift.handover)).map((shift) => shift.id);
    },
    async lockOpenShifts(terminalId) {
      return db.$queryRaw<{ id: string; handoverPending: boolean }[]>`
        SELECT shift_id::text AS id, COALESCE(handover ? 'id', false) AS "handoverPending"
        FROM cash_shifts
        WHERE terminal_id = ${terminalId}::uuid AND closed_at IS NULL
        FOR UPDATE`;
    },
    async openBranchShifts(branchId) {
      const shifts = await db.cashShift.findMany({
        where: { closedAt: null, terminal: { branchId, archivedAt: null, isActive: true } },
        select: { id: true, handover: true, terminal: { select: { code: true } } },
        orderBy: { openedAt: "asc" },
      });
      return shifts
        .filter((shift) => !hasPendingHandover(shift.handover))
        .map((shift) => ({ id: shift.id, terminalCode: shift.terminal.code }));
    },
    loadCatalog: (branchId, at) =>
      createPrismaCatalogRepository(db).loadCatalogData({ branchId, at }),
    loadApprovedRecipes: (input) => createPrismaCatalogRepository(db).loadApprovedRecipes(input),
    findCustomerByPhone: (phone) =>
      db.customer.findUnique({
        where: { phone },
        select: { id: true, phone: true, fullName: true, joinedAt: true },
      }),
    findCustomer: (customerId) =>
      db.customer.findUnique({
        where: { id: customerId },
        select: { id: true, phone: true, fullName: true, joinedAt: true },
      }),
    async pointsBalance(customerId, now = new Date()) {
      const result = await db.loyaltyTransaction.aggregate({
        where: { customerId, OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
        _sum: { points: true },
      });
      return result._sum.points ?? 0;
    },
    countByStatus: (branchId, status) => db.order.count({ where: { branchId, status } }),
    findIdempotency: (key) =>
      db.order.findUnique({
        where: { idempotencyKey: key },
        select: { id: true, requestHash: true },
      }),
    async nextSequence(branchId, businessDate) {
      const rows = await db.$queryRaw<{ last_value: number }[]>(Prisma.sql`
        INSERT INTO order_sequences (branch_id, business_date, last_value)
        VALUES (${branchId}::uuid, ${businessDate}::date, 1)
        ON CONFLICT (branch_id, business_date)
        DO UPDATE SET last_value = order_sequences.last_value + 1
        RETURNING last_value`);
      const value = rows[0]?.last_value;
      if (value === undefined) throw new Error("Order sequence allocation failed.");
      return Number(value);
    },
    async createOrder(order) {
      const { items, event, payment, businessDate, promotions: redemptions, ...fields } = order;
      const created = await db.order.create({
        data: {
          ...fields,
          businessDate: dateOnly(businessDate),
          items: {
            create: items.map(({ options, comboItems, ...item }) => ({
              ...item,
              comboItems: comboItems as Prisma.InputJsonValue,
              options: { create: options },
            })),
          },
          ...(redemptions.length
            ? {
                promotions: {
                  create: redemptions.map((redemption) => ({
                    ...redemption,
                    branchId: fields.branchId,
                    businessDate: dateOnly(businessDate),
                    customerId: fields.customerId,
                  })),
                },
              }
            : {}),
          events: {
            create: {
              ...event,
              fromStatus: null,
              toStatus: fields.status,
              createdAt: fields.createdAt,
            },
          },
          ...(payment
            ? {
                payments: {
                  create: {
                    method: payment.method,
                    status: "SUCCEEDED",
                    amountVnd: payment.amountVnd,
                    tenderedVnd: payment.tenderedVnd,
                    changeVnd: payment.changeVnd,
                    shiftId: payment.shiftId,
                    createdById: payment.createdById,
                    createdAt: payment.at,
                    completedAt: payment.at,
                  },
                },
              }
            : {}),
        },
        select: { id: true },
      });
      return created.id;
    },
    findOrder: (orderId) =>
      db.order.findUnique({
        where: { id: orderId },
        include: orderInclude,
      }) as Promise<OrderRecord | null>,
    async findOrderIdByCode(code) {
      const row = await db.order.findUnique({ where: { code }, select: { id: true } });
      return row?.id ?? null;
    },
    async listOrders(filter) {
      const where = orderListWhere(filter);
      const orderBy: Prisma.OrderOrderByWithRelationInput[] =
        filter.sort === "createdAt"
          ? [{ createdAt: "asc" }]
          : filter.sort === "-totalVnd"
            ? [{ totalVnd: "desc" }, { createdAt: "desc" }]
            : [{ createdAt: "desc" }];
      const rows = await db.order.findMany({
        where,
        orderBy,
        skip: (filter.page - 1) * filter.pageSize,
        take: filter.pageSize,
        select: summarySelect,
      });
      const total = await db.order.count({ where });
      return { items: rows.map(toSummary), total };
    },
    async customerOrders({ customerId, phone, statuses, page, pageSize }) {
      const where: Prisma.OrderWhereInput = {
        OR: [{ customerId }, { recipientPhone: phone }],
        status: { in: statuses },
      };
      const rows = await db.order.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip: (page - 1) * pageSize,
        take: pageSize,
        select: summarySelect,
      });
      const total = await db.order.count({ where });
      return { items: rows.map(toSummary), total };
    },
    async customerOrderCounts({ customerId, phone }) {
      const rows = await db.order.groupBy({
        by: ["status"],
        where: { OR: [{ customerId }, { recipientPhone: phone }] },
        _count: { _all: true },
      });
      return countsOf(rows);
    },
    kitchenQueue: (branchId) =>
      db.order.findMany({
        where: { branchId, status: { in: ["CONFIRMED", "PREPARING", "READY"] } },
        orderBy: [{ confirmedAt: "asc" }, { createdAt: "asc" }],
        include: orderInclude,
      }) as Promise<OrderRecord[]>,
    async statusCounts(branchIds) {
      const rows = await db.order.groupBy({
        by: ["status"],
        where: branchIds ? { branchId: { in: branchIds } } : {},
        _count: { _all: true },
      });
      return countsOf(rows);
    },
    pendingCancelRequestCount: (branchIds) =>
      db.orderCancelRequest.count({
        where: {
          status: "PENDING",
          ...(branchIds ? { order: { branchId: { in: branchIds } } } : {}),
        },
      }),
    async transition(orderId, from, patch) {
      const result = await db.order.updateMany({
        where: { id: orderId, status: from },
        data: { ...patch, lockVersion: { increment: 1 } },
      });
      return result.count === 1;
    },
    async addEvent(orderId, { at, ...event }) {
      await db.orderStatusEvent.create({ data: { ...event, orderId, createdAt: at } });
    },
    async addPayment(orderId, payment) {
      await db.payment.create({
        data: {
          orderId,
          method: payment.method,
          status: "SUCCEEDED",
          amountVnd: payment.amountVnd,
          tenderedVnd: payment.tenderedVnd,
          changeVnd: payment.changeVnd,
          shiftId: payment.shiftId,
          createdById: payment.createdById,
          createdAt: payment.at,
          completedAt: payment.at,
        },
      });
    },
    async earnPoints({ customerId, orderId, points, expiresAt, at }) {
      await db.loyaltyTransaction.create({
        data: {
          customerId,
          orderId,
          type: "EARN",
          points,
          ...(expiresAt ? { expiresAt } : {}),
          ...(at ? { createdAt: at } : {}),
        },
      });
    },
    async orderListTotals(filter) {
      const where: Prisma.OrderWhereInput = {
        AND: [orderListWhere(filter), { status: "COMPLETED" }],
      };
      const [sums, costed, refunds] = await Promise.all([
        db.order.aggregate({
          where,
          _count: { _all: true },
          _sum: {
            subtotalVnd: true,
            memberDiscountVnd: true,
            promotionDiscountVnd: true,
            manualDiscountVnd: true,
            costOfGoodsVnd: true,
          },
        }),
        db.order.aggregate({
          where: { AND: [where, { costOfGoodsVnd: { not: null } }] },
          _sum: { subtotalVnd: true },
        }),
        db.refund.aggregate({ where: { payment: { order: where } }, _sum: { amountVnd: true } }),
      ]);
      return {
        completedCount: sums._count._all,
        grossVnd: sums._sum.subtotalVnd ?? 0,
        discountVnd:
          (sums._sum.memberDiscountVnd ?? 0) +
          (sums._sum.promotionDiscountVnd ?? 0) +
          (sums._sum.manualDiscountVnd ?? 0),
        refundedVnd: refunds._sum.amountVnd ?? 0,
        actualCogsVnd: sums._sum.costOfGoodsVnd ?? 0,
        costedGrossVnd: costed._sum.subtotalVnd ?? 0,
      };
    },
    consumeStock: (input) => consumeStockForOrder(db, input),
    async setCostOfGoods(orderId, costVnd) {
      await db.order.update({ where: { id: orderId }, data: { costOfGoodsVnd: costVnd } });
    },
    async revokeEarnedPoints(orderId, at) {
      const earned = await db.loyaltyTransaction.findFirst({ where: { orderId, type: "EARN" } });
      if (!earned) return;
      const revoked = await db.loyaltyTransaction.findFirst({ where: { orderId, type: "REVOKE" } });
      if (!revoked)
        await db.loyaltyTransaction.create({
          data: {
            customerId: earned.customerId,
            orderId,
            type: "REVOKE",
            points: -earned.points,
            expiresAt: earned.expiresAt,
            note: "Full simulated refund",
            createdAt: at,
          },
        });
    },
    async cancelPendingPayments(orderId, at) {
      await db.payment.updateMany({
        where: { orderId, status: "PENDING" },
        data: { status: "CANCELLED", completedAt: at, failureReason: "ORDER_CANCELLED" },
      });
    },
    async closePendingCancelRequests(orderId, note, at) {
      await db.orderCancelRequest.updateMany({
        where: { orderId, status: "PENDING" },
        data: { status: "REJECTED", reviewedAt: at, reviewNote: note },
      });
    },
    async shiftIsOpen(shiftId) {
      const shift = await db.cashShift.findUnique({
        where: { id: shiftId },
        select: { closedAt: true },
      });
      return shift !== null && shift.closedAt === null;
    },
    async voidPayments(orderId, { at, voidedById }) {
      await db.payment.updateMany({
        where: { orderId, status: "SUCCEEDED" },
        data: { status: "VOIDED", voidedAt: at, voidedById },
      });
    },
    async createCancelRequest({ orderId, customerId, reason, at }) {
      const created = await db.orderCancelRequest.create({
        data: { orderId, customerId, reason, createdAt: at },
        select: { id: true },
      });
      return created.id;
    },
    async findCancelRequest(requestId) {
      const row = await db.orderCancelRequest.findUnique({
        where: { id: requestId },
        select: { id: true, orderId: true, status: true, order: { select: { branchId: true } } },
      });
      return row
        ? { id: row.id, orderId: row.orderId, status: row.status, branchId: row.order.branchId }
        : null;
    },
    async reviewCancelRequest(requestId, { status, reviewedById, at, note }) {
      const result = await db.orderCancelRequest.updateMany({
        where: { id: requestId, status: "PENDING" },
        data: { status, reviewedById, reviewedAt: at, reviewNote: note },
      });
      return result.count === 1;
    },
    async listCancelRequests({ branchIds, status, page, pageSize }) {
      const where: Prisma.OrderCancelRequestWhereInput = {
        status,
        ...(branchIds ? { order: { branchId: { in: branchIds } } } : {}),
      };
      const rows = await db.orderCancelRequest.findMany({
        where,
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: {
          order: {
            select: { id: true, code: true, status: true, totalVnd: true, branchId: true },
          },
        },
      });
      const total = await db.orderCancelRequest.count({ where });
      return { items: rows, total };
    },
    async expiredConfirmations(now, limit) {
      const rows = await db.order.findMany({
        where: {
          OR: [
            { status: "PENDING_CONFIRMATION", confirmDueAt: { lte: now } },
            { status: "AWAITING_PAYMENT", paymentDueAt: { lte: now } },
          ],
        },
        orderBy: { confirmDueAt: "asc" },
        take: limit,
        select: { id: true },
      });
      return rows.map((row) => row.id);
    },
    async audit(entry) {
      await db.auditLog.create({
        data: { ...entry, details: entry.details as Prisma.InputJsonValue },
      });
    },
  };
}

export function createPrismaOrderUnitOfWork(prisma: PrismaClient): OrderUnitOfWork {
  return {
    async run(work) {
      for (let attempt = 0; ; attempt += 1) {
        try {
          return await prisma.$transaction((tx) => work(createPrismaOrderRepository(tx)), {
            isolationLevel: "Serializable",
            timeout: 15_000,
          });
        } catch (error) {
          if (error instanceof Prisma.PrismaClientKnownRequestError) {
            // Raw queries (order numbering) report a serialization failure as P2010 / SQLSTATE 40001.
            const serialization =
              error.code === "P2034" ||
              (error.code === "P2010" && /40001|could not serialize/i.test(error.message));
            if (serialization && attempt < 3) continue;
            if (serialization)
              throw new AppError(
                409,
                "OR_CONCURRENT_UPDATE",
                "Đơn hàng đang được cập nhật đồng thời. Vui lòng thử lại.",
              );
            if (error.code === "P2002")
              throw new AppError(409, "OR_CONFLICT", "Dữ liệu bị trùng với bản ghi đã có.");
            if (error.code === "P2025") throw notFound();
          }
          throw error;
        }
      }
    },
  };
}
