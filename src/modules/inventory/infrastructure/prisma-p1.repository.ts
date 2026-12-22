import { Prisma, type PrismaClient } from "../../../generated/prisma/client.js";
import { AppError } from "../../../shared/application/errors.js";
import { decimal, scaled } from "../domain/stock.js";
import type { P1Repository, ShortageScope } from "../domain/p1.js";
import { createPrismaInventoryReports } from "./prisma-inventory-reports.js";
import { z } from "zod";

type Database = PrismaClient | Prisma.TransactionClient;
const page = (input: { page: number; pageSize: number }) => ({
  skip: (input.page - 1) * input.pageSize,
  take: input.pageSize,
});
const visibleShortage = (scope: ShortageScope): Prisma.InventoryShortageWhereInput =>
  scope.branchIds === null && scope.warehouseIds === null
    ? {}
    : {
        OR: [
          { branchId: { in: scope.branchIds ?? [] } },
          { warehouseId: { in: scope.warehouseIds ?? [] } },
        ],
      };
const shortageView = (row: Prisma.InventoryShortageGetPayload<object>) => ({
  ...row,
  priority: z.enum(["NORMAL", "URGENT"]).parse(row.priority),
  quantityNeeded: row.quantityNeeded?.toFixed(3) ?? null,
});
const returnInclude = { lines: { orderBy: { id: "asc" as const } } } as const;
const returnView = (
  row: Prisma.InventorySupplierReturnGetPayload<{ include: typeof returnInclude }>,
) => ({
  ...row,
  creditVnd: row.creditVnd.toFixed(2),
  lines: row.lines.map((line) => ({
    ...line,
    quantity: line.quantity.toFixed(3),
    creditVnd: line.creditVnd.toFixed(2),
  })),
});
const conflict = () =>
  new AppError(409, "IN_VERSION_CONFLICT", "Chứng từ đã thay đổi. Tải lại dữ liệu.");
