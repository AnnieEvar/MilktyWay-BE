import { Prisma, type PrismaClient } from "../../../generated/prisma/client.js";
import { AppError } from "../../../shared/application/errors.js";
import { inventoryNameKey } from "../domain/inventory.js";
import {
  decimal,
  scaled,
  lotAvailable,
  type StockBalance,
  type StockScope,
  type StockQuery,
} from "../domain/stock.js";
import type { StockRepository } from "../application/ports/stock.repository.js";
import { settingsValue } from "../domain/workflows.js";

type Database = PrismaClient | Prisma.TransactionClient;
const warehouseSelect = {
  id: true,
  code: true,
  name: true,
  branchId: true,
  kind: true,
  isActive: true,
} as const;
const conversionInclude = { baseUnit: { select: { code: true, dimension: true } } } as const;
import { withStaffName, withStaffNames } from "./staff-names.js";
import { assertFileAttachable } from "../../../shared/infrastructure/storage/private-files.js";

export const lotInclude = {
  inventoryItem: { select: { name: true, baseUnit: { select: { code: true } } } },
  warehouse: { select: { name: true } },
} as const;
export const receiptInclude = { lines: { include: { lot: { include: lotInclude } } } } as const;
type LotRecord = Prisma.InventoryLotGetPayload<{ include: typeof lotInclude }>;
export const lotView = ({ inventoryItem, warehouse, ...lot }: LotRecord) => ({
  ...lot,
  quantity: lot.quantity.toFixed(3),
  reservedQuantity: lot.reservedQuantity.toFixed(3),
  unitCost: lot.unitCost.toFixed(6),
  manufactureDate: lot.manufactureDate?.toISOString().slice(0, 10) ?? null,
  expiryDate: lot.expiryDate?.toISOString().slice(0, 10) ?? null,
  baseUnit: inventoryItem.baseUnit.code,
  itemName: inventoryItem.name,
  warehouseName: warehouse.name,
});
const conversionView = ({
  nameKey: _key,
  baseUnit,
  ...row
}: Prisma.InventoryUnitConversionGetPayload<{ include: typeof conversionInclude }>) => ({
  ...row,
  baseUnit: baseUnit.code,
  dimension: baseUnit.dimension,
  factor: row.factor.toFixed(6),
});
const countActors = { countedByName: "countedBy", approvedByName: "approvedBy" } as const;
const countView = (row: Prisma.InventoryCountGetPayload<object>) => ({
  ...row,
  date: row.date.toISOString().slice(0, 10),
  theoretical: row.theoretical.toFixed(3),
  counted: row.counted.toFixed(3),
  variance: row.variance.toFixed(3),
  unitCost: row.unitCost.toFixed(6),
});
export const receiptView = (
  row: Prisma.InventoryReceiptGetPayload<{ include: typeof receiptInclude }>,
) => ({
  ...row,
  lines: row.lines.map((line) => ({
    quantity: line.quantity.toFixed(3),
    note: line.note,
    purchaseLineId: line.purchaseLineId,
    id: line.id,
    qualityAtReceipt: line.qualityAtReceipt,
    lot: line.lot ? lotView(line.lot) : null,
  })),
});
const policyView = (row: Prisma.InventoryStockPolicyGetPayload<object>) => ({
  ...row,
  minimum: row.minimum.toFixed(3),
});
const movementView = (row: Prisma.InventoryMovementGetPayload<object>) => ({
  ...row,
  quantity: row.quantity.toFixed(3),
  balanceAfter: row.balanceAfter.toFixed(3),
});
const muteView = ({ scopeKey: _scope, ...row }: Prisma.InventoryThresholdMuteGetPayload<object>) =>
  row;
