import { randomUUID } from "node:crypto";
import type { AuthContext } from "../../../shared/application/auth-context.js";
import { AppError, forbidden } from "../../../shared/application/errors.js";
import { type Principal } from "../../auth-users/index.js";
import {
  convertQuantity,
  decimal,
  lotAvailable,
  scaled,
  validateLotDates,
} from "../domain/stock.js";
import type {
  CountInput,
  CreateConversion,
  LotQuery,
  ReceiptInput,
  StockQuery,
  StockWarehouse,
  UpdateConversion,
} from "../domain/stock.js";
import type { InventoryUnitOfWork } from "./ports/inventory.repository.js";
import type { InventoryRepository } from "./ports/inventory.repository.js";
import type { MovementQuery } from "../domain/stock.js";
import { assertInventoryPermission, createInventoryAccess } from "./inventory-access.js";
import { assertCountApprover, assertFefo, validateReceivingPolicy } from "./stock-rules.js";

export function createStockService(deps: {
  identity: { me(context: AuthContext): Promise<Principal> };
  unitOfWork: InventoryUnitOfWork;
  clock?: { now(): Date };
}) {
  const { now, today, staff, warehouse, scoped, audit } = createInventoryAccess(deps);
  async function conversionReferences(repo: InventoryRepository, input: CreateConversion) {
    const unit = await repo.findUnit(input.baseUnitId);
    if (!unit) throw new AppError(422, "IN_UNIT_NOT_FOUND", "Đơn vị chuẩn không tồn tại.");
    if (input.inventoryItemId) {
      const item = await repo.findItem(input.inventoryItemId);
      if (!item?.isActive || item.baseUnitId !== unit.id)
        throw new AppError(
          422,
          "IN_CONVERSION_ITEM_MISMATCH",
          "Nguyên liệu và đơn vị chuẩn không khớp.",
        );
    }
    // A case, cup and bottle cannot be assumed interchangeable for every ingredient.
    if (
      unit.dimension === "COUNT" &&
      input.factor !== "1" &&
      scaled(input.factor, 6) !== 1_000_000n &&
      !input.inventoryItemId
    )
      throw new AppError(
        422,
        "IN_COUNT_CONVERSION_SCOPE_REQUIRED",
        "Quy đổi đóng gói đơn vị đếm cần chọn nguyên liệu cụ thể.",
      );
  }
  return {
    listThresholdMutes: (context: AuthContext, input: StockQuery) =>
      scoped(context, input, (repo, scope) => repo.listThresholdMutes(scope, input)),
    saveThresholdMute: (
      context: AuthContext,
      input: {
        inventoryItemId: string;
        warehouseId: string | null;
        reason: string;
        isActive: boolean;
        lockVersion: number | null;
      },
    ) =>
      scoped(context, {}, async (repo, scope, actor) => {
        if (input.warehouseId === null) {
          if (actor.role !== "ADMIN") throw forbidden();
        } else {
          await warehouse(repo, scope, input.warehouseId);
          if (actor.role !== "ADMIN" && actor.role !== "BRANCH_MANAGER") throw forbidden();
        }
        if (!(await repo.findItem(input.inventoryItemId)))
          throw new AppError(422, "IN_ITEM_NOT_FOUND", "Không tìm thấy nguyên liệu.");
        const after = await repo.saveThresholdMute(input, actor.id);
        await audit(repo, actor.id, after.id, "IN_THRESHOLD_MUTE_UPDATED", input.reason, after);
        return after;
      }),
    async transferDestinations(context: AuthContext) {
      await staff(context);
      return deps.unitOfWork.run(async (repo) =>
        (await repo.listWarehouses({ warehouseIds: null })).filter(
          (row) => row.isActive && row.kind !== "CENTRAL",
        ),
      );
    },
    async createWarehouse(
      context: AuthContext,
      input: { code: string; name: string; kind: StockWarehouse["kind"]; branchId: string | null },
    ) {
      const actor = await staff(context);
      if (actor.role !== "ADMIN") throw forbidden();
      if ((input.kind === "COUNTER") !== (input.branchId !== null))
        throw new AppError(
          422,
          "IN_WAREHOUSE_BRANCH_MISMATCH",
          "Kho quầy phải thuộc chi nhánh; kho tổng/khu chế biến là kho dùng chung.",
        );
      return deps.unitOfWork.run(async (repo) => {
        const after = await repo.createWarehouse(input);
        await audit(repo, actor.id, after.id, "IN_WAREHOUSE_CREATED", "Khai báo vị trí kho", after);
        return after;
      });
    },
    async countSheet(context: AuthContext, input: LotQuery) {
      return scoped(context, input, async (repo, scope) => {
        const settings = await repo.getSettings();
        const result = await repo.listLots(scope, input, today());
        return {
          ...result,
          items: result.items.map(
            ({ quantity, reservedQuantity: _reserved, unitCost: _cost, ...lot }) => ({
              ...lot,
              quantity: settings.value.countMode === "BLIND" ? null : quantity,
            }),
          ),
        };
      });
    },
    listWarehouses: (context: AuthContext) =>
      scoped(context, {}, (repo, scope) => repo.listWarehouses(scope)),
    async listConversions(context: AuthContext) {
      await staff(context);
      return deps.unitOfWork.run((repo) => repo.listConversions());
    },
    async createConversion(context: AuthContext, input: CreateConversion) {
      const actor = await staff(context);
      if (actor.role !== "ADMIN") throw forbidden();
      return deps.unitOfWork.run(async (repo) => {
        await conversionReferences(repo, input);
        const after = await repo.createConversion(input);
        await audit(
          repo,
          actor.id,
          after.id,
          "IN_CONVERSION_CREATED",
          "Khai báo quy đổi đơn vị",
          after,
        );
        return after;
      });
    },
    async updateConversion(context: AuthContext, id: string, input: UpdateConversion) {
      const actor = await staff(context);
      if (actor.role !== "ADMIN") throw forbidden();
      return deps.unitOfWork.run(async (repo) => {
        const before = await repo.findConversion(id);
        if (!before) throw new AppError(404, "IN_CONVERSION_NOT_FOUND", "Không tìm thấy quy đổi.");
        await conversionReferences(repo, { ...before, factor: input.factor ?? before.factor });
        const after = await repo.updateConversion(id, input);
        await audit(
          repo,
          actor.id,
          id,
          "IN_CONVERSION_UPDATED",
          "Cập nhật quy đổi; tồn cũ giữ nguyên",
          after,
          before,
        );
        return after;
      });
    },
    async convert(
      context: AuthContext,
      input: { conversionId: string; inventoryItemId: string; quantity: string },
    ) {
      await staff(context);
      return deps.unitOfWork.run(async (repo) => {
        const conversion = await repo.findConversion(input.conversionId);
        const item = await repo.findItem(input.inventoryItemId);
        if (
          !conversion?.isActive ||
          !item?.isActive ||
          item.baseUnitId !== conversion.baseUnitId ||
          (conversion.inventoryItemId !== null && conversion.inventoryItemId !== item.id)
        )
          throw new AppError(
            422,
            "IN_CONVERSION_ITEM_MISMATCH",
            "Quy đổi không áp dụng cho nguyên liệu này.",
          );
        return {
          quantity: convertQuantity(input.quantity, conversion.factor),
          baseUnitId: item.baseUnitId,
          baseUnit: item.baseUnit,
          factor: conversion.factor,
        };
      });
    },
    listLots: (context: AuthContext, input: LotQuery) =>
      scoped(context, input, (repo, scope) => repo.listLots(scope, input, today())),
    async getLot(context: AuthContext, id: string) {
      return scoped(context, {}, async (repo, scope) => {
        const lot = await repo.findLot(id, scope);
        if (!lot) throw new AppError(404, "IN_LOT_NOT_FOUND", "Không tìm thấy lô.");
        return { ...lot, available: lotAvailable(lot, today()) };
      });
    },
    async updateLotQuality(
      context: AuthContext,
      id: string,
      input: {
        lockVersion: number;
        quality: "PASS" | "QUARANTINE";
        certificateFileId?: string | null | undefined;
        isLocked: boolean;
        reason: string;
      },
    ) {
      return scoped(context, {}, async (repo, scope, actor) => {
        assertInventoryPermission(actor, "inventory.receive");
        const before = await repo.findLot(id, scope);
        if (!before) throw new AppError(404, "IN_LOT_NOT_FOUND", "Không tìm thấy lô.");
        await warehouse(repo, scope, before.warehouseId);
        if (input.quality === "PASS" && before.expiryDate && before.expiryDate <= today())
          throw new AppError(422, "IN_LOT_EXPIRED", "Không thể giải phóng lô đã hết hạn.");
        if (
          input.quality === "PASS" &&
          before.quality === "QUARANTINE" &&
          (await repo.isIntakeLot(id))
        ) {
          const item = await repo.findItem(before.inventoryItemId);
          validateLotDates(
            { ...before, quality: "PASS", note: "" },
            item?.shelfLifeDays != null,
            today(),
          );
          await validateReceivingPolicy(
            repo,
            { ...before, quality: "PASS" },
            item?.shelfLifeDays ?? null,
            today(),
          );
        }
        const after = await repo.updateLot(
          id,
          input.lockVersion,
          {
            quality: input.quality,
            isLocked: input.isLocked,
            ...(input.certificateFileId !== undefined
              ? { certificateFileId: input.certificateFileId }
              : {}),
          },
          actor.id,
        );
        await audit(repo, actor.id, id, "IN_LOT_QUALITY_UPDATED", input.reason, after, before);
        return after;
      });
    },
    async receiveStock(context: AuthContext, input: ReceiptInput) {
      return scoped(context, input, async (repo, scope, actor) => {
        assertInventoryPermission(actor, "inventory.receive");
        const destination = await warehouse(repo, scope, input.warehouseId);
        if (destination.kind !== "CENTRAL")
          throw new AppError(
            422,
            "IN_RECEIPT_CENTRAL_ONLY",
            "Hàng mua phải kiểm nhận tại kho tổng.",
          );
        for (const line of input.lines) {
          const item = await repo.findItem(line.inventoryItemId);
          if (!item?.isActive)
            throw new AppError(
              422,
              "IN_ITEM_NOT_FOUND",
              "Nguyên liệu không tồn tại hoặc đã ngừng dùng.",
            );
          validateLotDates(line, item.shelfLifeDays !== null, today());
          await validateReceivingPolicy(repo, line, item.shelfLifeDays, today());
        }
        const receipt = await repo.createReceipt(input, actor.id);
        await audit(repo, actor.id, receipt.id, "IN_STOCK_RECEIVED", input.document, receipt);
        return receipt;
      });
    },
    listReceipts: (context: AuthContext, input: StockQuery) =>
      scoped(context, input, (repo, scope) => repo.listReceipts(scope, input)),
    balances: (context: AuthContext, input: StockQuery) =>
      scoped(context, input, (repo, scope) => repo.balances(scope, input, today())),
    summary: (context: AuthContext, input: { warehouseId?: string | undefined }) =>
      scoped(context, input, (repo, scope) => repo.summary(scope, input.warehouseId, today())),
    listMovements: (context: AuthContext, input: MovementQuery) =>
      scoped(context, input, (repo, scope) => repo.listMovements(scope, input)),
    async consumeStock(
      context: AuthContext,
      input: {
        lotId: string;
        quantity: string;
        lockVersion: number;
        kind: "USE" | "WASTE";
        reason: string;
      },
    ) {
      return scoped(context, {}, async (repo, scope, actor) => {
        assertInventoryPermission(actor, "inventory.receive");
        const lot = await repo.findLot(input.lotId, scope);
        if (!lot) throw new AppError(404, "IN_LOT_NOT_FOUND", "Không tìm thấy lô.");
        await warehouse(repo, scope, lot.warehouseId);
        const available =
          input.kind === "WASTE"
            ? decimal(scaled(lot.quantity, 3) - scaled(lot.reservedQuantity, 3))
            : lotAvailable(lot, today());
        if (scaled(available, 3) < scaled(input.quantity, 3))
          throw new AppError(409, "IN_INSUFFICIENT_STOCK", "Lô không đủ tồn phù hợp để xuất.");
        if (input.kind === "USE") await assertFefo(repo, scope, lot, today());
        const balanceAfter = decimal(scaled(lot.quantity, 3) - scaled(input.quantity, 3));
        await repo.updateLot(lot.id, input.lockVersion, { quantity: balanceAfter });
        const movement = await repo.addMovement({
          lotId: lot.id,
          kind: input.kind,
          quantity: `-${input.quantity}`,
          balanceAfter,
          referenceId: randomUUID(),
          actorId: actor.id,
          reason: input.reason,
        });
        await audit(repo, actor.id, movement.id, "IN_STOCK_ISSUED", input.reason, movement);
        return movement;
      });
    },
    async createCount(context: AuthContext, input: CountInput) {
      return scoped(context, {}, async (repo, scope, actor) => {
        assertInventoryPermission(actor, "inventory.count");
        const lot = await repo.findLot(input.lotId, scope);
        if (!lot) throw new AppError(404, "IN_LOT_NOT_FOUND", "Không tìm thấy lô.");
        await warehouse(repo, scope, lot.warehouseId);
        if (input.date !== today())
          throw new AppError(
            422,
            "IN_COUNT_DATE_INVALID",
            "Kiểm kê hiện tại cần ngày hôm nay; không hồi tố số tồn.",
          );
        if (input.lotVersion !== lot.lockVersion)
          throw new AppError(
            409,
            "IN_VERSION_CONFLICT",
            "Tồn lô đã thay đổi. Tải lại trước khi kiểm kê.",
          );
        const after = await repo.createCount(
          {
            ...input,
            theoretical: lot.quantity,
            variance: decimal(scaled(lot.quantity, 3) - scaled(input.counted, 3)),
            unitCost: lot.unitCost,
          },
          actor.id,
        );
        await audit(repo, actor.id, after.id, "IN_COUNT_CREATED", input.reason, after);
        return after;
      });
    },
    listCounts: (
      context: AuthContext,
      input: StockQuery & { status?: "PENDING" | "APPROVED" | undefined },
    ) => scoped(context, input, (repo, scope) => repo.listCounts(scope, input)),
    async approveCount(context: AuthContext, id: string) {
      return scoped(context, {}, async (repo, scope, actor) => {
        assertInventoryPermission(actor, "inventory.approveCount");
        const count = await repo.findCount(id, scope);
        await assertCountApprover(repo, actor.role);
        if (!count) throw new AppError(404, "IN_COUNT_NOT_FOUND", "Không tìm thấy phiếu kiểm kê.");
        if (await repo.countBelongsToReconciliation(id))
          throw new AppError(
            409,
            "IN_RECONCILIATION_APPROVAL_REQUIRED",
            "Phiếu đếm thuộc đối soát ca; cần duyệt toàn bộ biên bản.",
          );
        if (count.status !== "PENDING")
          throw new AppError(409, "IN_COUNT_ALREADY_APPROVED", "Phiếu đã được duyệt.");
        if (count.countedBy === actor.id)
          throw new AppError(
            403,
            "IN_SELF_APPROVAL_FORBIDDEN",
            "Người kiểm đếm không được tự duyệt phiếu.",
          );
        const lot = await repo.findLot(count.lotId, scope);
        if (!lot) throw new AppError(404, "IN_LOT_NOT_FOUND", "Không tìm thấy lô.");
        await warehouse(repo, scope, lot.warehouseId);
        if (scaled(lot.reservedQuantity, 3) > 0n)
          throw new AppError(
            409,
            "IN_RESERVED_STOCK",
            "Hoàn tất hoặc hủy mẻ đang giữ chỗ trước khi duyệt kiểm kê.",
          );
        await repo.updateLot(lot.id, count.lotVersion, { quantity: count.counted });
        const after = await repo.approveCount(id, actor.id, now());
        await repo.addMovement({
          lotId: lot.id,
          kind: "COUNT",
          quantity: decimal(scaled(count.counted, 3) - scaled(count.theoretical, 3)),
          balanceAfter: count.counted,
          referenceId: count.id,
          actorId: actor.id,
          reason: count.reason,
        });
        await audit(repo, actor.id, id, "IN_COUNT_APPROVED", count.reason, after, count);
        return after;
      });
    },
    async getPolicy(context: AuthContext, input: { warehouseId: string; inventoryItemId: string }) {
      return scoped(context, input, async (repo) => {
        const item = await repo.findItem(input.inventoryItemId);
        if (!item) throw new AppError(404, "IN_ITEM_NOT_FOUND", "Không tìm thấy nguyên liệu.");
        return (
          (await repo.findPolicy(input.warehouseId, item.id)) ?? {
            ...input,
            minimum: item.minimum,
            lockVersion: null,
            id: null,
          }
        );
      });
    },
    async savePolicy(
      context: AuthContext,
      input: {
        warehouseId: string;
        inventoryItemId: string;
        minimum: string;
        lockVersion: number | null;
      },
    ) {
      return scoped(context, input, async (repo, _scope, actor) => {
        if (actor.role !== "ADMIN" && actor.role !== "BRANCH_MANAGER") throw forbidden();
        if (!(await repo.findItem(input.inventoryItemId)))
          throw new AppError(422, "IN_ITEM_NOT_FOUND", "Không tìm thấy nguyên liệu.");
        const before = await repo.findPolicy(input.warehouseId, input.inventoryItemId);
        const after = await repo.savePolicy(input);
        await audit(
          repo,
          actor.id,
          after.id,
          "IN_POLICY_UPDATED",
          "Cập nhật tồn an toàn theo kho",
          after,
          before,
        );
        return after;
      });
    },
  };
}
