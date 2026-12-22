import { Prisma, type PrismaClient } from "../../../generated/prisma/client.js";
import { AppError } from "../../../shared/application/errors.js";
import type {
  InventoryRepository,
  InventoryUnitOfWork,
} from "../application/ports/inventory.repository.js";
import { inventoryNameKey, type InventoryItem } from "../domain/inventory.js";
import { createPrismaStockRepository } from "./prisma-stock.repository.js";
import { createPrismaWorkflowRepository } from "./prisma-workflow.repository.js";
import { createPrismaP1Repository } from "./prisma-p1.repository.js";

type Database = PrismaClient | Prisma.TransactionClient;
const unitSelect = { id: true, code: true, name: true, dimension: true } as const;
const itemSelect = {
  id: true,
  code: true,
  name: true,
  group: true,
  kind: true,
  baseUnitId: true,
  minimum: true,
  storage: true,
  shelfLifeDays: true,
  isActive: true,
  lockVersion: true,
  createdAt: true,
  updatedAt: true,
  baseUnit: { select: unitSelect },
} as const;
type ItemRecord = Prisma.InventoryItemGetPayload<{ select: typeof itemSelect }>;
const itemView = (item: ItemRecord): InventoryItem => ({
  ...item,
  minimum: item.minimum.toFixed(3),
  baseUnit: item.baseUnit.code,
  dimension: item.baseUnit.dimension,
});
const auditView = (item: InventoryItem) => ({
  code: item.code,
  name: item.name,
  group: item.group,
  kind: item.kind,
  baseUnitId: item.baseUnitId,
  minimum: item.minimum,
  storage: item.storage,
  shelfLifeDays: item.shelfLifeDays,
  lockVersion: item.lockVersion,
});

export function createPrismaInventoryRepository(db: Database): InventoryRepository {
  return {
    ...createPrismaStockRepository(db),
    ...createPrismaWorkflowRepository(db),
    ...createPrismaP1Repository(db),
    listUnits: () =>
      db.unit.findMany({ select: unitSelect, orderBy: [{ code: "asc" }, { id: "asc" }] }),
    findUnit: (id) => db.unit.findUnique({ where: { id }, select: unitSelect }),
    async listItems({ page, pageSize, q, group, kind, includeInactive }) {
      const where: Prisma.InventoryItemWhereInput = {
        ...(includeInactive ? {} : { isActive: true }),
        ...(group ? { group } : {}),
        ...(kind ? { kind } : {}),
        ...(q
          ? {
              OR: [
                { code: { contains: q, mode: "insensitive" } },
                { nameKey: { contains: inventoryNameKey(q) } },
              ],
            }
          : {}),
      };
      const records = await db.inventoryItem.findMany({
        where,
        select: itemSelect,
        orderBy: [{ code: "asc" }, { id: "asc" }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      });
      return { items: records.map(itemView), total: await db.inventoryItem.count({ where }) };
    },
    async findItem(id) {
      const item = await db.inventoryItem.findUnique({ where: { id }, select: itemSelect });
      return item ? itemView(item) : null;
    },
    async createItem(input) {
      return itemView(
        await db.inventoryItem.create({
          data: { ...input, nameKey: inventoryNameKey(input.name) },
          select: itemSelect,
        }),
      );
    },
    async updateItem(id, { lockVersion, name, minimum, storage, shelfLifeDays }) {
      const updated = await db.inventoryItem.updateMany({
        where: { id, lockVersion },
        data: {
          ...(name !== undefined ? { name, nameKey: inventoryNameKey(name) } : {}),
          ...(minimum !== undefined ? { minimum } : {}),
          ...(storage !== undefined ? { storage } : {}),
          ...(shelfLifeDays !== undefined ? { shelfLifeDays } : {}),
          lockVersion: { increment: 1 },
        },
      });
      if (!updated.count)
        throw new AppError(
          409,
          "IN_VERSION_CONFLICT",
          "Nguyên liệu vừa được cập nhật. Vui lòng tải lại dữ liệu.",
        );
      return itemView(
        await db.inventoryItem.findUniqueOrThrow({ where: { id }, select: itemSelect }),
      );
    },
    async audit({ actorId, action, before, after }) {
      await db.auditLog.create({
        data: {
          actorId,
          targetId: after.id,
          action,
          reason:
            action === "IN_ITEM_CREATED" ? "Tạo nguyên liệu" : "Cập nhật thông tin nguyên liệu",
          details: { before: before ? auditView(before) : null, after: auditView(after) },
        },
      });
    },
  };
}

export function createPrismaInventoryUnitOfWork(prisma: PrismaClient): InventoryUnitOfWork {
  return {
    async run(work) {
      for (let attempt = 0; ; attempt += 1) {
        try {
          return await prisma.$transaction((tx) => work(createPrismaInventoryRepository(tx)), {
            isolationLevel: "Serializable",
            maxWait: 10_000,
            timeout: 30_000,
          });
        } catch (error) {
          if (error instanceof Prisma.PrismaClientKnownRequestError) {
            if (error.code === "P2034" && attempt < 3) continue;
            if (error.code === "P2034")
              throw new AppError(
                409,
                "IN_CONCURRENT_UPDATE",
                "Dữ liệu đang được cập nhật. Vui lòng thử lại.",
              );
            if (error.code === "P2002")
              throw new AppError(
                409,
                error.meta?.modelName === "InventoryItem"
                  ? "IN_ITEM_CONFLICT"
                  : "IN_RESOURCE_CONFLICT",
                "Mã hoặc tên đã tồn tại. Kiểm tra phiếu để tránh ghi trùng.",
              );
            if (error.code === "P2003")
              throw new AppError(422, "IN_INVALID_REFERENCE", "Dữ liệu tham chiếu không hợp lệ.");
          }
          throw error;
        }
      }
    },
  };
}