const page = (input: { page: number; pageSize: number }) => ({
  skip: (input.page - 1) * input.pageSize,
  take: input.pageSize,
});
const warehouseWhere = (scope: StockScope, warehouseId?: string): Prisma.WarehouseWhereInput => ({
  ...(scope.warehouseIds === null ? {} : { id: { in: scope.warehouseIds } }),
  ...(warehouseId ? { AND: [{ id: warehouseId }] } : {}),
});
const stockWhere = (scope: StockScope, input: StockQuery): Prisma.InventoryLotWhereInput => ({
  warehouse: warehouseWhere(scope, input.warehouseId),
  ...(input.inventoryItemId ? { inventoryItemId: input.inventoryItemId } : {}),
  ...(input.q
    ? {
        OR: [
          { code: { contains: input.q, mode: "insensitive" } },
          { inventoryItem: { nameKey: { contains: inventoryNameKey(input.q) } } },
        ],
      }
    : {}),
});
const date = (input: string) => new Date(`${input}T00:00:00.000Z`);
const availableWhere = (today: string): Prisma.InventoryLotWhereInput => ({
  quality: "PASS",
  isLocked: false,
  quantity: { gt: 0 },
  OR: [{ expiryDate: null }, { expiryDate: { gt: date(today) } }],
});
const expiryLimit = (today: string, days: number) =>
  new Date(date(today).getTime() + days * 86_400_000);
const versionConflict = () =>
  new AppError(409, "IN_VERSION_CONFLICT", "Dữ liệu kho đã thay đổi. Vui lòng tải lại.");

