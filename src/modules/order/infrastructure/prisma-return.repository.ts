/** Prisma implementation of the RET-01..06 data access. */
import { Prisma, type PrismaClient } from "../../../generated/prisma/client.js";
import { AppError, notFound } from "../../../shared/application/errors.js";
import { HOLDING_STATUSES } from "../domain/returns.js";
import { pointsEarned } from "../domain/totals.js";
import type {
  ReturnRecord,
  ReturnRepository,
  ReturnStockItem,
  ReturnUnitOfWork,
} from "../application/ports/return.repository.js";

type Database = PrismaClient | Prisma.TransactionClient;

const person = { select: { id: true, fullName: true } } as const;
const returnInclude = {
  order: { select: { code: true } },
  branch: { select: { id: true, code: true, name: true } },
  replacementOrder: { select: { id: true, code: true } },
  requestedBy: person,
  decidedBy: person,
  completedBy: person,
  lines: {
    include: {
      orderItem: { select: { lineNo: true, productName: true, sku: true, quantity: true } },
    },
  },
} as const;
type ReturnRow = Prisma.SalesReturnGetPayload<{ include: typeof returnInclude }>;

const named = (user: { id: string; fullName: string } | null) =>
  user ? { id: user.id, name: user.fullName } : null;
const vietnamDay = (date: string, plusDays = 0) => {
  const start = new Date(`${date}T00:00:00+07:00`);
  return new Date(start.getTime() + plusDays * 86_400_000);
};

