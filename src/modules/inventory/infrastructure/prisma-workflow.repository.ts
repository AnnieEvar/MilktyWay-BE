import { Prisma, type PrismaClient } from "../../../generated/prisma/client.js";
import { AppError } from "../../../shared/application/errors.js";
import { inventoryNameKey } from "../domain/inventory.js";
import { decimal, scaled, type StockScope, type StockQuery } from "../domain/stock.js";
import { settingsValue, type WorkflowRepository, type PrepRecipe } from "../domain/workflows.js";
import type { WorkflowQuery } from "../domain/workflows.js";
import { assertFileAttachable } from "../../../shared/infrastructure/storage/private-files.js";
import { lotInclude, lotView, receiptInclude, receiptView } from "./prisma-stock.repository.js";
import { z } from "zod";
import { purchaseBalance } from "../domain/p1.js";

import { withStaffName, withStaffNames } from "./staff-names.js";

type Database = PrismaClient | Prisma.TransactionClient;
const date = (value: string) => new Date(`${value}T00:00:00.000Z`);
const day = (value: Date) => value.toISOString().slice(0, 10);
const page = (input: { page: number; pageSize: number }) => ({
  skip: (input.page - 1) * input.pageSize,
  take: input.pageSize,
});
const inScope = (scope: StockScope) =>
  scope.warehouseIds === null ? {} : { warehouseId: { in: scope.warehouseIds } };
const queryWhere = (scope: StockScope, input: StockQuery & { status?: string | undefined }) => ({
  AND: [inScope(scope), ...(input.warehouseId ? [{ warehouseId: input.warehouseId }] : [])],
  ...(input.q ? { code: { contains: input.q, mode: "insensitive" as const } } : {}),
  ...(input.status ? { status: input.status } : {}),
});
const dateRange = (input: WorkflowQuery) => {
  if (input.dateFrom && input.dateTo && input.dateFrom > input.dateTo)
    throw new AppError(
      422,
      "IN_DATE_RANGE_INVALID",
      "Ngày bắt đầu phải trước hoặc bằng ngày kết thúc.",
    );
  return {
    ...(input.dateFrom ? { gte: date(input.dateFrom) } : {}),
    ...(input.dateTo ? { lte: date(input.dateTo) } : {}),
  };
};
const conflict = () =>
  new AppError(
    409,
    "IN_VERSION_CONFLICT",
    "Chứng từ đã thay đổi hoặc đã chuyển trạng thái. Tải lại dữ liệu.",
  );