export function createPrismaStockRepository(db: Database): StockRepository {
  async function balanceRows(
    scope: StockScope,
    input: Pick<StockQuery, "warehouseId" | "inventoryItemId" | "q">,
    today: string,
  ): Promise<StockBalance[]> {
    const settings = await db.inventorySettings.findUnique({ where: { id: "inventory" } });
    const warningDays = settingsValue.parse(settings?.value ?? {}).expiryWarningDays;
    const warehouses = await db.warehouse.findMany({
      where: { ...warehouseWhere(scope, input.warehouseId), isActive: true },
      select: warehouseSelect,
      orderBy: { code: "asc" },
    });
    const items = await db.inventoryItem.findMany({
      where: {
        isActive: true,
        ...(input.inventoryItemId ? { id: input.inventoryItemId } : {}),
        ...(input.q
          ? {
              OR: [
                { code: { contains: input.q, mode: "insensitive" } },
                { nameKey: { contains: inventoryNameKey(input.q) } },
              ],
            }
          : {}),
      },
      select: {
        id: true,
        code: true,
        name: true,
        minimum: true,
        baseUnit: { select: { code: true } },
      },
      orderBy: [{ code: "asc" }, { id: "asc" }],
    });
    const warehouseIds = warehouses.map((row) => row.id);
    const itemIds = items.map((row) => row.id);
    const where = { warehouseId: { in: warehouseIds }, inventoryItemId: { in: itemIds } };
    const totals = await db.inventoryLot.groupBy({
      by: ["warehouseId", "inventoryItemId"],
      where,
      _sum: { quantity: true },
      _count: true,
    });
    const available = await db.inventoryLot.groupBy({
      by: ["warehouseId", "inventoryItemId"],
      where: { ...where, AND: [availableWhere(today)] },
      _sum: { quantity: true, reservedQuantity: true },
    });
    const expiring = await db.inventoryLot.groupBy({
      by: ["warehouseId", "inventoryItemId"],
      where: {
        ...where,
        AND: [availableWhere(today)],
        expiryDate: { lte: expiryLimit(today, warningDays) },
      },
      _count: true,
    });
    const quarantine = await db.inventoryLot.groupBy({
      by: ["warehouseId", "inventoryItemId"],
      where: { ...where, quality: "QUARANTINE", quantity: { gt: 0 } },
      _count: true,
    });
    const policies = await db.inventoryStockPolicy.findMany({ where });
    const lotFacts = await db.inventoryLot.findMany({
      where,
      select: {
        warehouseId: true,
        inventoryItemId: true,
        quantity: true,
        reservedQuantity: true,
        unitCost: true,
        isLocked: true,
        quality: true,
        expiryDate: true,
      },
    });
    const facts = new Map<
      string,
      { reserved: bigint; locked: bigint; value: bigint; nearestExpiry: string | null }
    >();
    for (const lot of lotFacts) {
      const key = `${lot.warehouseId}/${lot.inventoryItemId}`;
      const fact = facts.get(key) ?? { reserved: 0n, locked: 0n, value: 0n, nearestExpiry: null };
      fact.reserved += scaled(lot.reservedQuantity.toFixed(3), 3);
      if (lot.isLocked) fact.locked += scaled(lot.quantity.toFixed(3), 3);
      fact.value += scaled(lot.quantity.toFixed(3), 3) * scaled(lot.unitCost.toFixed(6), 6);
      const expiryDate = lot.expiryDate?.toISOString().slice(0, 10) ?? null;
      if (
        expiryDate &&
        scaled(
          lotAvailable(
            {
              ...lot,
              quantity: lot.quantity.toFixed(3),
              reservedQuantity: lot.reservedQuantity.toFixed(3),
              expiryDate,
            },
            today,
          ),
          3,
        ) > 0n &&
        (!fact.nearestExpiry || expiryDate < fact.nearestExpiry)
      )
        fact.nearestExpiry = expiryDate;
      facts.set(key, fact);
    }
    const mutes = await db.inventoryThresholdMute.findMany({
      where: {
        inventoryItemId: { in: itemIds },
        isActive: true,
        OR: [{ warehouseId: null }, { warehouseId: { in: warehouseIds } }],
      },
    });
    const muted = new Set(mutes.map((row) => `${row.warehouseId ?? "ALL"}/${row.inventoryItemId}`));
    const key = (row: { warehouseId: string; inventoryItemId: string }) =>
      `${row.warehouseId}/${row.inventoryItemId}`;
    const totalMap = new Map(totals.map((row) => [key(row), row]));
    const availableMap = new Map(
      available.map((row) => [
        key(row),
        decimal(
          scaled(row._sum.quantity?.toFixed(3) ?? "0", 3) -
            scaled(row._sum.reservedQuantity?.toFixed(3) ?? "0", 3),
        ),
      ]),
    );
    const expiringMap = new Map(expiring.map((row) => [key(row), row._count]));
    const quarantineMap = new Map(quarantine.map((row) => [key(row), row._count]));
    const policyMap = new Map(policies.map((row) => [key(row), row.minimum.toFixed(3)]));
    return warehouses.flatMap((warehouse) =>
      items.map((item) => {
        const rowKey = `${warehouse.id}/${item.id}`;
        const minimum = policyMap.get(rowKey) ?? item.minimum.toFixed(3);
        const usable = availableMap.get(rowKey) ?? "0.000";
        return {
          inventoryItemId: item.id,
          code: item.code,
          name: item.name,
          baseUnit: item.baseUnit.code,
          warehouseId: warehouse.id,
          minimum,
          onHand: totalMap.get(rowKey)?._sum.quantity?.toFixed(3) ?? "0.000",
          available: usable,
          low: scaled(usable, 3) < scaled(minimum, 3),
          lotCount: totalMap.get(rowKey)?._count ?? 0,
          expiringLots: expiringMap.get(rowKey) ?? 0,
          quarantineLots: quarantineMap.get(rowKey) ?? 0,
          alertMuted: muted.has(rowKey) || muted.has(`ALL/${item.id}`),
          reserved: decimal(facts.get(rowKey)?.reserved ?? 0n),
          locked: decimal(facts.get(rowKey)?.locked ?? 0n),
          nearestExpiry: facts.get(rowKey)?.nearestExpiry ?? null,
          inventoryValueVnd: decimal(
            ((facts.get(rowKey)?.value ?? 0n) + 5_000_000n) / 10_000_000n,
            2,
          ),
        };
      }),
    );
  }
  return {
    async listThresholdMutes(scope, input) {
      const visible =
        scope.warehouseIds === null
          ? {}
          : { OR: [{ warehouseId: null }, { warehouseId: { in: scope.warehouseIds } }] };
      const where = {
        AND: [
          visible,
          ...(input.warehouseId
            ? [{ OR: [{ warehouseId: null }, { warehouseId: input.warehouseId }] }]
            : []),
        ],
        ...(input.inventoryItemId ? { inventoryItemId: input.inventoryItemId } : {}),
      };
      return {
        items: (
          await db.inventoryThresholdMute.findMany({
            where,
            ...page(input),
            orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
          })
        ).map(muteView),
        total: await db.inventoryThresholdMute.count({ where }),
      };
    },
    async saveThresholdMute({ lockVersion, ...input }, actorId) {
      const scopeKey = input.warehouseId ?? "ALL";
      if (lockVersion === null)
        return muteView(
          await db.inventoryThresholdMute.create({
            data: { ...input, scopeKey, updatedBy: actorId },
          }),
        );
      const result = await db.inventoryThresholdMute.updateMany({
        where: { inventoryItemId: input.inventoryItemId, scopeKey, lockVersion },
        data: { ...input, updatedBy: actorId, lockVersion: { increment: 1 } },
      });
      if (!result.count) throw versionConflict();
      return muteView(
        await db.inventoryThresholdMute.findUniqueOrThrow({
          where: { inventoryItemId_scopeKey: { inventoryItemId: input.inventoryItemId, scopeKey } },
        }),
      );
    },
    listWarehouses: (scope) =>
      db.warehouse.findMany({
        where: warehouseWhere(scope),
        select: warehouseSelect,
        orderBy: [{ code: "asc" }, { id: "asc" }],
      }),
    findWarehouse: (id) => db.warehouse.findUnique({ where: { id }, select: warehouseSelect }),
    createWarehouse: (input) => db.warehouse.create({ data: input, select: warehouseSelect }),
    async listConversions() {
      return (
        await db.inventoryUnitConversion.findMany({
          include: conversionInclude,
          orderBy: [{ nameKey: "asc" }, { id: "asc" }],
        })
      ).map(conversionView);
    },
    async findConversion(id) {
      const row = await db.inventoryUnitConversion.findUnique({
        where: { id },
        include: conversionInclude,
      });
      return row ? conversionView(row) : null;
    },
    async createConversion(input) {
      return conversionView(
        await db.inventoryUnitConversion.create({
          data: { ...input, nameKey: inventoryNameKey(input.name) },
          include: conversionInclude,
        }),
      );
    },
    async updateConversion(id, { lockVersion, factor, example, isActive }) {
      const result = await db.inventoryUnitConversion.updateMany({
        where: { id, lockVersion },
        data: {
          ...(factor !== undefined ? { factor } : {}),
          ...(example !== undefined ? { example } : {}),
          ...(isActive !== undefined ? { isActive } : {}),
          lockVersion: { increment: 1 },
        },
      });
      if (!result.count) throw versionConflict();
      return conversionView(
        await db.inventoryUnitConversion.findUniqueOrThrow({
          where: { id },
          include: conversionInclude,
        }),
      );
    },
    async listLots(scope, input, today) {
      const settings = await db.inventorySettings.findUnique({ where: { id: "inventory" } });
      const warningDays = settingsValue.parse(settings?.value ?? {}).expiryWarningDays;
      const status: Prisma.InventoryLotWhereInput =
        input.status === "AVAILABLE"
          ? availableWhere(today)
          : input.status === "EXPIRING"
            ? { AND: [availableWhere(today)], expiryDate: { lte: expiryLimit(today, warningDays) } }
            : input.status === "EXPIRED"
              ? { expiryDate: { lte: date(today) }, quantity: { gt: 0 } }
              : input.status === "QUARANTINE"
                ? { quality: "QUARANTINE", quantity: { gt: 0 } }
                : input.status === "LOCKED"
                  ? { isLocked: true, quantity: { gt: 0 } }
                  : {};
      const where = { AND: [stockWhere(scope, input), status] };
      const rows = await db.inventoryLot.findMany({
        where,
        include: lotInclude,
        orderBy: [{ expiryDate: { sort: "asc", nulls: "last" } }, { id: "asc" }],
        ...page(input),
      });
      return { items: rows.map(lotView), total: await db.inventoryLot.count({ where }) };
    },
    async isIntakeLot(id) {
      return (await db.inventoryReceiptLine.count({ where: { lotId: id } })) > 0;
    },
    async findLot(id, scope) {
      const row = await db.inventoryLot.findFirst({
        where: { id, warehouse: warehouseWhere(scope) },
        include: lotInclude,
      });
      return row ? lotView(row) : null;
    },
    async updateLot(id, lockVersion, patch, actorId) {
      if (patch.certificateFileId)
        await assertFileAttachable(db, patch.certificateFileId, actorId ?? "", "LOT_CERTIFICATE");
      const result = await db.inventoryLot.updateMany({
        where: { id, lockVersion },
        data: { ...patch, lockVersion: { increment: 1 } },
      });
      if (!result.count) throw versionConflict();
      return lotView(
        await db.inventoryLot.findUniqueOrThrow({ where: { id }, include: lotInclude }),
      );
    },
    async createReceipt(input, actorId) {
      if (input.attachmentFileId)
        await assertFileAttachable(db, input.attachmentFileId, actorId, "RECEIPT");
      const receipt = await db.inventoryReceipt.create({
        data: {
          code: input.code,
          warehouseId: input.warehouseId,
          document: input.document,
          attachmentFileId: input.attachmentFileId ?? null,
          note: input.note,
          receivedBy: actorId,
        },
      });
      for (const line of input.lines) {
        const lot = await db.inventoryLot.create({
          data: {
            code: line.lotCode,
            inventoryItemId: line.inventoryItemId,
            warehouseId: input.warehouseId,
            manufactureDate: line.manufactureDate ? date(line.manufactureDate) : null,
            expiryDate: line.expiryDate ? date(line.expiryDate) : null,
            quantity: line.quantity,
            unitCost: line.unitCost,
            quality: line.quality,
          },
        });
        await db.inventoryReceiptLine.create({
          data: {
            receiptId: receipt.id,
            lotId: lot.id,
            quantity: line.quantity,
            note: line.note,
            qualityAtReceipt: line.quality,
          },
        });
        await db.inventoryMovement.create({
          data: {
            lotId: lot.id,
            kind: "RECEIPT",
            quantity: line.quantity,
            balanceAfter: line.quantity,
            referenceId: receipt.id,
            actorId,
            reason: input.document,
          },
        });
      }
      return receiptView(
        await db.inventoryReceipt.findUniqueOrThrow({
          where: { id: receipt.id },
          include: receiptInclude,
        }),
      );
    },
    async listReceipts(scope, input) {
      const where: Prisma.InventoryReceiptWhereInput = {
        warehouse: warehouseWhere(scope, input.warehouseId),
        ...(input.inventoryItemId
          ? { lines: { some: { lot: { inventoryItemId: input.inventoryItemId } } } }
          : {}),
        ...(input.q
          ? {
              OR: [
                { code: { contains: input.q, mode: "insensitive" } },
                { document: { contains: input.q, mode: "insensitive" } },
              ],
            }
          : {}),
      };
      return {
        items: (
          await db.inventoryReceipt.findMany({
            where,
            include: receiptInclude,
            ...page(input),
            orderBy: [{ receivedAt: "desc" }, { id: "asc" }],
          })
        ).map(receiptView),
        total: await db.inventoryReceipt.count({ where }),
      };
    },
    async createCount(input, actorId) {
      return await withStaffName(
        db,
        countView(
          await db.inventoryCount.create({
            data: { ...input, date: date(input.date), countedBy: actorId },
          }),
        ),
        countActors,
      );
    },
    async findCount(id, scope) {
      const row = await db.inventoryCount.findFirst({
        where: { id, lot: { warehouse: warehouseWhere(scope) } },
      });
      return row ? await withStaffName(db, countView(row), countActors) : null;
    },
    async listCounts(scope, input) {
      const where: Prisma.InventoryCountWhereInput = {
        lot: stockWhere(scope, input),
        ...(input.status ? { status: input.status } : {}),
        ...(input.q ? { code: { contains: input.q, mode: "insensitive" } } : {}),
      };
      return {
        items: await withStaffNames(
          db,
          (
            await db.inventoryCount.findMany({
              where,
              ...page(input),
              orderBy: [{ createdAt: "desc" }, { id: "asc" }],
            })
          ).map(countView),
          countActors,
        ),
        total: await db.inventoryCount.count({ where }),
      };
    },
    async approveCount(id, actorId, now) {
      const result = await db.inventoryCount.updateMany({
        where: { id, status: "PENDING" },
        data: { status: "APPROVED", approvedBy: actorId, approvedAt: now },
      });
      if (!result.count) throw versionConflict();
      return await withStaffName(
        db,
        countView(await db.inventoryCount.findUniqueOrThrow({ where: { id } })),
        countActors,
      );
    },
    async addMovement(input) {
      return movementView(await db.inventoryMovement.create({ data: input }));
    },
    async listMovements(scope, input) {
      const where = {
        lot: stockWhere(scope, input),
        ...(input.lotId ? { lotId: input.lotId } : {}),
        createdAt: {
          ...(input.dateFrom ? { gte: new Date(`${input.dateFrom}T00:00:00+07:00`) } : {}),
          ...(input.dateTo
            ? { lt: new Date(Date.parse(`${input.dateTo}T00:00:00+07:00`) + 86_400_000) }
            : {}),
        },
      };
      const movements = await db.inventoryMovement.findMany({
        where,
        ...page(input),
        orderBy: [{ createdAt: "desc" }, { id: "asc" }],
        include: {
          lot: {
            select: {
              code: true,
              warehouseId: true,
              inventoryItem: {
                select: { baseUnit: { select: { code: true } } },
              },
            },
          },
        },
      });
      const refs = (kinds: string[]) =>
        movements.filter((row) => kinds.includes(row.kind)).map((row) => row.referenceId);
      const [counts, batches, transfers, orders] = await Promise.all([
        db.inventoryCount.findMany({
          where: { id: { in: refs(["COUNT"]) } },
          select: { id: true, shift: true },
        }),
        db.inventoryBatch.findMany({
          where: { id: { in: refs(["PRODUCTION", "PRODUCTION_OUTPUT", "WASTE"]) } },
          select: { id: true, shift: true },
        }),
        db.inventoryTransfer.findMany({
          where: { id: { in: refs(["TRANSFER_IN", "TRANSFER_OUT"]) } },
          select: { id: true, shift: true },
        }),
        db.order.findMany({
          where: { id: { in: refs(["USE"]) } },
          select: { id: true, shiftId: true },
        }),
      ]);
      const shifts = new Map(
        [...counts, ...batches, ...transfers].map((row) => [row.id, row.shift]),
      );
      const cashShifts = new Map(orders.map((row) => [row.id, row.shiftId]));
      return {
        items: movements.map(({ lot, ...row }) => ({
          ...movementView(row),
          warehouseId: lot.warehouseId,
          lotCode: lot.code,
          baseUnit: lot.inventoryItem.baseUnit.code,
          shift: shifts.get(row.referenceId) ?? null,
          cashShiftId: cashShifts.get(row.referenceId) ?? null,
        })),
        total: await db.inventoryMovement.count({ where }),
      };
    },
    async balances(scope, input, today) {
      const rows = await balanceRows(scope, input, today);
      return {
        items: rows.slice((input.page - 1) * input.pageSize, input.page * input.pageSize),
        total: rows.length,
      };
    },
    async summary(scope, warehouseId, today) {
      const rows = await balanceRows(scope, { warehouseId }, today);
      const where = stockWhere(scope, { warehouseId, page: 1, pageSize: 1 });
      return {
        itemCount: new Set(rows.map((row) => row.inventoryItemId)).size,
        lowStockItems: new Set(
          rows.filter((row) => row.low && !row.alertMuted).map((row) => row.inventoryItemId),
        ).size,
        expiringLots: rows.reduce((total, row) => total + row.expiringLots, 0),
        quarantineLots: rows.reduce((total, row) => total + row.quarantineLots, 0),
        expiredLots: await db.inventoryLot.count({
          where: { AND: [where, { expiryDate: { lte: date(today) }, quantity: { gt: 0 } }] },
        }),
        pendingCounts: await db.inventoryCount.count({ where: { status: "PENDING", lot: where } }),
      };
    },
    async findPolicy(warehouseId, inventoryItemId) {
      const row = await db.inventoryStockPolicy.findUnique({
        where: { warehouseId_inventoryItemId: { warehouseId, inventoryItemId } },
      });
      return row ? policyView(row) : null;
    },
    async savePolicy({ warehouseId, inventoryItemId, minimum, lockVersion }) {
      if (lockVersion === null)
        return policyView(
          await db.inventoryStockPolicy.create({ data: { warehouseId, inventoryItemId, minimum } }),
        );
      const result = await db.inventoryStockPolicy.updateMany({
        where: { warehouseId, inventoryItemId, lockVersion },
        data: { minimum, lockVersion: { increment: 1 } },
      });
      if (!result.count) throw versionConflict();
      return policyView(
        await db.inventoryStockPolicy.findUniqueOrThrow({
          where: { warehouseId_inventoryItemId: { warehouseId, inventoryItemId } },
        }),
      );
    },
    async stockAudit({ actorId, targetId, action, reason, before = null, after }) {
      const details: Prisma.InputJsonValue = JSON.parse(JSON.stringify({ before, after }));
      const warehouseId =
        "warehouseId" in after && typeof after.warehouseId === "string" ? after.warehouseId : null;
      const branchId = warehouseId
        ? ((
            await db.warehouse.findUnique({
              where: { id: warehouseId },
              select: { branchId: true },
            })
          )?.branchId ?? null)
        : null;
      await db.auditLog.create({
        data: {
          actorId,
          targetId,
          targetType: "INVENTORY",
          warehouseId,
          branchId,
          action,
          reason,
          details,
        },
      });
    },
  };
}
