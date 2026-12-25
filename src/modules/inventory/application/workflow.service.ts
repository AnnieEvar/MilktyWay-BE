import { z } from "zod";
import type { AuthContext } from "../../../shared/application/auth-context.js";
import { AppError, forbidden } from "../../../shared/application/errors.js";
import type { Principal } from "../../auth-users/index.js";
import {
  decimal,
  scaled,
  lotAvailable,
  validateLotDates,
  type StockScope,
  type StockQuery,
} from "../domain/stock.js";
import * as w from "../domain/workflows.js";
import type { InventoryUnitOfWork, InventoryRepository } from "./ports/inventory.repository.js";
import { assertInventoryPermission, createInventoryAccess } from "./inventory-access.js";
import { assertCountApprover, assertFefo, validateReceivingPolicy } from "./stock-rules.js";

type Deps = {
  identity: { me(context: AuthContext): Promise<Principal> };
  unitOfWork: InventoryUnitOfWork;
  clock?: { now(): Date };
};
export function createWorkflowService(deps: Deps) {
  const { scoped, warehouse, audit, today, now } = createInventoryAccess(deps);
  const admin = (actor: { role: string }) => {
    if (actor.role !== "ADMIN") throw forbidden();
  };
  const manager = (actor: { role: string }) => {
    if (actor.role !== "ADMIN" && actor.role !== "BRANCH_MANAGER") throw forbidden();
  };
  function state(
    row: { status: string; lockVersion: number } | null,
    states: string[],
    lockVersion: number,
  ) {
    if (!row) throw new AppError(404, "IN_DOCUMENT_NOT_FOUND", "Không tìm thấy chứng từ.");
    if (!states.includes(row.status) || row.lockVersion !== lockVersion)
      throw new AppError(
        409,
        "IN_INVALID_STATE",
        "Chứng từ đã đổi trạng thái hoặc phiên bản. Tải lại dữ liệu.",
      );
  }
  async function items(repo: InventoryRepository, ids: string[]) {
    for (const id of ids)
      if (!(await repo.findItem(id))?.isActive)
        throw new AppError(
          422,
          "IN_ITEM_NOT_FOUND",
          "Nguyên liệu không tồn tại hoặc đã ngừng dùng.",
        );
  }
  async function counter(repo: InventoryRepository, scope: StockScope, id: string) {
    const found = await warehouse(repo, scope, id);
    if (found.kind !== "COUNTER" || !found.branchId)
      throw new AppError(422, "IN_COUNTER_REQUIRED", "Cần chọn kho quầy thuộc chi nhánh.");
    return found;
  }
  async function changeStock(
    repo: InventoryRepository,
    scope: StockScope,
    input: {
      lotId: string;
      quantity: string;
      referenceId: string;
      actorId: string;
      kind: string;
      reason: string;
      releaseReserved?: string;
    },
  ) {
    const lot = await repo.findLot(input.lotId, scope);
    if (!lot) throw new AppError(404, "IN_LOT_NOT_FOUND", "Không tìm thấy lô nguồn.");
    const released = scaled(input.releaseReserved ?? "0", 3);
    if (scaled(lotAvailable(lot, today()), 3) + released < scaled(input.quantity, 3))
      throw new AppError(409, "IN_INSUFFICIENT_STOCK", "Không đủ tồn khả dụng tại lô nguồn.");
    if (released > scaled(lot.reservedQuantity, 3))
      throw new AppError(409, "IN_RESERVATION_CONFLICT", "Lượng giữ chỗ của mẻ không còn hợp lệ.");
    if (released === 0n) await assertFefo(repo, scope, lot, today());
    const balanceAfter = decimal(scaled(lot.quantity, 3) - scaled(input.quantity, 3));
    await repo.updateLot(lot.id, lot.lockVersion, {
      quantity: balanceAfter,
      reservedQuantity: decimal(scaled(lot.reservedQuantity, 3) - released),
    });
    await repo.addMovement({
      lotId: lot.id,
      kind: input.kind,
      quantity: `-${input.quantity}`,
      balanceAfter,
      referenceId: input.referenceId,
      actorId: input.actorId,
      reason: input.reason,
    });
    return lot;
  }
  async function approveSnapshot(
    repo: InventoryRepository,
    scope: StockScope,
    id: string,
    actor: { id: string; role: string },
  ) {
    await assertCountApprover(repo, actor.role);
    const count = await repo.findCount(id, scope);
    if (!count || count.status !== "PENDING")
      throw new AppError(409, "IN_COUNT_STATE_CONFLICT", "Phiếu đếm không còn chờ duyệt.");
    if (count.countedBy === actor.id)
      throw new AppError(403, "IN_SELF_APPROVAL_FORBIDDEN", "Người đếm không được tự duyệt.");
    const lot = await repo.findLot(count.lotId, scope);
    if (!lot || scaled(lot.reservedQuantity, 3) > 0n)
      throw new AppError(
        409,
        "IN_RESERVED_STOCK",
        "Lô đang được giữ chỗ; hoàn tất mẻ trước khi chốt kiểm kê.",
      );
    await repo.updateLot(count.lotId, count.lotVersion, { quantity: count.counted });
    const after = await repo.approveCount(id, actor.id, now());
    await repo.addMovement({
      lotId: count.lotId,
      kind: "COUNT",
      quantity: decimal(scaled(count.counted, 3) - scaled(count.theoretical, 3)),
      balanceAfter: count.counted,
      referenceId: count.id,
      actorId: actor.id,
      reason: count.reason,
    });
    await audit(repo, actor.id, id, "IN_COUNT_APPROVED", count.reason, after, count);
    return after;
  }
  return {
    traceBatch: (context: AuthContext, id: string) =>
      scoped(context, {}, (repo, scope) => repo.traceBatch(id, scope)),
    distributionMatrix: (
      context: AuthContext,
      input: StockQuery & { dateFrom: string; dateTo: string },
    ) =>
      scoped(context, input, async (repo, scope) => {
        const duration = (Date.parse(input.dateTo) - Date.parse(input.dateFrom)) / 86_400_000;
        if (duration < 0 || duration > 30)
          throw new AppError(422, "IN_PLAN_RANGE_INVALID", "Chọn tối đa 31 ngày.");
        // Fixed rows and temporary-only rows are combined before pagination.
        const fixed: w.FixedPlan[] = [];
        const overrides: w.PlanOverride[] = [];
        for (let page = 1; ; page += 1) {
          const result = await repo.listFixedPlans(scope, { ...input, page, pageSize: 100 });
          fixed.push(...result.items);
          if (page * 100 >= result.total) break;
        }
        for (let page = 1; ; page += 1) {
          const result = await repo.listOverrides(scope, {
            ...input,
            status: "ACTIVE",
            page,
            pageSize: 100,
          });
          overrides.push(...result.items);
          if (page * 100 >= result.total) break;
        }
        const pairs = new Map<string, { warehouseId: string; inventoryItemId: string }>();
        for (const row of [...fixed, ...overrides])
          pairs.set(`${row.warehouseId}/${row.inventoryItemId}`, row);
        const rows = [...pairs.values()]
          .sort((a, b) =>
            `${a.warehouseId}/${a.inventoryItemId}`.localeCompare(
              `${b.warehouseId}/${b.inventoryItemId}`,
            ),
          )
          .flatMap((pair) => {
            const base = fixed.find(
              (row) =>
                row.warehouseId === pair.warehouseId &&
                row.inventoryItemId === pair.inventoryItemId,
            );
            return Array.from({ length: duration + 1 }, (_, offset) => {
              const date = new Date(Date.parse(input.dateFrom) + offset * 86_400_000)
                .toISOString()
                .slice(0, 10);
              const extras = overrides.filter(
                (row) =>
                  row.warehouseId === pair.warehouseId &&
                  row.inventoryItemId === pair.inventoryItemId &&
                  row.startDate <= date &&
                  row.endDate >= date,
              );
              const extraQuantity = extras.reduce(
                (sum, row) => sum + scaled(row.extraQuantity, 3),
                0n,
              );
              return {
                warehouseId: pair.warehouseId,
                inventoryItemId: pair.inventoryItemId,
                date,
                fixedQuantity: base?.fixedQuantity ?? "0.000",
                extraQuantity: decimal(extraQuantity),
                totalQuantity: decimal(scaled(base?.fixedQuantity ?? "0", 3) + extraQuantity),
                expectedCups:
                  (base?.fixedCupsPerDay ?? 0) +
                  extras.reduce((sum, row) => sum + row.extraCups, 0),
              };
            });
          });
        return {
          items: rows.slice((input.page - 1) * input.pageSize, input.page * input.pageSize),
          total: rows.length,
        };
      }),
    updateReconciliation: (
      context: AuthContext,
      id: string,
      input: z.infer<typeof w.reconciliationCreate> & { lockVersion: number },
    ) =>
      scoped(context, {}, async (repo, scope, actor) => {
        assertInventoryPermission(actor, "inventory.reconcile");
        const before = await repo.findReconciliation(id, scope);
        state(before, ["DRAFT"], input.lockVersion);
        if (!before) throw forbidden();
        if (actor.role !== "ADMIN" && actor.id !== before.countedBy) throw forbidden();
        await counter(repo, scope, before.warehouseId);
        if (
          input.warehouseId !== before.warehouseId ||
          input.date !== before.date ||
          input.shift !== before.shift ||
          input.date !== today()
        )
          throw new AppError(
            422,
            "IN_RECONCILIATION_HEADER_IMMUTABLE",
            "Giữ nguyên kho/ngày/ca của bản nháp; tạo biên bản khác khi đổi ca.",
          );
        if (!(await repo.staffAssignedToWarehouse(input.openerId, before.warehouseId)))
          throw new AppError(422, "IN_OPENER_INVALID", "Người bàn giao không thuộc kho/chi nhánh.");
        if (input.openerId !== actor.id && !input.handoverReason)
          throw new AppError(
            422,
            "IN_HANDOVER_REASON_REQUIRED",
            "Khác người bàn giao/kiểm đếm cần lý do.",
          );
        const beforeSnapshots = await Promise.all(
          before.countIds.map((countId) => repo.findCount(countId, scope)),
        );
        await repo.deleteDraftCounts(before.countIds);
        const countIds: string[] = [];
        for (const line of input.lines) {
          const lot = await repo.findLot(line.lotId, scope);
          if (!lot || lot.warehouseId !== before.warehouseId || lot.lockVersion !== line.lotVersion)
            throw new AppError(
              409,
              "IN_VERSION_CONFLICT",
              "Lô không thuộc kho hoặc tồn đã thay đổi.",
            );
          const count = await repo.createCount(
            {
              code: `REC-${id}-${lot.id}-${input.lockVersion + 1}`,
              lotId: lot.id,
              date: input.date,
              shift: input.shift,
              counted: line.counted,
              reason: line.reason,
              note: input.note,
              lotVersion: lot.lockVersion,
              theoretical: lot.quantity,
              variance: decimal(scaled(lot.quantity, 3) - scaled(line.counted, 3)),
              unitCost: lot.unitCost,
            },
            before.countedBy,
          );
          countIds.push(count.id);
        }
        const after = await repo.replaceReconciliation(id, input.lockVersion, {
          openerId: input.openerId,
          note: input.note,
          handoverReason: input.handoverReason,
          countIds,
        });
        await audit(
          repo,
          actor.id,
          id,
          "IN_RECONCILIATION_UPDATED",
          "Sửa bản nháp đối soát",
          { reconciliation: after, lines: input.lines },
          { reconciliation: before, snapshots: beforeSnapshots },
        );
        return after;
      }),
    withdrawReconciliation: (
      context: AuthContext,
      id: string,
      input: z.infer<typeof w.guardSchema>,
    ) =>
      scoped(context, {}, async (repo, scope, actor) => {
        assertInventoryPermission(actor, "inventory.reconcile");
        const before = await repo.findReconciliation(id, scope);
        state(before, ["PENDING"], input.lockVersion);
        if (!before) throw forbidden();
        if (actor.role !== "ADMIN" && actor.id !== before.countedBy) throw forbidden();
        const after = await repo.updateReconciliation(id, input.lockVersion, "DRAFT");
        await audit(
          repo,
          actor.id,
          id,
          "IN_RECONCILIATION_WITHDRAWN",
          "Rút biên bản về bản nháp",
          after,
          before,
        );
        return after;
      }),
    deleteReconciliation: (
      context: AuthContext,
      id: string,
      input: z.infer<typeof w.guardSchema>,
    ) =>
      scoped(context, {}, async (repo, scope, actor) => {
        assertInventoryPermission(actor, "inventory.reconcile");
        const before = await repo.findReconciliation(id, scope);
        state(before, ["DRAFT", "PENDING"], input.lockVersion);
        if (!before) throw forbidden();
        if (actor.role !== "ADMIN" && actor.id !== before.countedBy) throw forbidden();
        const snapshots = await Promise.all(
          before.countIds.map((countId) => repo.findCount(countId, scope)),
        );
        await repo.deleteDraftCounts(before.countIds);
        await repo.deleteReconciliation(id, input.lockVersion);
        await audit(
          repo,
          actor.id,
          id,
          "IN_RECONCILIATION_DELETED",
          "Xóa đối soát chưa chốt",
          { deleted: true },
          { reconciliation: before, snapshots },
        );
        return { id, deleted: true };
      }),
    listPlans: (context: AuthContext, input: w.WorkflowQuery) =>
      scoped(context, input, (repo, scope) => repo.listPlans(scope, input)),
    createPlan: (context: AuthContext, input: w.PlanInput) =>
      scoped(context, input, async (repo, scope, actor) => {
        await counter(repo, scope, input.warehouseId);
        await items(
          repo,
          input.lines.map((line) => line.inventoryItemId),
        );
        const after = await repo.createPlan({ ...input, createdBy: actor.id });
        await audit(
          repo,
          actor.id,
          after.id,
          "IN_PLAN_CREATED",
          "Lập kế hoạch cấp phát theo ca",
          after,
        );
        return after;
      }),
    submitPlan: (context: AuthContext, id: string, input: z.infer<typeof w.guardSchema>) =>
      scoped(context, {}, async (repo, scope, actor) => {
        const before = await repo.findPlan(id, scope);
        state(before, ["DRAFT"], input.lockVersion);
        if (!before) throw forbidden();
        await counter(repo, scope, before.warehouseId);
        const after = await repo.updatePlan(id, input.lockVersion, "PENDING");
        await audit(repo, actor.id, id, "IN_PLAN_SUBMITTED", "Gửi duyệt kế hoạch", after, before);
        return after;
      }),
    approvePlan: (context: AuthContext, id: string, input: z.infer<typeof w.planApproval>) =>
      scoped(context, {}, async (repo, scope, actor) => {
        manager(actor);
        const before = await repo.findPlan(id, scope);
        state(before, ["PENDING"], input.lockVersion);
        if (!before) throw forbidden();
        await counter(repo, scope, before.warehouseId);
        if (before.createdBy === actor.id)
          throw new AppError(
            403,
            "IN_SELF_APPROVAL_FORBIDDEN",
            "Người lập không được tự duyệt kế hoạch.",
          );
        if (
          input.lines.length !== before.lines.length ||
          input.lines.some((line) => !before.lines.some((row) => row.id === line.id))
        )
          throw new AppError(
            422,
            "IN_PLAN_LINES_REQUIRED",
            "Phải duyệt đầy đủ các dòng của kế hoạch.",
          );
        for (const line of input.lines) await repo.approvePlanLine(line.id, line.approvedQuantity);
        const after = await repo.updatePlan(id, input.lockVersion, "APPROVED", actor.id);
        await audit(
          repo,
          actor.id,
          id,
          "IN_PLAN_APPROVED",
          "Duyệt số lượng kế hoạch",
          after,
          before,
        );
        return after;
      }),
    listFixedPlans: (context: AuthContext, input: StockQuery) =>
      scoped(context, input, (repo, scope) => repo.listFixedPlans(scope, input)),
    saveFixedPlan: (context: AuthContext, input: z.infer<typeof w.fixedPlan>) =>
      scoped(context, input, async (repo, scope, actor) => {
        manager(actor);
        await counter(repo, scope, input.warehouseId);
        await items(repo, [input.inventoryItemId]);
        const before = await repo.findFixedPlan(input.warehouseId, input.inventoryItemId);
        const after = await repo.saveFixedPlan(input, actor.id);
        await audit(
          repo,
          actor.id,
          after.id,
          "IN_FIXED_PLAN_UPDATED",
          "Cập nhật định mức cố định",
          after,
          before,
        );
        return after;
      }),
    listOverrides: (context: AuthContext, input: w.WorkflowQuery) =>
      scoped(context, input, (repo, scope) => repo.listOverrides(scope, input)),
    createOverride: (context: AuthContext, input: z.infer<typeof w.overrideCreate>) =>
      scoped(context, input, async (repo, scope, actor) => {
        await counter(repo, scope, input.warehouseId);
        await items(repo, [input.inventoryItemId]);
        const after = await repo.createOverride(input, actor.id);
        await audit(repo, actor.id, after.id, "IN_PLAN_OVERRIDE_CREATED", input.reason, after);
        return after;
      }),
    expireOverride: (context: AuthContext, id: string, input: z.infer<typeof w.guardSchema>) =>
      scoped(context, {}, async (repo, scope, actor) => {
        manager(actor);
        const before = await repo.findOverride(id, scope);
        state(before, ["ACTIVE"], input.lockVersion);
        if (!before) throw forbidden();
        const after = await repo.updateOverride(id, input.lockVersion, "EXPIRED");
        await audit(repo, actor.id, id, "IN_PLAN_OVERRIDE_EXPIRED", before.reason, after, before);
        return after;
      }),
    promoteOverride: (context: AuthContext, id: string, input: z.infer<typeof w.guardSchema>) =>
      scoped(context, {}, async (repo, scope, actor) => {
        manager(actor);
        const before = await repo.findOverride(id, scope);
        state(before, ["ACTIVE"], input.lockVersion);
        if (!before) throw forbidden();
        if (before.endDate < today())
          throw new AppError(409, "IN_OVERRIDE_EXPIRED", "Bổ sung đã hết hiệu lực.");
        const fixed = await repo.findFixedPlan(before.warehouseId, before.inventoryItemId);
        await repo.saveFixedPlan(
          {
            warehouseId: before.warehouseId,
            inventoryItemId: before.inventoryItemId,
            fixedCupsPerDay: (fixed?.fixedCupsPerDay ?? 0) + before.extraCups,
            fixedQuantity: decimal(
              scaled(fixed?.fixedQuantity ?? "0", 3) + scaled(before.extraQuantity, 3),
            ),
            lockVersion: fixed?.lockVersion ?? null,
          },
          actor.id,
        );
        const after = await repo.updateOverride(id, input.lockVersion, "PROMOTED");
        await audit(repo, actor.id, id, "IN_PLAN_OVERRIDE_PROMOTED", before.reason, after, before);
        return after;
      }),
    getSettings: (context: AuthContext, lookup?: z.infer<typeof w.receivingLookup>) =>
      scoped(context, {}, async (repo, scope) => {
        const settings = await repo.getSettings();
        const schedule = settings.value.receivingSchedule;
        if (schedule && scope.warehouseIds !== null) {
          const branchIds = new Set((await repo.listWarehouses(scope)).map((row) => row.branchId));
          settings.value = {
            ...settings.value,
            receivingSchedule: {
              weekly: schedule.weekly.filter((slot) => branchIds.has(slot.branchId)),
              exceptions: schedule.exceptions.filter((slot) => branchIds.has(slot.branchId)),
            },
          };
        }
        if (!lookup) return settings;
        const destination = await warehouse(repo, scope, lookup.warehouseId);
        const matches = (slot: { branchId: string; shift: string }) =>
          slot.branchId === destination.branchId && slot.shift === lookup.shift;
        const exception = schedule?.exceptions.find(
          (slot) => matches(slot) && slot.date === lookup.date,
        );
        const weekday = new Date(`${lookup.date}T00:00:00Z`).getUTCDay() || 7;
        const weekly = schedule?.weekly.find((slot) => matches(slot) && slot.weekday === weekday);
        return {
          ...settings,
          receivingWindow: exception ? exception.window : (weekly?.window ?? null),
          receivingException: Boolean(exception),
        };
      }),
    saveSettings: (context: AuthContext, input: z.infer<typeof w.settingsUpdate>) =>
      scoped(context, {}, async (repo, _scope, actor) => {
        admin(actor);
        const before = await repo.getSettings();
        const schedule = input.value.receivingSchedule;
        if (schedule) {
          const ids = [
            ...new Set([...schedule.weekly, ...schedule.exceptions].map((slot) => slot.branchId)),
          ];
          if (!(await repo.receivingBranchesExist(ids)))
            throw new AppError(
              422,
              "IN_SCHEDULE_BRANCH_INVALID",
              "Receiving schedules require active branches.",
            );
        }
        const after = await repo.saveSettings({
          ...input,
          value: {
            ...(before.value.receivingSchedule
              ? { receivingSchedule: before.value.receivingSchedule }
              : {}),
            ...input.value,
          },
        });
        await audit(
          repo,
          actor.id,
          actor.id,
          "IN_SETTINGS_UPDATED",
          "Cập nhật cấu hình kho và mua hàng",
          after,
          before,
        );
        return after;
      }),
    listReconciliations: (context: AuthContext, input: w.WorkflowQuery) =>
      scoped(context, input, (repo, scope) => repo.listReconciliations(scope, input)),
    getReconciliation: (context: AuthContext, id: string) =>
      scoped(context, {}, async (repo, scope) => {
        const row = await repo.findReconciliation(id, scope);
        if (!row)
          throw new AppError(404, "IN_RECONCILIATION_NOT_FOUND", "Không tìm thấy đối soát.");
        const counts = await Promise.all(
          row.countIds.map((countId) => repo.findCount(countId, scope)),
        );
        return { ...row, counts };
      }),
    createReconciliation: (context: AuthContext, input: z.infer<typeof w.reconciliationCreate>) =>
      scoped(context, input, async (repo, scope, actor) => {
        assertInventoryPermission(actor, "inventory.reconcile");
        await counter(repo, scope, input.warehouseId);
        if (input.date !== today())
          throw new AppError(
            422,
            "IN_COUNT_DATE_INVALID",
            "Đối soát tồn hiện tại phải dùng ngày hôm nay.",
          );
        if (!(await repo.staffAssignedToWarehouse(input.openerId, input.warehouseId)))
          throw new AppError(422, "IN_OPENER_INVALID", "Người bàn giao không thuộc kho/chi nhánh.");
        if (input.openerId !== actor.id && !input.handoverReason)
          throw new AppError(
            422,
            "IN_HANDOVER_REASON_REQUIRED",
            "Khác người bàn giao/kiểm đếm cần lý do.",
          );
        const countIds: string[] = [];
        for (const line of input.lines) {
          const lot = await repo.findLot(line.lotId, scope);
          if (!lot || lot.warehouseId !== input.warehouseId || lot.lockVersion !== line.lotVersion)
            throw new AppError(
              409,
              "IN_VERSION_CONFLICT",
              "Lô không thuộc kho hoặc tồn đã thay đổi.",
            );
          const count = await repo.createCount(
            {
              code: `REC-${input.warehouseId}-${input.date}-${input.shift}-${lot.id}`,
              lotId: lot.id,
              date: input.date,
              shift: input.shift,
              counted: line.counted,
              reason: line.reason,
              note: input.note,
              lotVersion: lot.lockVersion,
              theoretical: lot.quantity,
              variance: decimal(scaled(lot.quantity, 3) - scaled(line.counted, 3)),
              unitCost: lot.unitCost,
            },
            actor.id,
          );
          countIds.push(count.id);
        }
        const after = await repo.createReconciliation({
          warehouseId: input.warehouseId,
          date: input.date,
          shift: input.shift,
          openerId: input.openerId,
          countedBy: actor.id,
          note: input.note,
          handoverReason: input.handoverReason,
          countIds,
        });
        await audit(
          repo,
          actor.id,
          after.id,
          "IN_RECONCILIATION_CREATED",
          "Lưu đối soát ca và snapshot kiểm đếm",
          {
            reconciliation: after,
            snapshots: await Promise.all(countIds.map((countId) => repo.findCount(countId, scope))),
          },
        );
        return after;
      }),
    submitReconciliation: (
      context: AuthContext,
      id: string,
      input: z.infer<typeof w.guardSchema>,
    ) =>
      scoped(context, {}, async (repo, scope, actor) => {
        assertInventoryPermission(actor, "inventory.reconcile");
        const before = await repo.findReconciliation(id, scope);
        state(before, ["DRAFT"], input.lockVersion);
        if (!before) throw forbidden();
        const after = await repo.updateReconciliation(id, input.lockVersion, "PENDING");
        await audit(
          repo,
          actor.id,
          id,
          "IN_RECONCILIATION_SUBMITTED",
          "Gửi duyệt đối soát",
          after,
          before,
        );
        return after;
      }),
    approveReconciliation: (
      context: AuthContext,
      id: string,
      input: z.infer<typeof w.guardSchema>,
    ) =>
      scoped(context, {}, async (repo, scope, actor) => {
        manager(actor);
        assertInventoryPermission(actor, "inventory.approveCount");
        const before = await repo.findReconciliation(id, scope);
        state(before, ["PENDING"], input.lockVersion);
        if (!before) throw forbidden();
        if (before.countedBy === actor.id)
          throw new AppError(
            403,
            "IN_SELF_APPROVAL_FORBIDDEN",
            "Người kiểm đếm không được tự duyệt đối soát.",
          );
        for (const countId of before.countIds) await approveSnapshot(repo, scope, countId, actor);
        const after = await repo.updateReconciliation(id, input.lockVersion, "APPROVED", actor.id);
        await audit(
          repo,
          actor.id,
          id,
          "IN_RECONCILIATION_APPROVED",
          "Duyệt và khóa đối soát ca",
          after,
          before,
        );
        return after;
      }),
    transferHistory: (context: AuthContext, input: w.WorkflowQuery) =>
      scoped(context, input, (repo, scope) => repo.transferHistory(scope, input)),
    procurementReport: (context: AuthContext, input: w.WorkflowQuery) =>
      scoped(context, input, (repo, scope) => repo.procurementReport(scope, input)),
    listBatches: (context: AuthContext, input: w.WorkflowQuery) =>
      scoped(context, input, (repo, scope) => repo.listBatches(scope, input)),
    getBatch: (context: AuthContext, id: string) =>
      scoped(context, {}, async (repo, scope) => {
        const row = await repo.findBatch(id, scope);
        if (!row) throw new AppError(404, "IN_BATCH_NOT_FOUND", "Không tìm thấy mẻ.");
        return row;
      }),
    createBatch: (context: AuthContext, input: w.BatchInput) =>
      scoped(context, input, async (repo, scope, actor) => {
        assertInventoryPermission(actor, "inventory.production");
        const kitchen = await warehouse(repo, scope, input.warehouseId);
        const source = await warehouse(repo, scope, input.sourceWarehouseId);
        if (kitchen.kind !== "KITCHEN" || !["CENTRAL", "KITCHEN"].includes(source.kind))
          throw new AppError(
            422,
            "IN_BATCH_LOCATION_INVALID",
            "Mẻ phải tạo tại khu chế biến và lấy nguyên liệu từ kho tổng/khu chế biến.",
          );
        const recipe = await repo.findPrepRecipe(input.recipeId);
        if (!recipe || !recipe.items.length || scaled(recipe.yieldQuantity, 3) <= 0n)
          throw new AppError(
            422,
            "IN_PREP_RECIPE_REQUIRED",
            "Cần công thức PREP đã duyệt với sản lượng hợp lệ.",
          );
        const inputs: Array<{ lotId: string; plannedQuantity: string }> = [];
        for (const line of recipe.items) {
          let remaining =
            (scaled(line.quantity, 3) * scaled(input.plannedQuantity, 3) +
              scaled(recipe.yieldQuantity, 3) -
              1n) /
            scaled(recipe.yieldQuantity, 3);
          let currentPage = 1;
          while (remaining > 0n) {
            const lots = await repo.listLots(
              scope,
              {
                page: currentPage,
                pageSize: 100,
                warehouseId: source.id,
                inventoryItemId: line.inventoryItemId,
                status: "AVAILABLE",
              },
              today(),
            );
            for (const lot of lots.items) {
              const available = scaled(lotAvailable(lot, today()), 3);
              const take = available < remaining ? available : remaining;
              if (take > 0n) {
                inputs.push({ lotId: lot.id, plannedQuantity: decimal(take) });
                await repo.updateLot(lot.id, lot.lockVersion, {
                  reservedQuantity: decimal(scaled(lot.reservedQuantity, 3) + take),
                });
                remaining -= take;
              }
              if (remaining === 0n) break;
            }
            if (currentPage * 100 >= lots.total) break;
            currentPage += 1;
          }
          if (remaining > 0n)
            throw new AppError(
              409,
              "IN_INSUFFICIENT_STOCK",
              "Không đủ nguyên liệu F0 khả dụng để giữ chỗ cho mẻ.",
            );
        }
        const after = await repo.createBatch({
          ...input,
          recipeSnapshot: recipe,
          operatorId: actor.id,
          inputs,
        });
        await audit(
          repo,
          actor.id,
          after.id,
          "IN_BATCH_CREATED",
          "Giữ chỗ nguyên liệu theo công thức PREP đã duyệt",
          after,
        );
        return after;
      }),
    holdBatch: (
      context: AuthContext,
      id: string,
      input: z.infer<typeof w.guardSchema> & { hold: boolean; reason: string },
    ) =>
      scoped(context, {}, async (repo, scope, actor) => {
        assertInventoryPermission(actor, "inventory.production");
        const before = await repo.findBatch(id, scope);
        state(before, input.hold ? ["PROCESSING"] : ["HELD"], input.lockVersion);
        if (!before) throw forbidden();
        await warehouse(repo, scope, before.warehouseId);
        if (before.actualQuantity !== null)
          throw new AppError(
            409,
            "IN_BATCH_FINALIZED",
            "Mẻ đã kiểm định/hoàn tất không thể chạy lại.",
          );
        const after = await repo.updateBatch(id, input.lockVersion, {
          status: input.hold ? "HELD" : "PROCESSING",
        });
        await audit(repo, actor.id, id, "IN_BATCH_HOLD_UPDATED", input.reason, after, before);
        return after;
      }),
    cancelBatch: (
      context: AuthContext,
      id: string,
      input: z.infer<typeof w.guardSchema> & { reason: string },
    ) =>
      scoped(context, {}, async (repo, scope, actor) => {
        assertInventoryPermission(actor, "inventory.production");
        const before = await repo.findBatch(id, scope);
        state(before, ["PROCESSING", "HELD"], input.lockVersion);
        if (!before) throw forbidden();
        await warehouse(repo, scope, before.warehouseId);
        if (before.actualQuantity !== null)
          throw new AppError(409, "IN_BATCH_FINALIZED", "Mẻ đã hoàn tất không thể hủy.");
        for (const line of before.inputs) {
          const lot = await repo.findLot(line.lotId, scope);
          if (!lot) throw new AppError(404, "IN_LOT_NOT_FOUND", "Không thấy lô nguồn.");
          await repo.updateLot(lot.id, lot.lockVersion, {
            reservedQuantity: decimal(
              scaled(lot.reservedQuantity, 3) - scaled(line.plannedQuantity, 3),
            ),
          });
        }
        const after = await repo.updateBatch(id, input.lockVersion, { status: "CANCELLED" });
        await audit(repo, actor.id, id, "IN_BATCH_CANCELLED", input.reason, after, before);
        return after;
      }),
    completeBatch: (context: AuthContext, id: string, input: z.infer<typeof w.batchComplete>) =>
      scoped(context, {}, async (repo, scope, actor) => {
        assertInventoryPermission(actor, "inventory.production");
        const before = await repo.findBatch(id, scope);
        state(before, ["PROCESSING"], input.lockVersion);
        if (!before) throw forbidden();
        await warehouse(repo, scope, before.warehouseId);
        if (input.expiryDate <= today())
          throw new AppError(422, "IN_INVALID_LOT_DATES", "Hạn dùng mẻ phải sau ngày hoàn tất.");
        let cost = 0n;
        for (const line of before.inputs) {
          const lot = await repo.findLot(line.lotId, scope);
          if (
            !lot ||
            lot.quality !== "PASS" ||
            lot.isLocked ||
            (lot.expiryDate && lot.expiryDate <= today())
          )
            throw new AppError(
              409,
              "IN_BATCH_INPUT_UNUSABLE",
              "Nguyên liệu giữ chỗ đã hết hạn/bị khóa/cách ly; cần hủy và kiểm tra lại mẻ.",
            );
          await changeStock(repo, scope, {
            lotId: line.lotId,
            quantity: line.plannedQuantity,
            releaseReserved: line.plannedQuantity,
            referenceId: id,
            actorId: actor.id,
            kind: "PRODUCTION",
            reason: input.reason,
          });
          cost += scaled(line.plannedQuantity, 3) * scaled(lot.unitCost, 6);
        }
        const unitCost = decimal(
          (cost + scaled(input.actualQuantity, 3) / 2n) / scaled(input.actualQuantity, 3),
          6,
        );
        const output = await repo.createLot({
          code: before.code,
          inventoryItemId: before.recipeSnapshot.outputItemId,
          warehouseId: before.warehouseId,
          manufactureDate: today(),
          expiryDate: input.expiryDate,
          quantity: input.actualQuantity,
          unitCost,
          quality: input.quality === "PASS" ? "PASS" : "QUARANTINE",
        });
        await repo.addMovement({
          lotId: output.id,
          kind: "PRODUCTION_OUTPUT",
          quantity: input.actualQuantity,
          balanceAfter: input.actualQuantity,
          referenceId: id,
          actorId: actor.id,
          reason: input.reason,
        });
        await repo.completeBatchInputs(id);
        const after = await repo.updateBatch(id, input.lockVersion, {
          status: input.quality === "PASS" ? "COMPLETED" : "FAILED",
          quality: input.quality,
          actualQuantity: input.actualQuantity,
          wasteQuantity: input.wasteQuantity,
          expiryDate: input.expiryDate,
          approverId: actor.id,
          outputLotId: output.id,
          completedAt: now(),
        });
        await audit(repo, actor.id, id, "IN_BATCH_COMPLETED", input.reason, after, before);
        return after;
      }),
    listTransfers: (context: AuthContext, input: w.WorkflowQuery) =>
      scoped(context, input, (repo, scope) => repo.listTransfers(scope, input)),
    getTransfer: (context: AuthContext, id: string) =>
      scoped(context, {}, async (repo, scope) => {
        const row = await repo.findTransfer(id, scope);
        if (!row)
          throw new AppError(404, "IN_TRANSFER_NOT_FOUND", "Không tìm thấy phiếu cấp phát.");
        return row;
      }),
    createTransfer: (context: AuthContext, input: w.TransferInput) =>
      scoped(context, {}, async (repo, scope, actor) => {
        assertInventoryPermission(actor, "inventory.transferDispatch");
        const source = await warehouse(repo, scope, input.sourceId);
        const destination = await warehouse(repo, { warehouseIds: null }, input.destinationId);
        if (
          (source.kind === "COUNTER" && destination.kind !== "COUNTER") ||
          destination.kind === "CENTRAL"
        )
          throw new AppError(
            422,
            "IN_TRANSFER_LOCATION_INVALID",
            "Cấp phát từ kho tổng/khu chế biến đến bếp/quầy, hoặc điều chuyển giữa hai quầy.",
          );
        if (input.planId) {
          const plan = await repo.findPlan(input.planId, { warehouseIds: null });
          if (
            !plan ||
            plan.status !== "APPROVED" ||
            plan.warehouseId !== destination.id ||
            plan.date !== input.date ||
            plan.shift !== input.shift
          )
            throw new AppError(
              422,
              "IN_PLAN_MISMATCH",
              "Kế hoạch phải đã duyệt, đúng kho nhận, ngày và ca.",
            );
        }
        for (const line of input.lines) {
          const lot = await repo.findLot(line.lotId, scope);
          if (
            !lot ||
            lot.warehouseId !== source.id ||
            scaled(lotAvailable(lot, today()), 3) < scaled(line.proposedQuantity, 3)
          )
            throw new AppError(
              409,
              "IN_INSUFFICIENT_STOCK",
              "Lô không đúng kho nguồn hoặc thiếu tồn khả dụng.",
            );
        }
        const after = await repo.createTransfer({ ...input, senderId: actor.id });
        await audit(
          repo,
          actor.id,
          after.id,
          "IN_TRANSFER_CREATED",
          "Lập phiếu cấp phát; chưa xuất tồn",
          after,
        );
        return after;
      }),
    requestTransfer: (context: AuthContext, id: string, input: z.infer<typeof w.guardSchema>) =>
      scoped(context, {}, async (repo, scope, actor) => {
        assertInventoryPermission(actor, "inventory.transferDispatch");
        const before = await repo.findTransfer(id, scope);
        state(before, ["DRAFT"], input.lockVersion);
        if (!before) throw forbidden();
        await warehouse(repo, scope, before.sourceId);
        const after = await repo.updateTransfer(id, input.lockVersion, {
          status: "PENDING_DISPATCH",
        });
        await audit(
          repo,
          actor.id,
          id,
          "IN_TRANSFER_REQUESTED",
          "Yêu cầu xuất giao",
          after,
          before,
        );
        return after;
      }),
    dispatchTransfer: (context: AuthContext, id: string, input: z.infer<typeof w.guardSchema>) =>
      scoped(context, {}, async (repo, scope, actor) => {
        assertInventoryPermission(actor, "inventory.transferDispatch");
        const before = await repo.findTransfer(id, scope);
        state(before, ["PENDING_DISPATCH"], input.lockVersion);
        if (!before) throw forbidden();
        await warehouse(repo, scope, before.sourceId);
        await warehouse(repo, { warehouseIds: null }, before.destinationId);
        if (before.planId) {
          const plan = await repo.findPlan(before.planId, { warehouseIds: null });
          if (!plan || plan.status !== "APPROVED")
            throw new AppError(409, "IN_PLAN_MISMATCH", "Kế hoạch không còn hợp lệ để cấp phát.");
          const alreadySent = await repo.planDispatchedQuantities(plan.id);
          const requested = new Map<string, bigint>();
          for (const line of before.lines) {
            const lot = await repo.findLot(line.lotId, scope);
            if (!lot) throw new AppError(404, "IN_LOT_NOT_FOUND", "Không thấy lô nguồn.");
            requested.set(
              lot.inventoryItemId,
              (requested.get(lot.inventoryItemId) ?? 0n) + scaled(line.proposedQuantity, 3),
            );
          }
          for (const [inventoryItemId, quantity] of requested) {
            const approved = plan.lines.find(
              (line) => line.inventoryItemId === inventoryItemId,
            )?.approvedQuantity;
            const sent =
              alreadySent.find((line) => line.inventoryItemId === inventoryItemId)?.quantity ?? "0";
            if (
              approved === undefined ||
              approved === null ||
              quantity + scaled(sent, 3) > scaled(approved, 3)
            )
              throw new AppError(
                409,
                "IN_PLAN_QUANTITY_EXCEEDED",
                "Tổng cấp phát vượt số lượng đã duyệt trong kế hoạch.",
              );
          }
        }
        for (const line of before.lines)
          await changeStock(repo, scope, {
            lotId: line.lotId,
            quantity: line.proposedQuantity,
            referenceId: id,
            actorId: actor.id,
            kind: "TRANSFER_OUT",
            reason: before.code,
          });
        await repo.dispatchTransferLines(id);
        const after = await repo.updateTransfer(id, input.lockVersion, {
          status: "IN_TRANSIT",
          sentAt: now(),
          senderId: actor.id,
        });
        await audit(repo, actor.id, id, "IN_TRANSFER_DISPATCHED", before.code, after, before);
        return after;
      }),
    receiveTransfer: (
      context: AuthContext,
      id: string,
      input: z.infer<typeof w.transferReceiveCommand>,
    ) =>
      scoped(context, {}, async (repo, scope, actor) => {
        assertInventoryPermission(actor, "inventory.transferReceive");
        const before = await repo.findTransfer(id, scope);
        state(before, "resolution" in input ? ["DISCREPANCY"] : ["IN_TRANSIT"], input.lockVersion);
        if (!before) throw forbidden();
        await warehouse(repo, scope, before.destinationId);
        if ("resolution" in input) {
          manager(actor);
          const after = await repo.updateTransfer(id, input.lockVersion, {
            status: "RECEIVED",
            discrepancyResolution: input.resolution,
            resolvedAt: now(),
            resolvedBy: actor.id,
          });
          await audit(
            repo,
            actor.id,
            id,
            "IN_TRANSFER_DISCREPANCY_RESOLVED",
            input.resolution,
            after,
            before,
          );
          return after;
        }
        if (input.lines.length !== before.lines.length)
          throw new AppError(422, "IN_TRANSFER_LINES_REQUIRED", "Cần kiểm nhận đủ các dòng phiếu.");
        let mismatch = false;
        for (const line of input.lines) {
          const sent = before.lines.find((row) => row.id === line.id);
          if (!sent || scaled(line.receivedQuantity, 3) > scaled(sent.sentQuantity, 3))
            throw new AppError(
              422,
              "IN_TRANSFER_RECEIPT_INVALID",
              "Thực nhận phải từ 0 đến lượng thực cấp.",
            );
          if (scaled(line.receivedQuantity, 3) !== scaled(sent.sentQuantity, 3)) mismatch = true;
          let destinationLotId: string | null = null;
          if (scaled(line.receivedQuantity, 3) > 0n) {
            const sourceLot = await repo.findLot(sent.lotId, { warehouseIds: null });
            if (!sourceLot) throw new AppError(404, "IN_LOT_NOT_FOUND", "Không tìm thấy lô nguồn.");
            const expired = sourceLot.expiryDate !== null && sourceLot.expiryDate <= today();
            const lot = await repo.createLot({
              code: sourceLot.code,
              inventoryItemId: sourceLot.inventoryItemId,
              warehouseId: before.destinationId,
              manufactureDate: sourceLot.manufactureDate,
              expiryDate: sourceLot.expiryDate,
              quantity: line.receivedQuantity,
              unitCost: sourceLot.unitCost,
              quality:
                expired || sourceLot.isLocked || sourceLot.quality !== "PASS"
                  ? "QUARANTINE"
                  : "PASS",
            });
            destinationLotId = lot.id;
            await repo.addMovement({
              lotId: lot.id,
              kind: "TRANSFER_IN",
              quantity: line.receivedQuantity,
              balanceAfter: line.receivedQuantity,
              referenceId: id,
              actorId: actor.id,
              reason: input.reason || before.code,
            });
          }
          await repo.receiveTransferLine(line.id, line.receivedQuantity, destinationLotId);
        }
        if (mismatch && !input.reason)
          throw new AppError(
            422,
            "IN_DISCREPANCY_REASON_REQUIRED",
            "Chênh lệch giao/nhận cần lý do.",
          );
        const after = await repo.updateTransfer(id, input.lockVersion, {
          status: mismatch ? "DISCREPANCY" : "RECEIVED",
          receiverId: actor.id,
          discrepancyReason: input.reason,
          receivedAt: now(),
        });
        await audit(
          repo,
          actor.id,
          id,
          "IN_TRANSFER_RECEIVED",
          input.reason || before.code,
          after,
          before,
        );
        return after;
      }),
    listSuppliers: (context: AuthContext, input: StockQuery) =>
      scoped(context, {}, (repo) => repo.listSuppliers(input)),
    getSupplier: (context: AuthContext, id: string) =>
      scoped(context, {}, async (repo) => {
        const row = await repo.findSupplier(id);
        if (!row) throw new AppError(404, "IN_SUPPLIER_NOT_FOUND", "Không tìm thấy nhà cung cấp.");
        return row;
      }),
    createSupplier: (context: AuthContext, input: w.SupplierInput) =>
      scoped(context, {}, async (repo, _scope, actor) => {
        admin(actor);
        const after = await repo.createSupplier(input);
        await audit(repo, actor.id, after.id, "IN_SUPPLIER_CREATED", "Tạo nhà cung cấp", after);
        return after;
      }),
    updateSupplier: (context: AuthContext, id: string, input: z.infer<typeof w.supplierPatch>) =>
      scoped(context, {}, async (repo, _scope, actor) => {
        admin(actor);
        const before = await repo.findSupplier(id);
        if (!before)
          throw new AppError(404, "IN_SUPPLIER_NOT_FOUND", "Không tìm thấy nhà cung cấp.");
        const after = await repo.updateSupplier(id, input);
        await audit(
          repo,
          actor.id,
          id,
          "IN_SUPPLIER_UPDATED",
          "Cập nhật nhà cung cấp",
          after,
          before,
        );
        return after;
      }),
    listPurchases: (context: AuthContext, input: w.WorkflowQuery) =>
      scoped(context, input, (repo, scope) => repo.listPurchases(scope, input)),
    getPurchase: (context: AuthContext, id: string) =>
      scoped(context, {}, async (repo, scope) => {
        const row = await repo.findPurchase(id, scope);
        if (!row) throw new AppError(404, "IN_PURCHASE_NOT_FOUND", "Không tìm thấy đơn mua.");
        return row;
      }),
    createPurchase: (context: AuthContext, input: w.PurchaseInput) =>
      scoped(context, input, async (repo, scope, actor) => {
        admin(actor);
        assertInventoryPermission(actor, "inventory.purchaseManage");
        const destination = await warehouse(repo, scope, input.warehouseId);
        if (destination.kind !== "CENTRAL")
          throw new AppError(422, "IN_RECEIPT_CENTRAL_ONLY", "Đơn mua phải nhận tại kho tổng.");
        if (!(await repo.findSupplier(input.supplierId))?.isActive)
          throw new AppError(
            422,
            "IN_SUPPLIER_INACTIVE",
            "Nhà cung cấp không có hoặc đã tạm ngưng.",
          );
        await items(
          repo,
          input.lines.map((line) => line.inventoryItemId),
        );
        const subtotal = input.lines.reduce(
          (sum, line) =>
            sum +
            (scaled(line.orderedQuantity, 3) * scaled(line.unitPrice, 6) + 5_000_000n) /
              10_000_000n,
          0n,
        );
        const discount = scaled(input.discount, 2);
        const total = subtotal - discount + scaled(input.shipping, 2) + scaled(input.tax, 2);
        if (discount > subtotal || scaled(input.paid, 2) > total || total > 99_999_999_999_999_999n)
          throw new AppError(
            422,
            "IN_PURCHASE_TOTAL_INVALID",
            "Chiết khấu, thanh toán hoặc tổng tiền vượt giới hạn.",
          );
        const after = await repo.createPurchase({
          ...input,
          subtotal: decimal(subtotal, 2),
          total: decimal(total, 2),
          createdBy: actor.id,
        });
        await audit(
          repo,
          actor.id,
          after.id,
          "IN_PURCHASE_CREATED",
          "Lưu đơn mua nháp; chưa nhập tồn",
          after,
        );
        return after;
      }),
    placePurchase: (context: AuthContext, id: string, input: z.infer<typeof w.guardSchema>) =>
      scoped(context, {}, async (repo, scope, actor) => {
        admin(actor);
        assertInventoryPermission(actor, "inventory.purchaseManage");
        const before = await repo.findPurchase(id, scope);
        state(before, ["DRAFT"], input.lockVersion);
        if (!before) throw forbidden();
        await warehouse(repo, scope, before.warehouseId);
        if (!(await repo.findSupplier(before.supplierId))?.isActive)
          throw new AppError(422, "IN_SUPPLIER_INACTIVE", "Nhà cung cấp đã tạm ngưng.");
        const after = await repo.updatePurchaseState(id, input.lockVersion, "PLACED");
        await audit(repo, actor.id, id, "IN_PURCHASE_PLACED", "Xác nhận đặt hàng", after, before);
        return after;
      }),
    cancelPurchase: (
      context: AuthContext,
      id: string,
      input: z.infer<typeof w.guardSchema> & { reason: string },
    ) =>
      scoped(context, {}, async (repo, scope, actor) => {
        admin(actor);
        assertInventoryPermission(actor, "inventory.purchaseManage");
        const before = await repo.findPurchase(id, scope);
        state(before, ["DRAFT", "PLACED"], input.lockVersion);
        if (!before) throw forbidden();
        if (scaled(before.paid, 2) > 0n)
          throw new AppError(
            409,
            "IN_PURCHASE_PAID",
            "Đơn đã thanh toán cần đối soát tiền trước khi hủy.",
          );
        const after = await repo.updatePurchaseState(id, input.lockVersion, "CANCELLED");
        await audit(repo, actor.id, id, "IN_PURCHASE_CANCELLED", input.reason, after, before);
        return after;
      }),
    payPurchase: (
      context: AuthContext,
      id: string,
      input: z.infer<typeof w.guardSchema> & { paid: string; reason: string },
    ) =>
      scoped(context, {}, async (repo, scope, actor) => {
        admin(actor);
        assertInventoryPermission(actor, "inventory.purchaseManage");
        const before = await repo.findPurchase(id, scope);
        state(before, ["PLACED", "PARTIAL", "RECEIVED"], input.lockVersion);
        if (!before) throw forbidden();
        if (
          scaled(input.paid, 2) < scaled(before.paid, 2) ||
          scaled(input.paid, 2) - scaled(before.refundedVnd, 2) >
            scaled(before.total, 2) - scaled(before.creditVnd, 2)
        )
          throw new AppError(
            422,
            "IN_PAYMENT_INVALID",
            "Tổng đã trả phải tăng và không vượt tổng đơn.",
          );
        const after = await repo.updatePurchaseState(
          id,
          input.lockVersion,
          before.status,
          input.paid,
        );
        await audit(
          repo,
          actor.id,
          id,
          "IN_PURCHASE_PAYMENT_RECORDED",
          input.reason,
          after,
          before,
        );
        return after;
      }),
    receivePurchase: (context: AuthContext, id: string, input: z.infer<typeof w.purchaseReceive>) =>
      scoped(context, {}, async (repo, scope, actor) => {
        assertInventoryPermission(actor, "inventory.receive");
        const order = await repo.findPurchase(id, scope);
        state(order, ["PLACED", "PARTIAL"], input.lockVersion);
        if (!order) throw forbidden();
        await warehouse(repo, scope, order.warehouseId);
        for (const line of input.lines) {
          const ordered = order.lines.find((row) => row.id === line.purchaseLineId);
          if (
            !ordered ||
            scaled(line.receivedQuantity, 3) >
              scaled(ordered.orderedQuantity, 3) - scaled(ordered.receivedQuantity, 3)
          )
            throw new AppError(
              422,
              "IN_RECEIPT_EXCEEDS_ORDER",
              "Lượng thực nhận vượt lượng còn lại hoặc dòng hàng không thuộc PO.",
            );
          if (scaled(line.receivedQuantity, 3) === 0n) {
            if (!line.note && !input.note)
              throw new AppError(422, "IN_RECEIPT_REASON_REQUIRED", "Nhận 0 cần lý do.");
            continue;
          }
          if (!line.lotCode)
            throw new AppError(422, "IN_LOT_CODE_REQUIRED", "Dòng có nhận cần mã lô.");
          const item = await repo.findItem(ordered.inventoryItemId);
          if (!item) throw new AppError(422, "IN_ITEM_NOT_FOUND", "Không tìm thấy nguyên liệu.");
          validateLotDates(
            {
              ...line,
              note: line.note || input.note,
            },
            item.shelfLifeDays !== null,
            today(),
          );
          await validateReceivingPolicy(repo, line, item.shelfLifeDays, today());
        }
        const after = await repo.receivePurchase(order, input, actor.id);
        const updated = await repo.findPurchase(id, scope);
        if (!updated) throw forbidden();
        const complete = updated.lines.every(
          (line) => scaled(line.receivedQuantity, 3) === scaled(line.orderedQuantity, 3),
        );
        const partial = updated.lines.some((line) => scaled(line.receivedQuantity, 3) > 0n);
        await repo.updatePurchaseState(
          id,
          input.lockVersion,
          complete ? "RECEIVED" : partial ? "PARTIAL" : "PLACED",
        );
        await audit(repo, actor.id, after.id, "IN_PURCHASE_RECEIVED", input.document, {
          receipt: after,
          submission: input,
        });
        return after;
      }),
  };
}