const supplierView = ({ nameKey: _key, ...row }: Prisma.InventorySupplierGetPayload<object>) => ({
  ...row,
  partnerSince: day(row.partnerSince),
});
const purchaseInclude = { lines: { orderBy: { id: "asc" as const } } } as const;
const purchaseView = (
  row: Prisma.InventoryPurchaseOrderGetPayload<{ include: typeof purchaseInclude }>,
) => ({
  ...row,
  orderDate: day(row.orderDate),
  expectedDelivery: day(row.expectedDelivery),
  discount: row.discount.toFixed(2),
  shipping: row.shipping.toFixed(2),
  tax: row.tax.toFixed(2),
  paid: row.paid.toFixed(2),
  subtotal: row.subtotal.toFixed(2),
  total: row.total.toFixed(2),
  creditVnd: row.creditVnd.toFixed(2),
  refundedVnd: row.refundedVnd.toFixed(2),
  ...purchaseBalance({
    total: row.total.toFixed(2),
    paid: row.paid.toFixed(2),
    creditVnd: row.creditVnd.toFixed(2),
    refundedVnd: row.refundedVnd.toFixed(2),
  }),
  lines: row.lines.map((line) => ({
    ...line,
    orderedQuantity: line.orderedQuantity.toFixed(3),
    receivedQuantity: line.receivedQuantity.toFixed(3),
    remainingQuantity: decimal(
      scaled(line.orderedQuantity.toFixed(3), 3) - scaled(line.receivedQuantity.toFixed(3), 3),
    ),
    unitPrice: line.unitPrice.toFixed(6),
  })),
});
const recipeSnapshot = z.object({
  id: z.uuid(),
  code: z.string(),
  versionNo: z.number().int(),
  outputItemId: z.uuid(),
  yieldQuantity: z.string(),
  items: z.array(z.object({ inventoryItemId: z.uuid(), quantity: z.string() })),
});
const batchInclude = { inputs: { orderBy: { id: "asc" as const } } } as const;
const batchView = (row: Prisma.InventoryBatchGetPayload<{ include: typeof batchInclude }>) => ({
  ...row,
  recipeSnapshot: recipeSnapshot.parse(row.recipeSnapshot),
  plannedQuantity: row.plannedQuantity.toFixed(3),
  actualQuantity: row.actualQuantity?.toFixed(3) ?? null,
  wasteQuantity: row.wasteQuantity?.toFixed(3) ?? null,
  expiryDate: row.expiryDate ? day(row.expiryDate) : null,
  inputs: row.inputs.map((line) => ({
    ...line,
    plannedQuantity: line.plannedQuantity.toFixed(3),
    actualQuantity: line.actualQuantity?.toFixed(3) ?? null,
  })),
});
const transferInclude = { lines: { orderBy: { id: "asc" as const } } } as const;
const transferView = (
  row: Prisma.InventoryTransferGetPayload<{ include: typeof transferInclude }>,
) => ({
  ...row,
  date: day(row.date),
  lines: row.lines.map((line) => ({
    ...line,
    proposedQuantity: line.proposedQuantity.toFixed(3),
    sentQuantity: line.sentQuantity.toFixed(3),
    receivedQuantity: line.receivedQuantity?.toFixed(3) ?? null,
    shortQuantity:
      line.receivedQuantity === null
        ? null
        : decimal(
            scaled(line.sentQuantity.toFixed(3), 3) - scaled(line.receivedQuantity.toFixed(3), 3),
          ),
  })),
});
const planInclude = { lines: { orderBy: { id: "asc" as const } } } as const;
const planView = (row: Prisma.InventoryPlanGetPayload<{ include: typeof planInclude }>) => ({
  ...row,
  date: day(row.date),
  lines: row.lines.map((line) => ({
    ...line,
    quantity: line.quantity.toFixed(3),
    approvedQuantity: line.approvedQuantity?.toFixed(3) ?? null,
  })),
});
const fixedView = (row: Prisma.InventoryFixedPlanGetPayload<object>) => ({
  ...row,
  fixedQuantity: row.fixedQuantity.toFixed(3),
});
const overrideView = (row: Prisma.InventoryPlanOverrideGetPayload<object>) => ({
  ...row,
  extraQuantity: row.extraQuantity.toFixed(3),
  startDate: day(row.startDate),
  endDate: day(row.endDate),
});
const reconciliationView = (row: Prisma.InventoryReconciliationGetPayload<object>) => ({
  ...row,
  date: day(row.date),
});