export function createPrismaP1Repository(db: Database): P1Repository {
  return {
    ...createPrismaInventoryReports(db),
    async shortageReferences(input) {
      if (
        input.branchId &&
        !(await db.branch.findFirst({
          where: { id: input.branchId, isActive: true },
          select: { id: true },
        }))
      )
        return false;
      if (
        input.warehouseId &&
        !(await db.warehouse.findFirst({
          where: { id: input.warehouseId, isActive: true },
          select: { id: true },
        }))
      )
        return false;
      if (
        input.inventoryItemId &&
        !(await db.inventoryItem.findFirst({
          where: { id: input.inventoryItemId, isActive: true },
          select: { id: true },
        }))
      )
        return false;
      if (
        input.productId &&
        !(await db.product.findFirst({
          where: { id: input.productId, status: "ACTIVE" },
          select: { id: true },
        }))
      )
        return false;
      return true;
    },
    async findShortageByRequest(clientRequestId) {
      const row = await db.inventoryShortage.findUnique({ where: { clientRequestId } });
      return row ? shortageView(row) : null;
    },
    async createShortage(input, actorId) {
      return shortageView(
        await db.inventoryShortage.create({ data: { ...input, reportedBy: actorId } }),
      );
    },
    async listShortages(scope, input) {
      const where: Prisma.InventoryShortageWhereInput = {
        AND: [visibleShortage(scope)],
        ...(input.branchId ? { branchId: input.branchId } : {}),
        ...(input.warehouseId ? { warehouseId: input.warehouseId } : {}),
        ...(input.status ? { status: input.status } : {}),
      };
      return {
        items: (
          await db.inventoryShortage.findMany({
            where,
            ...page(input),
            orderBy: [{ createdAt: "desc" }, { id: "asc" }],
          })
        ).map(shortageView),
        total: await db.inventoryShortage.count({ where }),
      };
    },
    async findShortage(id, scope) {
      const row = await db.inventoryShortage.findFirst({
        where: { id, AND: [visibleShortage(scope)] },
      });
      return row ? shortageView(row) : null;
    },
    async updateShortage(id, input, actorId) {
      const changed = await db.inventoryShortage.updateMany({
        where: { id, lockVersion: input.lockVersion, status: { in: ["OPEN", "ACKNOWLEDGED"] } },
        data: {
          status: input.status,
          resolution: input.resolution,
          handledBy: actorId,
          lockVersion: { increment: 1 },
        },
      });
      if (!changed.count) throw conflict();
      return shortageView(await db.inventoryShortage.findUniqueOrThrow({ where: { id } }));
    },
    async findReturnSource(id) {
      const row = await db.inventoryReceiptLine.findUnique({
        where: { id },
        include: { receipt: { select: { purchaseOrderId: true } } },
      });
      if (!row) return null;
      const returned = await db.inventorySupplierReturnLine.aggregate({
        where: { receiptLineId: id, document: { status: "CONFIRMED" } },
        _sum: { quantity: true },
      });
      return {
        id: row.id,
        lotId: row.lotId,
        purchaseOrderId: row.receipt.purchaseOrderId,
        purchaseLineId: row.purchaseLineId,
        quantity: row.quantity.toFixed(3),
        qualityAtReceipt: row.qualityAtReceipt,
        returnedQuantity: returned._sum.quantity?.toFixed(3) ?? "0.000",
      };
    },
    async createSupplierReturn({ lines, lots, ...input }) {
      return returnView(
        await db.inventorySupplierReturn.create({
          data: {
            code: input.code,
            purchaseOrderId: input.purchaseOrderId,
            warehouseId: input.warehouseId,
            settlement: input.settlement,
            reason: input.reason,
            createdBy: input.createdBy,
            lines: {
              create: lines.map((line) => {
                const lotId = lots[line.receiptLineId];
                if (!lotId)
                  throw new AppError(422, "IN_RECEIPT_LINE_INVALID", "Dòng kiểm nhận không có lô.");
                return { ...line, lotId };
              }),
            },
          },
          include: returnInclude,
        }),
      );
    },
    async findSupplierReturn(id, scope) {
      const row = await db.inventorySupplierReturn.findFirst({
        where: {
          id,
          ...(scope.warehouseIds === null ? {} : { warehouseId: { in: scope.warehouseIds } }),
        },
        include: returnInclude,
      });
      return row ? returnView(row) : null;
    },
    async listSupplierReturns(scope, input) {
      const where: Prisma.InventorySupplierReturnWhereInput = {
        AND: [scope.warehouseIds === null ? {} : { warehouseId: { in: scope.warehouseIds } }],
        ...(input.warehouseId ? { warehouseId: input.warehouseId } : {}),
        ...(input.purchaseOrderId ? { purchaseOrderId: input.purchaseOrderId } : {}),
        ...(input.status ? { status: input.status } : {}),
      };
      return {
        items: (
          await db.inventorySupplierReturn.findMany({
            where,
            ...page(input),
            include: returnInclude,
            orderBy: [{ createdAt: "desc" }, { id: "asc" }],
          })
        ).map(returnView),
        total: await db.inventorySupplierReturn.count({ where }),
      };
    },
    async updateSupplierReturn(id, lockVersion, status, actorId, credits, now) {
      const creditVnd = decimal(
        Object.values(credits).reduce((sum, value) => sum + scaled(value, 2), 0n),
        2,
      );
      const changed = await db.inventorySupplierReturn.updateMany({
        where: { id, lockVersion, status: "DRAFT" },
        data: {
          status,
          creditVnd,
          ...(status === "CONFIRMED" ? { confirmedBy: actorId, confirmedAt: now } : {}),
          lockVersion: { increment: 1 },
        },
      });
      if (!changed.count) throw conflict();
      for (const [lineId, amount] of Object.entries(credits))
        await db.inventorySupplierReturnLine.update({
          where: { id: lineId },
          data: { creditVnd: amount },
        });
      return returnView(
        await db.inventorySupplierReturn.findUniqueOrThrow({
          where: { id },
          include: returnInclude,
        }),
      );
    },
    async creditPurchaseLine(id, quantity, amount) {
      await db.inventoryPurchaseLine.update({
        where: { id },
        data: { creditedQuantity: { increment: quantity }, creditedVnd: { increment: amount } },
      });
    },
    async reopenPurchaseLine(id, quantity) {
      const changed = await db.inventoryPurchaseLine.updateMany({
        where: { id, receivedQuantity: { gte: quantity } },
        data: { receivedQuantity: { decrement: quantity } },
      });
      if (!changed.count) throw conflict();
    },
    async purchaseLineCredits(purchaseOrderId) {
      return (
        await db.inventoryPurchaseLine.findMany({
          where: { purchaseOrderId },
          select: { id: true, creditedQuantity: true, creditedVnd: true },
        })
      ).map((row) => ({
        ...row,
        creditedQuantity: row.creditedQuantity.toFixed(3),
        creditedVnd: row.creditedVnd.toFixed(2),
      }));
    },
    async updatePurchaseFinancials(id, lockVersion, creditVnd, refundedVnd) {
      const changed = await db.inventoryPurchaseOrder.updateMany({
        where: { id, lockVersion },
        data: { creditVnd, refundedVnd, lockVersion: { increment: 1 } },
      });
      if (!changed.count) throw conflict();
    },
    async createSupplierRefund(purchaseOrderId, input, actorId) {
      const row = await db.inventorySupplierRefund.create({
        data: {
          code: input.code,
          purchaseOrderId,
          amount: input.amount,
          reason: input.reason,
          recordedBy: actorId,
        },
      });
      return { ...row, amount: row.amount.toFixed(2) };
    },
    async listSupplierRefunds(purchaseOrderId) {
      return (
        await db.inventorySupplierRefund.findMany({
          where: { purchaseOrderId },
          orderBy: [{ createdAt: "desc" }, { id: "asc" }],
        })
      ).map((row) => ({ ...row, amount: row.amount.toFixed(2) }));
    },
  };
}