export function createPrismaReturnRepository(db: Database): ReturnRepository {
  async function toRecord(row: ReturnRow): Promise<ReturnRecord> {
    const refunds = row.refundIds.length
      ? await db.refund.findMany({
          where: { id: { in: row.refundIds } },
          select: { id: true, paymentId: true, amountVnd: true, createdAt: true },
          orderBy: { createdAt: "asc" },
        })
      : [];
    return {
      id: row.id,
      code: row.code,
      orderId: row.orderId,
      orderCode: row.order.code,
      branch: row.branch,
      status: row.status,
      mode: row.mode,
      reason: row.reason,
      refundVnd: row.refundVnd,
      replacementLines: row.replacementLines,
      replacementTotalVnd: row.replacementTotalVnd,
      replacementOrder: row.replacementOrder,
      requestedBy: { id: row.requestedBy.id, name: row.requestedBy.fullName },
      decidedBy: named(row.decidedBy),
      decidedAt: row.decidedAt,
      decisionNote: row.decisionNote,
      completedBy: named(row.completedBy),
      completedAt: row.completedAt,
      refunds,
      lines: row.lines
        .map((line) => ({
          id: line.id,
          orderItemId: line.orderItemId,
          lineNo: line.orderItem.lineNo,
          productName: line.orderItem.productName,
          sku: line.orderItem.sku,
          orderedQuantity: line.orderItem.quantity,
          quantity: line.quantity,
          amountVnd: line.amountVnd,
          disposition: line.disposition,
          stockItems: line.stockItems as unknown as ReturnStockItem[],
        }))
        .sort((a, b) => a.lineNo - b.lineNo),
      lockVersion: row.lockVersion,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  }

  return {
    async lockOrder(orderId) {
      const locked = await db.$queryRaw<{ id: string }[]>`
        SELECT order_id::text AS id FROM orders WHERE order_id = ${orderId}::uuid FOR UPDATE`;
      if (!locked.length) return null;
      const order = await db.order.findUniqueOrThrow({
        where: { id: orderId },
        include: {
          branch: { select: { code: true } },
          items: { orderBy: { lineNo: "asc" } },
          payments: {
            where: { status: "SUCCEEDED" },
            orderBy: { createdAt: "asc" },
            include: { refunds: { select: { amountVnd: true } } },
          },
        },
      });
      return {
        id: order.id,
        code: order.code,
        branchId: order.branchId,
        branchCode: order.branch.code,
        status: order.status,
        paymentStatus: order.paymentStatus,
        totalVnd: order.totalVnd,
        customerId: order.customerId,
        items: order.items.map((item) => ({
          id: item.id,
          lineNo: item.lineNo,
          productName: item.productName,
          sku: item.sku,
          quantity: item.quantity,
          lineTotalVnd: item.lineTotalVnd,
          discountVnd: item.discountVnd,
        })),
        payments: order.payments.map((payment) => ({
          id: payment.id,
          method: payment.method,
          amountVnd: payment.amountVnd,
          refundableVnd:
            payment.amountVnd - payment.refunds.reduce((sum, row) => sum + row.amountVnd, 0),
        })),
      };
    },
    async takenQuantities(orderId, excludeReturnId) {
      const lines = await db.salesReturnLine.findMany({
        where: {
          salesReturn: {
            orderId,
            status: { in: [...HOLDING_STATUSES] },
            ...(excludeReturnId ? { id: { not: excludeReturnId } } : {}),
          },
        },
        select: { orderItemId: true, quantity: true, salesReturn: { select: { status: true } } },
      });
      const taken = new Map<string, { returned: number; held: number }>();
      for (const line of lines) {
        const use = taken.get(line.orderItemId) ?? { returned: 0, held: 0 };
        if (line.salesReturn.status === "COMPLETED") use.returned += line.quantity;
        else use.held += line.quantity;
        taken.set(line.orderItemId, use);
      }
      return taken;
    },
    async nextSequence(branchId) {
      const rows = await db.$queryRaw<{ last_value: number }[]>`
        INSERT INTO sales_return_sequences (branch_id, last_value) VALUES (${branchId}::uuid, 1)
        ON CONFLICT (branch_id) DO UPDATE SET last_value = sales_return_sequences.last_value + 1
        RETURNING last_value`;
      const value = rows[0]?.last_value;
      if (value === undefined) throw new Error("Return sequence allocation failed.");
      return Number(value);
    },
    async create({ lines, replacementLines, ...input }) {
      await db.salesReturn.create({
        data: {
          ...input,
          replacementLines: replacementLines as Prisma.InputJsonValue,
          lines: {
            create: lines.map((line) => ({
              id: crypto.randomUUID(),
              ...line,
              stockItems: line.stockItems.map((item) => ({ ...item })),
            })),
          },
        },
      });
    },
    async find(id) {
      const row = await db.salesReturn.findUnique({ where: { id }, include: returnInclude });
      return row ? toRecord(row) : null;
    },
    async list(filter) {
      const q = filter.q?.trim();
      const where: Prisma.SalesReturnWhereInput = {
        ...(filter.branchIds ? { branchId: { in: filter.branchIds } } : {}),
        ...(filter.orderId ? { orderId: filter.orderId } : {}),
        ...(filter.status ? { status: filter.status } : {}),
        ...(filter.from || filter.to
          ? {
              createdAt: {
                ...(filter.from ? { gte: vietnamDay(filter.from) } : {}),
                ...(filter.to ? { lt: vietnamDay(filter.to, 1) } : {}),
              },
            }
          : {}),
        ...(q
          ? {
              OR: [
                { code: { contains: q, mode: "insensitive" } },
                { order: { code: { contains: q, mode: "insensitive" } } },
                { order: { customerPhone: { contains: q } } },
              ],
            }
          : {}),
      };
      const [rows, total] = await Promise.all([
        db.salesReturn.findMany({
          where,
          include: returnInclude,
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          skip: (filter.page - 1) * filter.pageSize,
          take: filter.pageSize,
        }),
        db.salesReturn.count({ where }),
      ]);
      return { items: await Promise.all(rows.map(toRecord)), total };
    },
    async update(id, guard, patch) {
      const { count } = await db.salesReturn.updateMany({
        where: { id, lockVersion: guard.lockVersion, status: guard.status },
        data: { ...patch, lockVersion: { increment: 1 }, updatedAt: new Date() },
      });
      return count === 1;
    },
    async replacementOrder(orderId, returnId) {
      const order = await db.order.findUnique({
        where: { id: orderId },
        select: { id: true, branchId: true, status: true },
      });
      if (!order) return null;
      const linked = await db.salesReturn.count({
        where: { replacementOrderId: orderId, id: { not: returnId } },
      });
      return { ...order, linked: linked > 0 };
    },
    async settlePoints(orderId, note, at) {
      const rows = await db.loyaltyTransaction.findMany({ where: { orderId } });
      const earned = rows.find((row) => row.type === "EARN");
      if (!earned) return;
      const order = await db.order.findUniqueOrThrow({
        where: { id: orderId },
        select: {
          totalVnd: true,
          paymentStatus: true,
          payments: { select: { refunds: { select: { amountVnd: true } } } },
        },
      });
      const refunded = order.payments
        .flatMap((payment) => payment.refunds)
        .reduce((sum, row) => sum + row.amountVnd, 0);
      const target =
        order.paymentStatus === "REFUNDED"
          ? 0
          : pointsEarned(Math.max(0, order.totalVnd - refunded));
      const current = rows.reduce((sum, row) => sum + row.points, 0);
      if (current === target) return;
      // One ADJUST row per order (unique order/type): later returns move it.
      const adjust = rows.find((row) => row.type === "ADJUST");
      if (adjust) {
        await db.loyaltyTransaction.update({
          where: { id: adjust.id },
          data: { points: adjust.points + target - current, note, createdAt: at },
        });
        return;
      }
      await db.loyaltyTransaction.create({
        data: {
          customerId: earned.customerId,
          orderId,
          type: "ADJUST",
          points: target - current,
          expiresAt: earned.expiresAt,
          note,
          createdAt: at,
        },
      });
    },
    async audit(entry) {
      await db.auditLog.create({
        data: {
          ...entry,
          targetType: "SALES_RETURN",
          details: entry.details as Prisma.InputJsonValue,
        },
      });
    },
  };
}

export function createPrismaReturnUnitOfWork(prisma: PrismaClient): ReturnUnitOfWork {
  return {
    async run(work) {
      for (let attempt = 0; ; attempt += 1) {
        try {
          return await prisma.$transaction((tx) => work(createPrismaReturnRepository(tx)), {
            isolationLevel: "Serializable",
            timeout: 15_000,
          });
        } catch (error) {
          if (error instanceof Prisma.PrismaClientKnownRequestError) {
            const serialization =
              error.code === "P2034" ||
              (error.code === "P2010" && /40001|could not serialize/i.test(error.message));
            if (serialization && attempt < 3) continue;
            if (serialization)
              throw new AppError(
                409,
                "OR_CONCURRENT_UPDATE",
                "Phiếu trả hàng đang được cập nhật đồng thời. Vui lòng thử lại.",
              );
            if (error.code === "P2025") throw notFound();
          }
          throw error;
        }
      }
    },
  };
}