export function createPrismaWorkflowRepository(db: Database): WorkflowRepository {
  const batchActors = { operatorName: "operatorId", approverName: "approverId" } as const;
  const transferActors = {
    senderName: "senderId",
    receiverName: "receiverId",
    resolverName: "resolvedBy",
  } as const;
  const reconciliationActors = {
    openerName: "openerId",
    countedByName: "countedBy",
    approvedByName: "approvedBy",
  } as const;
  return {
    async listSuppliers(input) {
      const where = input.q
        ? {
            OR: [
              { code: { contains: input.q, mode: "insensitive" as const } },
              { nameKey: { contains: inventoryNameKey(input.q) } },
            ],
          }
        : {};
      return {
        items: (
          await db.inventorySupplier.findMany({
            where,
            ...page(input),
            orderBy: [{ nameKey: "asc" }, { id: "asc" }],
          })
        ).map(supplierView),
        total: await db.inventorySupplier.count({ where }),
      };
    },
    async findSupplier(id) {
      const row = await db.inventorySupplier.findUnique({ where: { id } });
      return row ? supplierView(row) : null;
    },
    async createSupplier(input) {
      return supplierView(
        await db.inventorySupplier.create({
          data: {
            ...input,
            nameKey: inventoryNameKey(input.name),
            partnerSince: date(input.partnerSince),
          },
        }),
      );
    },
    async updateSupplier(id, { lockVersion, ...input }) {
      const result = await db.inventorySupplier.updateMany({
        where: { id, lockVersion },
        data: {
          ...input,
          nameKey: inventoryNameKey(input.name),
          partnerSince: date(input.partnerSince),
          lockVersion: { increment: 1 },
        },
      });
      if (!result.count) throw conflict();
      return supplierView(await db.inventorySupplier.findUniqueOrThrow({ where: { id } }));
    },
    async listPurchases(scope, input) {
      const where = {
        ...queryWhere(scope, input),
        orderDate: dateRange(input),
        ...(input.inventoryItemId
          ? { lines: { some: { inventoryItemId: input.inventoryItemId } } }
          : {}),
        ...(input.supplierId ? { supplierId: input.supplierId } : {}),
      };
      return {
        items: (
          await db.inventoryPurchaseOrder.findMany({
            where,
            include: purchaseInclude,
            ...page(input),
            orderBy: [{ createdAt: "desc" }, { id: "asc" }],
          })
        ).map(purchaseView),
        total: await db.inventoryPurchaseOrder.count({ where }),
      };
    },
    async findPurchase(id, scope) {
      const row = await db.inventoryPurchaseOrder.findFirst({
        where: { id, ...inScope(scope) },
        include: purchaseInclude,
      });
      return row ? purchaseView(row) : null;
    },
    async createPurchase({ lines, ...input }) {
      return purchaseView(
        await db.inventoryPurchaseOrder.create({
          data: {
            ...input,
            orderDate: date(input.orderDate),
            expectedDelivery: date(input.expectedDelivery),
            lines: { create: lines },
          },
          include: purchaseInclude,
        }),
      );
    },
    async updatePurchaseState(id, lockVersion, status, paid) {
      const result = await db.inventoryPurchaseOrder.updateMany({
        where: { id, lockVersion },
        data: { status, ...(paid !== undefined ? { paid } : {}), lockVersion: { increment: 1 } },
      });
      if (!result.count) throw conflict();
      return purchaseView(
        await db.inventoryPurchaseOrder.findUniqueOrThrow({
          where: { id },
          include: purchaseInclude,
        }),
      );
    },
    async receivePurchase(order, input, actorId) {
      if (input.attachmentFileId)
        await assertFileAttachable(db, input.attachmentFileId, actorId, "RECEIPT");
      const receipt = await db.inventoryReceipt.create({
        data: {
          code: input.code,
          warehouseId: order.warehouseId,
          purchaseOrderId: order.id,
          document: input.document,
          attachmentFileId: input.attachmentFileId ?? null,
          note: input.note,
          receivedBy: actorId,
        },
      });
      for (const line of input.lines) {
        const orderLine = order.lines.find((item) => item.id === line.purchaseLineId);
        if (!orderLine)
          throw new AppError(422, "IN_PURCHASE_LINE_NOT_FOUND", "Dòng hàng không thuộc đơn mua.");
        let lotId: string | null = null;
        if (scaled(line.receivedQuantity, 3) > 0n) {
          const lot = await db.inventoryLot.create({
            data: {
              code: line.lotCode,
              inventoryItemId: orderLine.inventoryItemId,
              warehouseId: order.warehouseId,
              manufactureDate: line.manufactureDate ? date(line.manufactureDate) : null,
              expiryDate: line.expiryDate ? date(line.expiryDate) : null,
              quantity: line.receivedQuantity,
              unitCost: orderLine.unitPrice,
              quality: line.quality,
            },
          });
          lotId = lot.id;
          await db.inventoryMovement.create({
            data: {
              lotId,
              kind: "RECEIPT",
              quantity: line.receivedQuantity,
              balanceAfter: line.receivedQuantity,
              referenceId: receipt.id,
              actorId,
              reason: input.document,
            },
          });
        }
        await db.inventoryReceiptLine.create({
          data: {
            receiptId: receipt.id,
            lotId,
            purchaseLineId: orderLine.id,
            quantity: line.receivedQuantity,
            note: line.note || input.note,
            qualityAtReceipt: line.quality,
          },
        });
        if (line.quality === "PASS")
          await db.inventoryPurchaseLine.update({
            where: { id: orderLine.id },
            data: { receivedQuantity: { increment: line.receivedQuantity } },
          });
      }
      return receiptView(
        await db.inventoryReceipt.findUniqueOrThrow({
          where: { id: receipt.id },
          include: receiptInclude,
        }),
      );
    },
    async findPrepRecipe(id): Promise<PrepRecipe | null> {
      const row = await db.recipe.findFirst({
        where: {
          id,
          status: "APPROVED",
          targetType: "INVENTORY_ITEM",
          outputItem: { isActive: true, kind: "PREPARED" },
        },
        include: { items: true },
      });
      if (!row?.outputItemId) return null;
      return {
        id: row.id,
        code: row.code,
        versionNo: row.versionNo,
        outputItemId: row.outputItemId,
        yieldQuantity: row.yieldQuantity.toFixed(3),
        items: row.items.map((line) => ({
          inventoryItemId: line.inventoryItemId,
          quantity: line.quantity.toFixed(3),
        })),
      };
    },
    async listBatches(scope, input) {
      const where = {
        ...queryWhere(scope, input),
        startedAt: {
          ...(input.dateFrom ? { gte: new Date(`${input.dateFrom}T00:00:00+07:00`) } : {}),
          ...(input.dateTo
            ? { lt: new Date(new Date(`${input.dateTo}T00:00:00+07:00`).getTime() + 86_400_000) }
            : {}),
        },
        ...(input.inventoryItemId
          ? {
              OR: [
                { outputLot: { inventoryItemId: input.inventoryItemId } },
                { inputs: { some: { lot: { inventoryItemId: input.inventoryItemId } } } },
              ],
            }
          : {}),
      };
      dateRange(input);
      return {
        items: await withStaffNames(
          db,
          (
            await db.inventoryBatch.findMany({
              where,
              ...page(input),
              include: batchInclude,
              orderBy: [{ startedAt: "desc" }, { id: "asc" }],
            })
          ).map(batchView),
          batchActors,
        ),
        total: await db.inventoryBatch.count({ where }),
      };
    },
    async findBatch(id, scope) {
      const row = await db.inventoryBatch.findFirst({
        where: { id, ...inScope(scope) },
        include: batchInclude,
      });
      return row ? await withStaffName(db, batchView(row), batchActors) : null;
    },
    async traceBatch(id, scope) {
      const batch = await db.inventoryBatch.findFirst({
        where: { id, ...inScope(scope) },
        include: { inputs: true, outputLot: { include: lotInclude } },
      });
      if (!batch) throw new AppError(404, "IN_BATCH_NOT_FOUND", "Không tìm thấy mẻ.");
      const inputLots = await db.inventoryLot.findMany({
        where: {
          id: { in: batch.inputs.map((line) => line.lotId) },
          ...(scope.warehouseIds === null ? {} : { warehouseId: { in: scope.warehouseIds } }),
        },
        include: lotInclude,
      });
      const transfers = batch.outputLotId
        ? await db.inventoryTransfer.findMany({
            where: {
              lines: { some: { lotId: batch.outputLotId } },
              ...(scope.warehouseIds === null
                ? {}
                : {
                    OR: [
                      { sourceId: { in: scope.warehouseIds } },
                      { destinationId: { in: scope.warehouseIds } },
                    ],
                  }),
            },
            include: transferInclude,
            orderBy: [{ date: "desc" }, { id: "asc" }],
          })
        : [];
      return {
        inputLots: inputLots.map(lotView),
        outputLot: batch.outputLot ? lotView(batch.outputLot) : null,
        transfers: await withStaffNames(db, transfers.map(transferView), transferActors),
      };
    },
    async createBatch({ sourceWarehouseId: _source, inputs, recipeSnapshot: snapshot, ...input }) {
      return await withStaffName(
        db,
        batchView(
          await db.inventoryBatch.create({
            data: { ...input, recipeSnapshot: { ...snapshot }, inputs: { create: inputs } },
            include: batchInclude,
          }),
        ),
        batchActors,
      );
    },
    async updateBatch(id, lockVersion, patch) {
      const result = await db.inventoryBatch.updateMany({
        where: { id, lockVersion },
        data: {
          ...patch,
          ...(patch.expiryDate ? { expiryDate: date(patch.expiryDate) } : {}),
          lockVersion: { increment: 1 },
        },
      });
      if (!result.count) throw conflict();
      return await withStaffName(
        db,
        batchView(
          await db.inventoryBatch.findUniqueOrThrow({ where: { id }, include: batchInclude }),
        ),
        batchActors,
      );
    },
    async completeBatchInputs(batchId) {
      const rows = await db.inventoryBatchInput.findMany({ where: { batchId } });
      for (const row of rows)
        await db.inventoryBatchInput.update({
          where: { id: row.id },
          data: { actualQuantity: row.plannedQuantity },
        });
    },
    async createLot(input) {
      return lotView(
        await db.inventoryLot.create({
          data: {
            ...input,
            manufactureDate: input.manufactureDate ? date(input.manufactureDate) : null,
            expiryDate: input.expiryDate ? date(input.expiryDate) : null,
          },
          include: lotInclude,
        }),
      );
    },
    async listTransfers(scope, input) {
      const visible =
        scope.warehouseIds === null
          ? {}
          : {
              OR: [
                { sourceId: { in: scope.warehouseIds } },
                { destinationId: { in: scope.warehouseIds } },
              ],
            };
      const where = {
        date: dateRange(input),
        ...(input.inventoryItemId
          ? { lines: { some: { lot: { inventoryItemId: input.inventoryItemId } } } }
          : {}),
        AND: [
          visible,
          ...(input.warehouseId
            ? [{ OR: [{ sourceId: input.warehouseId }, { destinationId: input.warehouseId }] }]
            : []),
        ],
        ...(input.status ? { status: input.status } : {}),
        ...(input.q ? { code: { contains: input.q, mode: "insensitive" as const } } : {}),
      };
      return {
        items: await withStaffNames(
          db,
          (
            await db.inventoryTransfer.findMany({
              where,
              ...page(input),
              include: transferInclude,
              orderBy: [{ date: "desc" }, { id: "asc" }],
            })
          ).map(transferView),
          transferActors,
        ),
        total: await db.inventoryTransfer.count({ where }),
      };
    },
    async findTransfer(id, scope) {
      const row = await db.inventoryTransfer.findFirst({
        where: {
          id,
          ...(scope.warehouseIds === null
            ? {}
            : {
                OR: [
                  { sourceId: { in: scope.warehouseIds } },
                  { destinationId: { in: scope.warehouseIds } },
                ],
              }),
        },
        include: transferInclude,
      });
      return row ? await withStaffName(db, transferView(row), transferActors) : null;
    },
    async createTransfer({ lines, ...input }) {
      return await withStaffName(
        db,
        transferView(
          await db.inventoryTransfer.create({
            data: { ...input, date: date(input.date), lines: { create: lines } },
            include: transferInclude,
          }),
        ),
        transferActors,
      );
    },
    async updateTransfer(id, lockVersion, patch) {
      const result = await db.inventoryTransfer.updateMany({
        where: { id, lockVersion },
        data: { ...patch, lockVersion: { increment: 1 } },
      });
      if (!result.count) throw conflict();
      return await withStaffName(
        db,
        transferView(
          await db.inventoryTransfer.findUniqueOrThrow({
            where: { id },
            include: transferInclude,
          }),
        ),
        transferActors,
      );
    },
    async dispatchTransferLines(transferId) {
      const lines = await db.inventoryTransferLine.findMany({ where: { transferId } });
      for (const line of lines)
        await db.inventoryTransferLine.update({
          where: { id: line.id },
          data: { sentQuantity: line.proposedQuantity },
        });
    },
    async receiveTransferLine(id, receivedQuantity, destinationLotId) {
      await db.inventoryTransferLine.update({
        where: { id },
        data: { receivedQuantity, destinationLotId },
      });
    },
    async listPlans(scope, input) {
      const where = {
        ...queryWhere(scope, input),
        date: dateRange(input),
        ...(input.inventoryItemId
          ? { lines: { some: { inventoryItemId: input.inventoryItemId } } }
          : {}),
      };
      return {
        items: (
          await db.inventoryPlan.findMany({
            where,
            ...page(input),
            include: planInclude,
            orderBy: [{ date: "desc" }, { id: "asc" }],
          })
        ).map(planView),
        total: await db.inventoryPlan.count({ where }),
      };
    },
    async findPlan(id, scope) {
      const row = await db.inventoryPlan.findFirst({
        where: { id, ...inScope(scope) },
        include: planInclude,
      });
      return row ? planView(row) : null;
    },
    async planDispatchedQuantities(id) {
      const lines = await db.inventoryTransferLine.findMany({
        where: {
          transfer: { planId: id, status: { in: ["IN_TRANSIT", "RECEIVED", "DISCREPANCY"] } },
        },
        select: { sentQuantity: true, lot: { select: { inventoryItemId: true } } },
      });
      const totals = new Map<string, bigint>();
      for (const line of lines)
        totals.set(
          line.lot.inventoryItemId,
          (totals.get(line.lot.inventoryItemId) ?? 0n) + scaled(line.sentQuantity.toFixed(3), 3),
        );
      return [...totals].map(([inventoryItemId, quantity]) => ({
        inventoryItemId,
        quantity: decimal(quantity),
      }));
    },
    async createPlan({ lines, ...input }) {
      return planView(
        await db.inventoryPlan.create({
          data: { ...input, date: date(input.date), lines: { create: lines } },
          include: planInclude,
        }),
      );
    },
    async updatePlan(id, lockVersion, status, approvedBy) {
      const result = await db.inventoryPlan.updateMany({
        where: { id, lockVersion },
        data: { status, ...(approvedBy ? { approvedBy } : {}), lockVersion: { increment: 1 } },
      });
      if (!result.count) throw conflict();
      return planView(
        await db.inventoryPlan.findUniqueOrThrow({ where: { id }, include: planInclude }),
      );
    },
    async approvePlanLine(id, approvedQuantity) {
      await db.inventoryPlanLine.update({ where: { id }, data: { approvedQuantity } });
    },
    async listFixedPlans(scope, input) {
      const where = {
        AND: [inScope(scope), ...(input.warehouseId ? [{ warehouseId: input.warehouseId }] : [])],
        ...(input.inventoryItemId ? { inventoryItemId: input.inventoryItemId } : {}),
      };
      return {
        items: (
          await db.inventoryFixedPlan.findMany({ where, ...page(input), orderBy: { id: "asc" } })
        ).map(fixedView),
        total: await db.inventoryFixedPlan.count({ where }),
      };
    },
    async findFixedPlan(warehouseId, inventoryItemId) {
      const row = await db.inventoryFixedPlan.findUnique({
        where: { warehouseId_inventoryItemId: { warehouseId, inventoryItemId } },
      });
      return row ? fixedView(row) : null;
    },
    async saveFixedPlan({ lockVersion, ...input }, actorId) {
      if (lockVersion === null)
        return fixedView(
          await db.inventoryFixedPlan.create({ data: { ...input, updatedBy: actorId } }),
        );
      const result = await db.inventoryFixedPlan.updateMany({
        where: {
          warehouseId: input.warehouseId,
          inventoryItemId: input.inventoryItemId,
          lockVersion,
        },
        data: { ...input, updatedBy: actorId, lockVersion: { increment: 1 } },
      });
      if (!result.count) throw conflict();
      return fixedView(
        await db.inventoryFixedPlan.findUniqueOrThrow({
          where: {
            warehouseId_inventoryItemId: {
              warehouseId: input.warehouseId,
              inventoryItemId: input.inventoryItemId,
            },
          },
        }),
      );
    },
    async listOverrides(scope, input) {
      const where = {
        AND: [inScope(scope), ...(input.warehouseId ? [{ warehouseId: input.warehouseId }] : [])],
        ...(input.status ? { status: input.status } : {}),
        ...(input.inventoryItemId ? { inventoryItemId: input.inventoryItemId } : {}),
      };
      return {
        items: (
          await db.inventoryPlanOverride.findMany({
            where,
            ...page(input),
            orderBy: [{ startDate: "desc" }, { id: "asc" }],
          })
        ).map(overrideView),
        total: await db.inventoryPlanOverride.count({ where }),
      };
    },
    async findOverride(id, scope) {
      const row = await db.inventoryPlanOverride.findFirst({ where: { id, ...inScope(scope) } });
      return row ? overrideView(row) : null;
    },
    async createOverride(input, actorId) {
      return overrideView(
        await db.inventoryPlanOverride.create({
          data: {
            ...input,
            startDate: date(input.startDate),
            endDate: date(input.endDate),
            createdBy: actorId,
          },
        }),
      );
    },
    async updateOverride(id, lockVersion, status) {
      const result = await db.inventoryPlanOverride.updateMany({
        where: { id, lockVersion },
        data: { status, lockVersion: { increment: 1 } },
      });
      if (!result.count) throw conflict();
      return overrideView(await db.inventoryPlanOverride.findUniqueOrThrow({ where: { id } }));
    },
    async getSettings() {
      const row = await db.inventorySettings.findUnique({ where: { id: "inventory" } });
      return row
        ? { ...row, value: settingsValue.parse(row.value) }
        : { id: "inventory", value: settingsValue.parse({}), lockVersion: null };
    },
    async receivingBranchesExist(ids) {
      return (await db.branch.count({ where: { id: { in: ids }, isActive: true } })) === ids.length;
    },
    async saveSettings({ lockVersion, value }) {
      if (lockVersion === null) {
        const row = await db.inventorySettings.create({ data: { id: "inventory", value } });
        return { ...row, value: settingsValue.parse(row.value) };
      }
      const result = await db.inventorySettings.updateMany({
        where: { id: "inventory", lockVersion },
        data: { value, lockVersion: { increment: 1 } },
      });
      if (!result.count) throw conflict();
      const row = await db.inventorySettings.findUniqueOrThrow({ where: { id: "inventory" } });
      return { ...row, value: settingsValue.parse(row.value) };
    },
    async listReconciliations(scope, input) {
      const where = {
        date: dateRange(input),
        AND: [inScope(scope), ...(input.warehouseId ? [{ warehouseId: input.warehouseId }] : [])],
        ...(input.status ? { status: input.status } : {}),
      };
      return {
        items: await withStaffNames(
          db,
          (
            await db.inventoryReconciliation.findMany({
              where,
              ...page(input),
              orderBy: [{ date: "desc" }, { id: "asc" }],
            })
          ).map(reconciliationView),
          reconciliationActors,
        ),
        total: await db.inventoryReconciliation.count({ where }),
      };
    },
    async findReconciliation(id, scope) {
      const row = await db.inventoryReconciliation.findFirst({ where: { id, ...inScope(scope) } });
      return row ? await withStaffName(db, reconciliationView(row), reconciliationActors) : null;
    },
    async createReconciliation(input) {
      return await withStaffName(
        db,
        reconciliationView(
          await db.inventoryReconciliation.create({
            data: { ...input, date: date(input.date) },
          }),
        ),
        reconciliationActors,
      );
    },
    async updateReconciliation(id, lockVersion, status, approvedBy) {
      const result = await db.inventoryReconciliation.updateMany({
        where: { id, lockVersion },
        data: { status, ...(approvedBy ? { approvedBy } : {}), lockVersion: { increment: 1 } },
      });
      if (!result.count) throw conflict();
      return await withStaffName(
        db,
        reconciliationView(await db.inventoryReconciliation.findUniqueOrThrow({ where: { id } })),
        reconciliationActors,
      );
    },
    async staffAssignedToWarehouse(userId, warehouseId) {
      const warehouse = await db.warehouse.findUnique({ where: { id: warehouseId } });
      if (!warehouse) return false;
      return !!(await db.user.findFirst({
        where: {
          id: userId,
          status: "ACTIVE",
          OR: [
            { role: "ADMIN" },
            {
              assignments: {
                some: {
                  endedAt: null,
                  OR: [
                    { warehouseId },
                    ...(warehouse.branchId ? [{ branchId: warehouse.branchId }] : []),
                  ],
                },
              },
            },
          ],
        },
        select: { id: true },
      }));
    },
    async replaceReconciliation(id, lockVersion, input) {
      const changed = await db.inventoryReconciliation.updateMany({
        where: { id, lockVersion, status: "DRAFT" },
        data: { ...input, lockVersion: { increment: 1 } },
      });
      if (!changed.count) throw conflict();
      return await withStaffName(
        db,
        reconciliationView(await db.inventoryReconciliation.findUniqueOrThrow({ where: { id } })),
        reconciliationActors,
      );
    },
    async deleteReconciliation(id, lockVersion) {
      const deleted = await db.inventoryReconciliation.deleteMany({
        where: { id, lockVersion, status: { in: ["DRAFT", "PENDING"] } },
      });
      if (!deleted.count) throw conflict();
    },
    async deleteDraftCounts(ids) {
      const deleted = await db.inventoryCount.deleteMany({
        where: { id: { in: ids }, status: "PENDING" },
      });
      if (deleted.count !== ids.length) throw conflict();
    },
    async countBelongsToReconciliation(id) {
      return !!(await db.inventoryReconciliation.findFirst({
        where: { countIds: { has: id } },
        select: { id: true },
      }));
    },
    async transferHistory(scope, input) {
      return createPrismaWorkflowRepository(db).listTransfers(scope, {
        ...input,
        status: input.status ?? "RECEIVED",
      });
    },
    async procurementReport(scope, input) {
      const where = {
        ...queryWhere(scope, input),
        AND: [...queryWhere(scope, input).AND, { status: { notIn: ["DRAFT", "CANCELLED"] } }],
        orderDate: dateRange(input),
        ...(input.inventoryItemId
          ? { lines: { some: { inventoryItemId: input.inventoryItemId } } }
          : {}),
        ...(input.supplierId ? { supplierId: input.supplierId } : {}),
      };
      const rows = await db.inventoryPurchaseOrder.findMany({
        where,
        select: { supplierId: true, total: true, paid: true, creditVnd: true, refundedVnd: true },
      });
      const groups = new Map<
        string,
        {
          orderCount: number;
          total: bigint;
          paid: bigint;
          debt: bigint;
          credit: bigint;
          refunded: bigint;
          refundDue: bigint;
        }
      >();
      for (const row of rows) {
        const balance = purchaseBalance({
          total: row.total.toFixed(2),
          paid: row.paid.toFixed(2),
          creditVnd: row.creditVnd.toFixed(2),
          refundedVnd: row.refundedVnd.toFixed(2),
        });
        const group = groups.get(row.supplierId) ?? {
          orderCount: 0,
          total: 0n,
          paid: 0n,
          debt: 0n,
          credit: 0n,
          refunded: 0n,
          refundDue: 0n,
        };
        group.orderCount += 1;
        group.total += scaled(balance.netTotalVnd, 2);
        group.paid += scaled(balance.netPaidVnd, 2);
        group.debt += scaled(balance.debtVnd, 2);
        group.refundDue += scaled(balance.refundDueVnd, 2);
        group.credit += scaled(row.creditVnd.toFixed(2), 2);
        group.refunded += scaled(row.refundedVnd.toFixed(2), 2);
        groups.set(row.supplierId, group);
      }
      const suppliers = [...groups]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([supplierId, row]) => ({
          supplierId,
          orderCount: row.orderCount,
          total: decimal(row.total, 2),
          paid: decimal(row.paid, 2),
          debt: decimal(row.debt, 2),
          creditVnd: decimal(row.credit, 2),
          refundedVnd: decimal(row.refunded, 2),
          refundDueVnd: decimal(row.refundDue, 2),
        }));
      const total = (
        field: "total" | "paid" | "debt" | "creditVnd" | "refundedVnd" | "refundDueVnd",
      ) =>
        decimal(
          suppliers.reduce((sum, row) => sum + scaled(row[field], 2), 0n),
          2,
        );
      return {
        orderCount: rows.length,
        total: total("total"),
        paid: total("paid"),
        debt: total("debt"),
        creditVnd: total("creditVnd"),
        refundedVnd: total("refundedVnd"),
        refundDueVnd: total("refundDueVnd"),
        suppliers,
      };
    },
  };
}
