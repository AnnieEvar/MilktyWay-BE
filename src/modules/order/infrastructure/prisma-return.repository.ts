/** Prisma implementation of the RET-01..06 data access. */
import { Prisma, type PrismaClient } from "../../../generated/prisma/client.js";
import { AppError, notFound } from "../../../shared/application/errors.js";
import { HOLDING_STATUSES } from "../domain/returns.js";
import { DEFAULT_SPEND_PER_POINT_VND, pointsEarned } from "../domain/totals.js";
import type {
  LineUse,
  RefundPlanPart,
  ReplacementLine,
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

/** Key prefix of return refunds made before `return_reference_id`: sales-return:<return>:<payment>. */
export const LEGACY_REFUND_KEY = "sales-return:";

const MILLI = 1000;
const milli = (value: string | number | Prisma.Decimal) =>
  Math.round(Number(value.toString()) * MILLI);
const fromMilli = (value: number) => (value / MILLI).toFixed(3);

const named = (user: { id: string; fullName: string } | null) =>
  user ? { id: user.id, name: user.fullName } : null;
const vietnamDay = (date: string, plusDays = 0) => {
  const start = new Date(`${date}T00:00:00+07:00`);
  return new Date(start.getTime() + plusDays * 86_400_000);
};

export function createPrismaReturnRepository(db: Database): ReturnRepository {
  async function toRecord(row: ReturnRow): Promise<ReturnRecord> {
    const refunds = await db.refund.findMany({
      where: {
        OR: [
          { returnReferenceId: row.id },
          ...(row.refundIds.length ? [{ id: { in: row.refundIds } }] : []),
          // Refunds made before return references existed (key of the first RET release).
          {
            returnReferenceId: null,
            idempotencyKey: { startsWith: `${LEGACY_REFUND_KEY}${row.id}:` },
            payment: { orderId: row.orderId },
          },
        ],
      },
      select: {
        id: true,
        paymentId: true,
        amountVnd: true,
        createdAt: true,
        returnReferenceId: true,
      },
      orderBy: { createdAt: "asc" },
    });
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
      refundPlan: row.refundPlan as unknown as RefundPlanPart[],
      replacementLines: row.replacementLines as unknown as ReplacementLine[],
      replacementSubtotalVnd: row.replacementSubtotalVnd,
      replacementTotalVnd: row.replacementTotalVnd,
      replacementOrder: row.replacementOrder,
      requestedBy: { id: row.requestedBy.id, name: row.requestedBy.fullName },
      decidedBy: named(row.decidedBy),
      decidedAt: row.decidedAt,
      decisionNote: row.decisionNote,
      completedBy: named(row.completedBy),
      completedAt: row.completedAt,
      refunds: refunds.map(({ returnReferenceId, ...refund }) => ({
        ...refund,
        referenced: returnReferenceId === row.id,
      })),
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
      requestHash: row.requestHash,
      lockVersion: row.lockVersion,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  }

  /** Money of each payment reserved by APPROVED returns and not refunded yet. */
  async function reserved(paymentIds: string[], exceptReturnId?: string) {
    if (!paymentIds.length) return new Map<string, number>();
    const rows = await db.$queryRaw<{ payment_id: string; reserved: bigint }[]>`
      SELECT part->>'paymentId' AS payment_id, sum((part->>'amountVnd')::int)::bigint AS reserved
      FROM sales_returns sr, jsonb_array_elements(sr.refund_plan) AS part
      WHERE sr.status = 'APPROVED'
        AND part->>'paymentId' = ANY(${paymentIds}::text[])
        AND (${exceptReturnId ?? null}::uuid IS NULL OR sr.return_id <> ${exceptReturnId ?? null}::uuid)
        AND NOT EXISTS (
          SELECT 1 FROM refunds r
          WHERE r.payment_id = (part->>'paymentId')::uuid
            AND (r.return_reference_id = sr.return_id
              OR r.refund_id = ANY(sr.refund_ids)
              OR r.idempotency_key = 'sales-return:' || sr.return_id::text || ':' || r.payment_id::text)
        )
      GROUP BY 1`;
    return new Map(rows.map((row) => [row.payment_id, Number(row.reserved)]));
  }

  const holdingWhere = (orderId: string, excludeReturnId?: string) => ({
    orderId,
    status: { in: [...HOLDING_STATUSES] },
    ...(excludeReturnId ? { id: { not: excludeReturnId } } : {}),
  });

  return {
    async lockOrder(orderId, exceptReturnId) {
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
      const holds = await reserved(
        order.payments.map((payment) => payment.id),
        exceptReturnId,
      );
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
          refundableVnd: Math.max(
            0,
            payment.amountVnd -
              payment.refunds.reduce((sum, row) => sum + row.amountVnd, 0) -
              (holds.get(payment.id) ?? 0),
          ),
        })),
      };
    },
    async lineUse(orderId, excludeReturnId) {
      const lines = await db.salesReturnLine.findMany({
        where: { salesReturn: holdingWhere(orderId, excludeReturnId) },
        select: {
          orderItemId: true,
          quantity: true,
          amountVnd: true,
          salesReturn: { select: { status: true } },
        },
      });
      const use = new Map<string, LineUse>();
      for (const line of lines) {
        const row = use.get(line.orderItemId) ?? {
          returned: 0,
          held: 0,
          returnedVnd: 0,
          heldVnd: 0,
        };
        if (line.salesReturn.status === "COMPLETED") {
          row.returned += line.quantity;
          row.returnedVnd += line.amountVnd;
        } else {
          row.held += line.quantity;
          row.heldVnd += line.amountVnd;
        }
        use.set(line.orderItemId, row);
      }
      return use;
    },
    async restockableLots(orderId, excludeReturnId) {
      const issued = await db.inventoryMovement.findMany({
        where: { referenceId: orderId, kind: "USE" },
        include: {
          lot: {
            select: {
              code: true,
              inventoryItemId: true,
              inventoryItem: {
                select: { code: true, name: true, baseUnit: { select: { code: true } } },
              },
            },
          },
        },
        orderBy: { createdAt: "asc" },
      });
      if (!issued.length) return [];
      const postings = await db.customerReturnStockPosting.findMany({
        where: { orderId },
        select: { id: true },
      });
      const returnedRows = postings.length
        ? await db.inventoryMovement.groupBy({
            by: ["lotId"],
            where: { referenceId: { in: postings.map((row) => row.id) }, kind: "CUSTOMER_RETURN" },
            _sum: { quantity: true },
          })
        : [];
      const returned = new Map(
        returnedRows.map((row) => [row.lotId, milli(row._sum.quantity ?? 0)]),
      );
      // Lots named by RESTOCK lines of returns that are not posted yet.
      const open = await db.salesReturnLine.findMany({
        where: {
          disposition: "RESTOCK",
          salesReturn: {
            orderId,
            status: { in: ["PENDING", "APPROVED"] },
            ...(excludeReturnId ? { id: { not: excludeReturnId } } : {}),
          },
        },
        select: { stockItems: true },
      });
      const held = new Map<string, number>();
      for (const line of open)
        for (const item of line.stockItems as unknown as ReturnStockItem[])
          held.set(item.lotId, (held.get(item.lotId) ?? 0) + milli(item.quantity));
      return issued.map((movement) => {
        const issuedMilli = -milli(movement.quantity);
        const returnedMilli = returned.get(movement.lotId) ?? 0;
        const heldMilli = held.get(movement.lotId) ?? 0;
        return {
          lotId: movement.lotId,
          lotCode: movement.lot.code,
          inventoryItemId: movement.lot.inventoryItemId,
          itemCode: movement.lot.inventoryItem.code,
          itemName: movement.lot.inventoryItem.name,
          unitCode: movement.lot.inventoryItem.baseUnit.code,
          issuedQuantity: fromMilli(issuedMilli),
          returnedQuantity: fromMilli(returnedMilli),
          heldQuantity: fromMilli(heldMilli),
          maxQuantity: fromMilli(Math.max(0, issuedMilli - returnedMilli - heldMilli)),
        };
      });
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
    async findByKey(requestedById, key) {
      const row = await db.salesReturn.findFirst({
        where: { requestedById, idempotencyKey: key },
        include: returnInclude,
      });
      return row ? toRecord(row) : null;
    },
    async create({ lines, replacementLines, ...input }) {
      await db.salesReturn.create({
        data: {
          ...input,
          replacementLines: replacementLines.map((line) => ({
            ...line,
            options: line.options.map((option) => ({ ...option })),
          })),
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
    async update(id, guard, { refundPlan, ...patch }) {
      const { count } = await db.salesReturn.updateMany({
        where: { id, lockVersion: guard.lockVersion, status: guard.status },
        data: {
          ...patch,
          ...(refundPlan ? { refundPlan: refundPlan.map((part) => ({ ...part })) } : {}),
          lockVersion: { increment: 1 },
          updatedAt: new Date(),
        },
      });
      return count === 1;
    },
    shift: (id) =>
      db.cashShift
        .findUnique({
          where: { id },
          select: { id: true, closedAt: true, terminal: { select: { branchId: true } } },
        })
        .then((row) =>
          row ? { id: row.id, branchId: row.terminal.branchId, closedAt: row.closedAt } : null,
        ),
    async replacementOrder(orderId, returnId) {
      const order = await db.order.findUnique({
        where: { id: orderId },
        select: {
          id: true,
          branchId: true,
          status: true,
          paymentStatus: true,
          subtotalVnd: true,
          items: {
            select: {
              variantId: true,
              quantity: true,
              options: {
                select: {
                  optionValueId: true,
                  quantity: true,
                  isDefaultApplied: true,
                  unitPriceVnd: true,
                },
              },
            },
          },
        },
      });
      if (!order) return null;
      const linked = await db.salesReturn.count({
        where: { replacementOrderId: orderId, id: { not: returnId } },
      });
      return { ...order, linked: linked > 0 };
    },
    async stockPosted(returnId) {
      return (await db.customerReturnStockPosting.count({ where: { id: returnId } })) > 0;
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
          loyaltySpendPerPointVnd: true,
          payments: { select: { refunds: { select: { amountVnd: true } } } },
        },
      });
      const refunded = order.payments
        .flatMap((payment) => payment.refunds)
        .reduce((sum, row) => sum + row.amountVnd, 0);
      // The rate the order earned at; orders earned before it was stored used the default.
      const rate = order.loyaltySpendPerPointVnd ?? DEFAULT_SPEND_PER_POINT_VND;
      const target =
        order.paymentStatus === "REFUNDED"
          ? 0
          : Math.min(earned.points, pointsEarned(Math.max(0, order.totalVnd - refunded), rate));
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
