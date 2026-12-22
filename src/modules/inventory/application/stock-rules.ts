import { AppError } from "../../../shared/application/errors.js";
import { lotAvailable, scaled, type StockLot, type StockScope } from "../domain/stock.js";
import type { InventoryRepository } from "./ports/inventory.repository.js";

export async function assertFefo(
  repo: InventoryRepository,
  scope: StockScope,
  lot: StockLot,
  today: string,
) {
  const settings = await repo.getSettings();
  if (settings.value.fefo !== "FORCE") return;
  for (let page = 1; ; page += 1) {
    const candidates = await repo.listLots(
      scope,
      {
        warehouseId: lot.warehouseId,
        inventoryItemId: lot.inventoryItemId,
        status: "AVAILABLE",
        page,
        pageSize: 100,
      },
      today,
    );
    for (const candidate of candidates.items) {
      if (candidate.id === lot.id) return;
      if (
        (candidate.expiryDate ?? "9999-12-31") < (lot.expiryDate ?? "9999-12-31") &&
        scaled(lotAvailable(candidate, today), 3) > 0n
      )
        throw new AppError(
          409,
          "IN_FEFO_REQUIRED",
          "Còn lô khả dụng có hạn dùng sớm hơn. Chọn lô FEFO trước.",
        );
    }
    if (page * 100 >= candidates.total) break;
  }
}
export async function assertCountApprover(repo: InventoryRepository, role: string) {
  const settings = await repo.getSettings();
  if (settings.value.countApproval === "ADMIN" && role !== "ADMIN")
    throw new AppError(
      403,
      "IN_ADMIN_APPROVAL_REQUIRED",
      "Cấu hình kho yêu cầu ADMIN duyệt kiểm kê.",
    );
}
export async function validateReceivingPolicy(
  repo: InventoryRepository,
  line: { manufactureDate: string | null; expiryDate: string | null; quality: string },
  referenceDays: number | null,
  today: string,
) {
  if (line.quality !== "PASS" || !line.manufactureDate || !line.expiryDate) return;
  const settings = await repo.getSettings();
  const lifetime = Date.parse(line.expiryDate) - Date.parse(line.manufactureDate);
  const remaining = Date.parse(line.expiryDate) - Date.parse(today);
  if (
    remaining * 100 < lifetime * settings.value.minimumShelfLifePercent ||
    remaining <
      Math.min(
        referenceDays ?? settings.value.minimumShelfLifeDays,
        settings.value.minimumShelfLifeDays,
      ) *
        86_400_000
  )
    throw new AppError(
      422,
      "IN_RECEIVING_SHELF_LIFE",
      "Lô không đạt hạn dùng tối thiểu trong cấu hình kiểm nhận; chuyển cách ly hoặc từ chối.",
    );
}
