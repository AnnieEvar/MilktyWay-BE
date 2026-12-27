import { Prisma, type PrismaClient } from "../../../generated/prisma/client.js";
import { notFound } from "../../../shared/application/errors.js";
import { paError } from "../domain/payment.js";
import { hasPendingHandover } from "../../branch/domain/handover-state.js";
import type { OrderRepository } from "../../order/index.js";
import type {
  PaymentRepository,
  ReturnRepository,
  PaymentUnitOfWork,
} from "../application/ports/payment.repository.js";

import { postCustomerReturnStock } from "../../inventory/infrastructure/customer-return-stock.js";

type Database = PrismaClient | Prisma.TransactionClient;
const returnActor = { select: { id: true, fullName: true, employeeCode: true } } as const;
const returnActors = {
  createdBy: returnActor,
  decidedBy: returnActor,
  completedBy: returnActor,
} as const;

function returnRepository(db: Database): ReturnRepository {
  return {
    byKey: (idempotencyKey) =>
      db.salesReturn.findUnique({ where: { idempotencyKey }, include: returnActors }),
    async audit(input) {
      await db.auditLog.create({
        data: {
          ...input,
          targetType: "SALES_RETURN",
          details: input.details as Prisma.InputJsonValue,
        },
      });
    },
    history: (id) =>
      db.auditLog.findMany({
        where: { targetType: "SALES_RETURN", targetId: id },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        select: {
          id: true,
          action: true,
          reason: true,
          actorId: true,
          createdAt: true,
          details: true,
        },
      }),
    active: (orderId, excludeId) =>
      db.salesReturn.findMany({
        where: {
          orderId,
          status: { in: ["APPROVED", "COMPLETED"] },
          ...(excludeId ? { id: { not: excludeId } } : {}),
        },
      }),
    find: (id) => db.salesReturn.findUnique({ where: { id }, include: returnActors }),
    create: (data) => db.salesReturn.create({ data, include: returnActors }),
    update: (id, lockVersion, data) =>
      db.salesReturn.update({
        where: { id, lockVersion },
        data: { ...data, lockVersion: { increment: 1 } },
        include: returnActors,
      }),
    async list(q, page, pageSize) {
      const where = {
        order: {
          ...(q.branchIds ? { branchId: { in: q.branchIds } } : {}),
          ...(q.orderCode ? { code: q.orderCode } : {}),
        },
        ...(q.id ? { id: q.id } : {}),
        ...(q.orderId ? { orderId: q.orderId } : {}),
        ...(q.status ? { status: q.status } : {}),
        createdAt: {
          ...(q.from ? { gte: new Date(q.from) } : {}),
          ...(q.to ? { lte: new Date(q.to) } : {}),
        },
      };
      const data = await db.salesReturn.findMany({
        where,
        include: returnActors,
        orderBy: [{ createdAt: "desc" }, { id: "asc" }],
        take: pageSize,
        skip: (page - 1) * pageSize,
      });
      return { data, meta: { page, pageSize, total: await db.salesReturn.count({ where }) } };
    },
  };
}
export function createPrismaPaymentRepository(db: Database): PaymentRepository {
  return {
    find: (id) => db.payment.findUnique({ where: { id } }),
    byKey: (idempotencyKey) => db.payment.findUnique({ where: { idempotencyKey } }),
    list: (orderId) =>
      db.payment.findMany({ where: { orderId }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] }),
    create: (data) => db.payment.create({ data }),
    async finish(id, status, completedAt, failureReason, cash) {
      const changed = await db.payment.updateMany({
        where: { id, status: "PENDING" },
        data: { status, completedAt, failureReason, ...cash },
      });
      if (changed.count !== 1) throw paError("PA_STATE_CHANGED", "Giao dịch đã thay đổi.");
    },
    async findShift(id) {
      const row = await db.cashShift.findUnique({ where: { id }, include: { terminal: true } });
      return row
        ? {
            id: row.id,
            terminalId: row.terminalId,
            branchId: row.terminal.branchId,
            closedAt: row.closedAt,
            currentTerminal: row.terminal.archivedAt === null,
            handoverPending: hasPendingHandover(row.handover) && !row.closedAt,
            openingCashVnd: row.openingCashVnd,
            closingCashVnd: row.closingCashVnd,
          }
        : null;
    },
    refundByKey: (idempotencyKey) => db.refund.findUnique({ where: { idempotencyKey } }),
    refunds: (paymentId) =>
      db.refund.findMany({ where: { paymentId }, orderBy: { createdAt: "asc" } }),
    createRefund: (data) => db.refund.create({ data }),
    shiftPayments: (shiftId) => db.payment.findMany({ where: { shiftId } }),
    async shiftRefunds(shiftId) {
      const rows = await db.refund.findMany({
        where: { shiftId },
        include: { payment: { select: { method: true } } },
      });
      return rows.map(({ payment, ...row }) => ({ ...row, method: payment.method }));
    },
  };
}

export function createPrismaPaymentUnitOfWork(
  prisma: PrismaClient,
  orders: (tx: Prisma.TransactionClient) => OrderRepository,
): PaymentUnitOfWork {
  return {
    async run(work) {
      for (let attempt = 0; ; attempt++) {
        try {
          return await prisma.$transaction(
            (tx) =>
              work({
                returns: returnRepository(tx),
                payments: createPrismaPaymentRepository(tx),
                orders: orders(tx),
                stockLotItems: (ids) =>
                  tx.inventoryLot.findMany({
                    where: { id: { in: ids } },
                    select: { id: true, inventoryItemId: true },
                  }),
                returnMovements: async (id) =>
                  (
                    await tx.inventoryMovement.findMany({
                      where: { referenceId: id, kind: "CUSTOMER_RETURN" },
                      select: { id: true, lotId: true, quantity: true },
                    })
                  ).map((row) => ({ ...row, quantity: row.quantity.toFixed(3) })),
                postReturnStock: (input) => postCustomerReturnStock(tx, input),
              }),
            { isolationLevel: "Serializable", timeout: 15_000 },
          );
        } catch (error) {
          if (error instanceof Prisma.PrismaClientKnownRequestError) {
            const concurrent =
              error.code === "P2034" ||
              error.code === "P2002" ||
              (error.code === "P2010" && /40001|could not serialize/i.test(error.message));
            if (concurrent && attempt < 3) continue;
            if (concurrent)
              throw paError(
                "PA_CONCURRENT_UPDATE",
                "Giao dịch đang được cập nhật. Vui lòng thử lại.",
              );
            if (error.code === "P2025") throw notFound();
          }
          throw error;
        }
      }
    },
  };
}
