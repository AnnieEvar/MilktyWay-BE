import { Prisma, type PrismaClient } from "../../../generated/prisma/client.js";
import { notFound } from "../../../shared/application/errors.js";
import { paError } from "../domain/payment.js";
import type { OrderRepository } from "../../order/index.js";
import type {
  PaymentRepository,
  PaymentUnitOfWork,
} from "../application/ports/payment.repository.js";

import { postCustomerReturnStock } from "../../inventory/infrastructure/customer-return-stock.js";

type Database = PrismaClient | Prisma.TransactionClient;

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
            openingCashVnd: row.openingCashVnd,
            closingCashVnd: row.closingCashVnd,
          }
        : null;
    },
    refundByKey: (idempotencyKey) => db.refund.findUnique({ where: { idempotencyKey } }),
    refunds: (paymentId) =>
      db.refund.findMany({ where: { paymentId }, orderBy: { createdAt: "asc" } }),
    createRefund: (data) => db.refund.create({ data }),
    async reservedForReturns(paymentId, exceptReturnId) {
      const rows = await db.$queryRaw<{ reserved: bigint | null }[]>`
        SELECT sum((part->>'amountVnd')::int)::bigint AS reserved
        FROM sales_returns sr, jsonb_array_elements(sr.refund_plan) AS part
        WHERE sr.status = 'APPROVED'
          AND part->>'paymentId' = ${paymentId}
          AND (${exceptReturnId ?? null}::uuid IS NULL OR sr.return_id <> ${exceptReturnId ?? null}::uuid)
          AND NOT EXISTS (
            SELECT 1 FROM refunds r
            WHERE r.payment_id = ${paymentId}::uuid
              AND (r.return_reference_id = sr.return_id
                OR r.refund_id = ANY(sr.refund_ids)
                OR r.idempotency_key = 'sales-return:' || sr.return_id::text || ':' || r.payment_id::text)
          )`;
      return Number(rows[0]?.reserved ?? 0);
    },
    async holdApprovedReturn(returnId) {
      const rows = await db.$queryRaw<{ held: bigint; known: bigint }[]>`
        WITH hit AS (
          UPDATE sales_returns SET updated_at = now()
          WHERE return_id = ${returnId}::uuid AND status = 'APPROVED'
          RETURNING 1
        )
        SELECT (SELECT count(*) FROM hit) AS held,
               (SELECT count(*) FROM sales_returns WHERE return_id = ${returnId}::uuid) AS known`;
      const row = rows[0];
      return Boolean(row && (row.held > 0n || row.known === 0n));
    },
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
                payments: createPrismaPaymentRepository(tx),
                orders: orders(tx),
                postReturnStock: (input) => postCustomerReturnStock(tx, input),
              }),
            { isolationLevel: "Serializable", timeout: 15_000 },
          );
        } catch (error) {
          if (error instanceof Prisma.PrismaClientKnownRequestError) {
            const serialization =
              error.code === "P2034" ||
              (error.code === "P2010" && /40001|could not serialize/i.test(error.message));
            if ((serialization || error.code === "P2002") && attempt < 3) continue;
            if (serialization || error.code === "P2002")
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
