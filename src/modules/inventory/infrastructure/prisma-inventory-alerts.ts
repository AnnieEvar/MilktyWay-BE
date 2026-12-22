import { type PrismaClient, Prisma } from "../../../generated/prisma/client.js";
import { businessDate } from "../../order/index.js";
import { settingsValue } from "../domain/workflows.js";
import { createPrismaStockRepository } from "./prisma-stock.repository.js";
import type { NotificationDraft } from "../../auth-users/index.js";

export async function inventoryAlertCandidates(
  db: PrismaClient | Prisma.TransactionClient,
  now: Date,
): Promise<NotificationDraft[]> {
  const settings = settingsValue.parse(
    (await db.inventorySettings.findUnique({ where: { id: "inventory" } }))?.value ?? {},
  );
  const today = businessDate(now);
  const dayStart = new Date(`${today}T00:00:00Z`);
  const warning = new Date(dayStart.getTime() + settings.expiryWarningDays * 86400000);
  const warehouses = await db.warehouse.findMany({
    where: { isActive: true, OR: [{ branchId: null }, { branch: { isActive: true } }] },
    select: { id: true, branchId: true },
  });
  const warehouseMap = new Map(warehouses.map((w) => [w.id, w.branchId]));
  const ids = warehouses.map((w) => w.id);
  const candidates: NotificationDraft[] = [];
  const lots = await db.inventoryLot.findMany({
    where: {
      warehouseId: { in: ids },
      quantity: { gt: 0 },
      expiryDate: { lte: warning },
      inventoryItem: { isActive: true },
    },
    select: { id: true, code: true, expiryDate: true, warehouseId: true },
  });
  for (const lot of lots) {
    const left = Math.ceil(((lot.expiryDate?.getTime() ?? 0) - dayStart.getTime()) / 86400000);
    const stage = left <= 0 ? "expired" : left <= 2 ? "48h" : "warning";
    candidates.push({
      eventKey: `expiry:${lot.id}:${stage}`,
      category: "inventory",
      title: left <= 0 ? "Lô đã hết hạn" : "Lô hàng cận hạn sử dụng",
      message: `Lô ${lot.code}, hạn ${lot.expiryDate?.toISOString().slice(0, 10)}. Kiểm tra và ưu tiên FEFO.`,
      path: "/inventory/ingredients",
      tone: left <= 0 ? "danger" : "warning",
      branchId: warehouseMap.get(lot.warehouseId) ?? null,
      warehouseId: lot.warehouseId,
    });
  }
  const balances = await createPrismaStockRepository(db).balances(
    { warehouseIds: ids },
    { page: 1, pageSize: Number.MAX_SAFE_INTEGER },
    today,
  );
  for (const balance of balances.items.filter((b) => b.low && !b.alertMuted))
    candidates.push({
      eventKey: `stock:${balance.warehouseId}:${balance.inventoryItemId}:${today}`,
      category: "inventory",
      title: "Nguyên liệu dưới tồn an toàn",
      message: `${balance.code}: khả dụng ${balance.available} ${balance.baseUnit}, ngưỡng ${balance.minimum}.`,
      path: "/inventory/ingredients",
      tone: "warning",
      branchId: warehouseMap.get(balance.warehouseId) ?? null,
      warehouseId: balance.warehouseId,
    });
  const batches = await db.inventoryBatch.findMany({
    where: {
      warehouseId: { in: ids },
      status: "COMPLETED",
      quality: "PASS",
      completedAt: {
        lte: new Date(now.getTime() - (settings.cookedPearlMaxHours * 60 - 15) * 60000),
      },
      outputLot: { quantity: { gt: 0 }, inventoryItem: { kind: "PREPARED" } },
    },
    select: { id: true, code: true, warehouseId: true, completedAt: true },
  });
  for (const batch of batches) {
    const overdue =
      (batch.completedAt?.getTime() ?? now.getTime()) + settings.cookedPearlMaxHours * 3600000 <=
      now.getTime();
    candidates.push({
      eventKey: `batch:${batch.id}:${overdue ? "overdue" : "warning"}`,
      category: "inventory",
      title: "Kiểm tra thời gian lưu mẻ sơ chế",
      message: `Mẻ ${batch.code} ${overdue ? "đã đạt" : "sắp đạt"} mốc ${settings.cookedPearlMaxHours} giờ. Kiểm tra chất lượng và xử lý phần còn lại.`,
      path: "/production/batches",
      tone: overdue ? "danger" : "warning",
      branchId: warehouseMap.get(batch.warehouseId) ?? null,
      warehouseId: batch.warehouseId,
    });
  }
  return candidates;
}
