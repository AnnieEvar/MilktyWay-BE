import { z } from "zod";
import type { AuthContext } from "../../../shared/application/auth-context.js";
import { AppError, forbidden } from "../../../shared/application/errors.js";
import { hasPermission, type Principal } from "../../auth-users/index.js";
import { decimal, scaled, type StockScope } from "../domain/stock.js";
import * as p from "../domain/p1.js";
import type { InventoryRepository, InventoryUnitOfWork } from "./ports/inventory.repository.js";
import { assertInventoryPermission, createInventoryAccess } from "./inventory-access.js";

type Deps = {
  identity: { me(context: AuthContext): Promise<Principal> };
  unitOfWork: InventoryUnitOfWork;
  clock?: { now(): Date };
};
export function createInventoryP1Service(deps: Deps) {
  const { scoped, audit, warehouse, now } = createInventoryAccess(deps);
  async function shortageAccess<T>(
    context: AuthContext,
    work: (
      repo: InventoryRepository,
      scope: p.ShortageScope,
      actor: Extract<Principal, { kind: "STAFF" }>["user"],
    ) => Promise<T>,
  ) {
    const principal = await deps.identity.me(context);
    if (
      principal.kind !== "STAFF" ||
      principal.user.status !== "ACTIVE" ||
      (!hasPermission(principal, "inventory.reportShortage") &&
        !hasPermission(principal, "inventory.read"))
    )
      throw forbidden();
    const actor = principal.user;
    return deps.unitOfWork.run(async (repo) => {
      if (actor.role === "ADMIN") return work(repo, { branchIds: null, warehouseIds: null }, actor);
      const assignments = actor.assignments.filter(
        (assignment) => !assignment.endedAt && assignment.startedAt <= now(),
      );
      const branches = new Set(
        assignments.flatMap((assignment) => (assignment.branchId ? [assignment.branchId] : [])),
      );
      const warehouses = (await repo.listWarehouses({ warehouseIds: null })).filter(
        (row) =>
          assignments.some((assignment) => assignment.warehouseId === row.id) ||
          (actor.role === "BRANCH_MANAGER" && row.branchId !== null && branches.has(row.branchId)),
      );
      for (const row of warehouses) if (row.branchId) branches.add(row.branchId);
      return work(
        repo,
        { branchIds: [...branches], warehouseIds: warehouses.map((row) => row.id) },
        actor,
      );
    });
  }
  function assertShortageScope(
    scope: p.ShortageScope,
    input: { branchId?: string | null | undefined; warehouseId?: string | null | undefined },
  ) {
    if (
      (input.branchId && scope.branchIds !== null && !scope.branchIds.includes(input.branchId)) ||
      (input.warehouseId &&
        scope.warehouseIds !== null &&
        !scope.warehouseIds.includes(input.warehouseId))
    )
      throw new AppError(
        404,
        "IN_SHORTAGE_LOCATION_NOT_FOUND",
        "Vị trí báo thiếu không thuộc phạm vi được phép.",
      );
  }
  async function returnSource(
    repo: InventoryRepository,
    scope: StockScope,
    receiptLineId: string,
    quantity: string,
    orderId: string,
    settlement: string,
  ) {
    const source = await repo.findReturnSource(receiptLineId);
    if (!source || source.purchaseOrderId !== orderId || !source.purchaseLineId || !source.lotId)
      throw new AppError(
        422,
        "IN_RETURN_SOURCE_INVALID",
        "Dòng trả phải thuộc phiếu kiểm nhận có lô của PO này.",
      );
    if (source.qualityAtReceipt === null)
      throw new AppError(
        409,
        "IN_RECEIPT_QUALITY_UNKNOWN",
        "Dòng kiểm nhận lịch sử chưa có bằng chứng chất lượng ban đầu; cần đối soát trước khi trả.",
      );
    if ((source.qualityAtReceipt === "QUARANTINE") !== (settlement === "RETURN_ONLY"))
      throw new AppError(
        422,
        "IN_RETURN_SETTLEMENT_INVALID",
        "Use RETURN_ONLY for quarantined intake and a financial settlement for accepted intake.",
      );
    if (scaled(quantity, 3) > scaled(source.quantity, 3) - scaled(source.returnedQuantity, 3))
      throw new AppError(
        409,
        "IN_RETURN_EXCEEDS_RECEIPT",
        "Lượng trả vượt lượng đã kiểm nhận còn có thể trả.",
      );
    const lot = await repo.findLot(source.lotId, scope);
    if (!lot || scaled(quantity, 3) > scaled(lot.quantity, 3) - scaled(lot.reservedQuantity, 3))
      throw new AppError(
        409,
        "IN_RETURN_INSUFFICIENT_STOCK",
        "Không đủ tồn chưa giữ chỗ tại lô kiểm nhận để trả NCC.",
      );
    return { source, lot };
  }
  return {
    createShortage: (context: AuthContext, input: p.ShortageInput) =>
      shortageAccess(context, async (repo, scope, actor) => {
        assertShortageScope(scope, input);
        if (!(await repo.shortageReferences(input)))
          throw new AppError(
            422,
            "IN_SHORTAGE_REFERENCE_INVALID",
            "Vị trí, nguyên liệu hoặc món không còn hoạt động.",
          );
        if (await repo.findShortageByRequest(input.clientRequestId))
          throw new AppError(
            409,
            "IN_SHORTAGE_ALREADY_REPORTED",
            "Yêu cầu báo thiếu này đã được ghi nhận.",
          );
        const after = await repo.createShortage(input, actor.id);
        await audit(repo, actor.id, after.id, "IN_SHORTAGE_REPORTED", input.reason, after);
        return after;
      }),
    listShortages: (context: AuthContext, input: z.infer<typeof p.shortageQuery>) =>
      shortageAccess(context, (repo, scope) => {
        assertShortageScope(scope, input);
        return repo.listShortages(scope, input);
      }),
    handleShortage: (context: AuthContext, id: string, input: z.infer<typeof p.shortageUpdate>) =>
      shortageAccess(context, async (repo, scope, actor) => {
        if (actor.role === "POS_STAFF") throw forbidden();
        const before = await repo.findShortage(id, scope);
        if (!before) throw new AppError(404, "IN_SHORTAGE_NOT_FOUND", "Không tìm thấy báo thiếu.");
        if (
          (before.status !== "OPEN" && before.status !== "ACKNOWLEDGED") ||
          (input.status === "ACKNOWLEDGED" && before.status !== "OPEN")
        )
          throw new AppError(
            409,
            "IN_SHORTAGE_STATE_CONFLICT",
            "Báo thiếu đã được xử lý hoặc chuyển trạng thái.",
          );
        const after = await repo.updateShortage(id, input, actor.id);
        await audit(repo, actor.id, id, "IN_SHORTAGE_HANDLED", input.resolution, after, before);
        return after;
      }),
    createSupplierReturn: (context: AuthContext, input: p.ReturnInput) =>
      scoped(context, {}, async (repo, scope, actor) => {
        const order = await repo.findPurchase(input.purchaseOrderId, scope);
        if (!order || ["DRAFT", "CANCELLED"].includes(order.status))
          throw new AppError(
            404,
            "IN_PURCHASE_NOT_FOUND",
            "Không thấy PO đã đặt trong phạm vi kho.",
          );
        await warehouse(repo, scope, order.warehouseId);
        const lots: Record<string, string> = {};
        for (const line of input.lines) {
          const source = await returnSource(
            repo,
            scope,
            line.receiptLineId,
            line.quantity,
            order.id,
            input.settlement,
          );
          lots[line.receiptLineId] = source.lot.id;
        }
        const after = await repo.createSupplierReturn({
          ...input,
          warehouseId: order.warehouseId,
          createdBy: actor.id,
          lots,
        });
        await audit(repo, actor.id, after.id, "IN_SUPPLIER_RETURN_CREATED", input.reason, after);
        return after;
      }),
    listSupplierReturns: (context: AuthContext, input: p.P1Query) =>
      scoped(context, input, (repo, scope) => repo.listSupplierReturns(scope, input)),
    getSupplierReturn: (context: AuthContext, id: string) =>
      scoped(context, {}, async (repo, scope) => {
        const row = await repo.findSupplierReturn(id, scope);
        if (!row)
          throw new AppError(404, "IN_SUPPLIER_RETURN_NOT_FOUND", "Không thấy phiếu trả NCC.");
        return row;
      }),
    confirmSupplierReturn: (context: AuthContext, id: string, input: { lockVersion: number }) =>
      scoped(context, {}, async (repo, scope, actor) => {
        if (actor.role !== "ADMIN") throw forbidden();
        assertInventoryPermission(actor, "inventory.purchaseManage");
        const before = await repo.findSupplierReturn(id, scope);
        if (!before)
          throw new AppError(404, "IN_SUPPLIER_RETURN_NOT_FOUND", "Không thấy phiếu trả NCC.");
        if (before.status !== "DRAFT" || before.lockVersion !== input.lockVersion)
          throw new AppError(
            409,
            "IN_RETURN_STATE_CONFLICT",
            "Phiếu trả đã đổi trạng thái/phiên bản.",
          );
        await warehouse(repo, scope, before.warehouseId);
        const order = await repo.findPurchase(before.purchaseOrderId, scope);
        if (!order) throw new AppError(404, "IN_PURCHASE_NOT_FOUND", "Không thấy PO.");
        const allocations = p.lineCreditAllocations(order);
        const existingCredits = new Map(
          (await repo.purchaseLineCredits(order.id)).map((row) => [row.id, row]),
        );
        const credits: Record<string, string> = {};
        let totalCredit = 0n;
        for (const line of before.lines) {
          const { source, lot } = await returnSource(
            repo,
            scope,
            line.receiptLineId,
            line.quantity,
            order.id,
            before.settlement,
          );
          const balanceAfter = decimal(scaled(lot.quantity, 3) - scaled(line.quantity, 3));
          await repo.updateLot(lot.id, lot.lockVersion, { quantity: balanceAfter });
          await repo.addMovement({
            lotId: lot.id,
            kind: "SUPPLIER_RETURN",
            quantity: `-${line.quantity}`,
            balanceAfter,
            referenceId: before.id,
            actorId: actor.id,
            reason: before.reason,
          });
          let credit = 0n;
          if (source.qualityAtReceipt === "PASS" && source.purchaseLineId) {
            if (before.settlement === "REPLACEMENT")
              await repo.reopenPurchaseLine(source.purchaseLineId, line.quantity);
            else {
              const ordered = order.lines.find((row) => row.id === source.purchaseLineId);
              const prior = existingCredits.get(source.purchaseLineId);
              if (!ordered || !prior)
                throw new AppError(422, "IN_RETURN_SOURCE_INVALID", "Không thấy dòng PO nguồn.");
              const cumulativeQuantity =
                scaled(prior.creditedQuantity, 3) + scaled(line.quantity, 3);
              const orderedQuantity = scaled(ordered.orderedQuantity, 3);
              if (cumulativeQuantity > orderedQuantity)
                throw new AppError(
                  409,
                  "IN_RETURN_CREDIT_EXCEEDED",
                  "Lượng hoàn công nợ vượt lượng mua.",
                );
              const cumulativeCredit =
                ((allocations.get(ordered.id) ?? 0n) * cumulativeQuantity + orderedQuantity / 2n) /
                orderedQuantity;
              credit = cumulativeCredit - scaled(prior.creditedVnd, 2);
              await repo.creditPurchaseLine(ordered.id, line.quantity, decimal(credit, 2));
              existingCredits.set(ordered.id, {
                id: ordered.id,
                creditedQuantity: decimal(cumulativeQuantity),
                creditedVnd: decimal(cumulativeCredit, 2),
              });
            }
          }
          credits[line.id] = decimal(credit, 2);
          totalCredit += credit;
        }
        const newCredit = decimal(scaled(order.creditVnd, 2) + totalCredit, 2);
        await repo.updatePurchaseFinancials(
          order.id,
          order.lockVersion,
          newCredit,
          order.refundedVnd,
        );
        if (before.settlement === "REPLACEMENT") {
          const refreshed = await repo.findPurchase(order.id, scope);
          if (!refreshed) throw forbidden();
          const complete = refreshed.lines.every(
            (line) => scaled(line.receivedQuantity, 3) === scaled(line.orderedQuantity, 3),
          );
          const partial = refreshed.lines.some((line) => scaled(line.receivedQuantity, 3) > 0n);
          await repo.updatePurchaseState(
            order.id,
            refreshed.lockVersion,
            complete ? "RECEIVED" : partial ? "PARTIAL" : "PLACED",
          );
        }
        const after = await repo.updateSupplierReturn(
          id,
          input.lockVersion,
          "CONFIRMED",
          actor.id,
          credits,
          now(),
        );
        await audit(
          repo,
          actor.id,
          id,
          "IN_SUPPLIER_RETURN_CONFIRMED",
          before.reason,
          after,
          before,
        );
        return after;
      }),
    cancelSupplierReturn: (context: AuthContext, id: string, input: { lockVersion: number }) =>
      scoped(context, {}, async (repo, scope, actor) => {
        const before = await repo.findSupplierReturn(id, scope);
        if (!before)
          throw new AppError(404, "IN_SUPPLIER_RETURN_NOT_FOUND", "Không thấy phiếu trả NCC.");
        if (actor.role !== "ADMIN" && actor.id !== before.createdBy) throw forbidden();
        const after = await repo.updateSupplierReturn(
          id,
          input.lockVersion,
          "CANCELLED",
          actor.id,
          {},
          now(),
        );
        await audit(
          repo,
          actor.id,
          id,
          "IN_SUPPLIER_RETURN_CANCELLED",
          before.reason,
          after,
          before,
        );
        return after;
      }),
    recordSupplierRefund: (
      context: AuthContext,
      orderId: string,
      input: z.infer<typeof p.supplierRefundCreate>,
    ) =>
      scoped(context, {}, async (repo, scope, actor) => {
        if (actor.role !== "ADMIN") throw forbidden();
        assertInventoryPermission(actor, "inventory.purchaseManage");
        const order = await repo.findPurchase(orderId, scope);
        if (!order) throw new AppError(404, "IN_PURCHASE_NOT_FOUND", "Không thấy PO.");
        await warehouse(repo, scope, order.warehouseId);
        if (order.lockVersion !== input.lockVersion)
          throw new AppError(409, "IN_VERSION_CONFLICT", "PO đã thay đổi.");
        const balance = p.purchaseBalance(order);
        if (scaled(input.amount, 2) > scaled(balance.refundDueVnd, 2))
          throw new AppError(
            422,
            "IN_REFUND_EXCEEDS_DUE",
            "Tiền hoàn vượt số NCC còn phải hoàn lại.",
          );
        const after = await repo.createSupplierRefund(orderId, input, actor.id);
        await repo.updatePurchaseFinancials(
          orderId,
          input.lockVersion,
          order.creditVnd,
          decimal(scaled(order.refundedVnd, 2) + scaled(input.amount, 2), 2),
        );
        await audit(repo, actor.id, after.id, "IN_SUPPLIER_REFUND_RECORDED", input.reason, after);
        return after;
      }),
    listSupplierRefunds: (context: AuthContext, orderId: string) =>
      scoped(context, {}, async (repo, scope) => {
        if (!(await repo.findPurchase(orderId, scope)))
          throw new AppError(404, "IN_PURCHASE_NOT_FOUND", "Không thấy PO.");
        return repo.listSupplierRefunds(orderId);
      }),
    inventoryPeriodReport: (context: AuthContext, input: z.infer<typeof p.stockPeriodQuery>) =>
      scoped(context, input, (repo, scope) => repo.inventoryPeriodReport(scope, input)),
    receiptsReport: (context: AuthContext, input: p.ReportQuery) =>
      scoped(context, input, (repo, scope) => repo.receiptsReport(scope, input)),
    supplierScorecards: (context: AuthContext, input: p.ReportQuery) =>
      scoped(context, input, (repo, scope) => repo.supplierScorecards(scope, input)),
  };
}
