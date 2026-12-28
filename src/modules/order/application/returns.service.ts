/**
 * RET-01..06: line returns and exchanges of completed orders. The BE orchestrates the refund on
 * completion through the PA refund flow: the refund plan is reserved on approval, every refund
 * carries the return as its reference (one per payment), and a retry only does what is missing.
 * The FE never refunds a return itself.
 */
import { randomUUID } from "node:crypto";
import { AppError, notFound } from "../../../shared/application/errors.js";
import type { AuthContext } from "../../../shared/application/auth-context.js";
import { assertBranchPermission } from "../../auth-users/index.js";
import { requestHash } from "../domain/identity.js";
import { orError } from "../domain/order.js";
import {
  NO_USE,
  allocateRefund,
  assertReturnableOrder,
  assertReturnStatus,
  lineReturnAmount,
  returnCode,
  returnableItems,
  type ReturnDisposition,
  type ReturnMode,
  type ReturnStatus,
} from "../domain/returns.js";
import { priceOrder, type OrderLineInput } from "./order-pricing.js";
import {
  assertOrderInScope,
  requireStaff,
  scopeBranchIds,
  type OrderDeps,
  type StaffPrincipal,
} from "./order.deps.js";
import type {
  RefundPlanPart,
  ReplacementLine,
  ReturnOrder,
  ReturnRecord,
  ReturnRepository,
  ReturnStockItem,
  ReturnUnitOfWork,
} from "./ports/return.repository.js";

type RefundResult = Promise<{ refund: { id: string }; created: boolean }>;
/** The PA operations a return completion uses (implemented by the payment service). */
export interface ReturnRefundPort {
  /** A refund referenced by the return; `items` are posted back to stock with it, once. */
  settleCustomerReturn(
    access: { context: AuthContext },
    paymentId: string,
    input: {
      returnId: string;
      amountVnd: number;
      reason: string;
      shiftId?: string;
      items: ReturnStockItem[];
    },
  ): RefundResult;
  recordCustomerReturnStock(
    access: { context: AuthContext },
    orderId: string,
    input: { returnId: string; reason: string; items: ReturnStockItem[] },
  ): Promise<unknown>;
}

export interface ReturnDeps {
  unitOfWork: ReturnUnitOfWork;
  refunds: ReturnRefundPort;
}

export interface CreateReturnInput {
  orderId: string;
  mode: ReturnMode;
  reason: string;
  lines: {
    orderItemId: string;
    quantity: number;
    disposition: ReturnDisposition;
    stockItems?: ReturnStockItem[] | undefined;
  }[];
  replacementLines?: OrderLineInput[] | undefined;
}

export interface ReturnListQuery {
  branchId?: string | undefined;
  orderId?: string | undefined;
  status?: ReturnStatus | undefined;
  from?: string | undefined;
  to?: string | undefined;
  q?: string | undefined;
  page: number;
  pageSize: number;
}

const MILLI = 1000;
const toMilli = (value: string) => Math.round(Number(value) * MILLI);
const CASH_METHODS = new Set(["CASH", "COD"]);

/** RESTOCK quantities of several lines on the same lot are posted as one stock line. */
function mergeStock(items: readonly ReturnStockItem[]): ReturnStockItem[] {
  const byLot = new Map<string, number>();
  for (const item of items)
    byLot.set(item.lotId, (byLot.get(item.lotId) ?? 0) + toMilli(item.quantity));
  return [...byLot.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([lotId, milli]) => ({ lotId, quantity: String(milli / MILLI) }));
}

/** Plan parts with what each payment already refunded for this return. */
function planProgress(record: ReturnRecord) {
  return record.refundPlan.map((part) => {
    const refunds = record.refunds.filter((refund) => refund.paymentId === part.paymentId);
    const refundedVnd = refunds.reduce((sum, refund) => sum + refund.amountVnd, 0);
    return {
      ...part,
      refundedVnd,
      refundIds: refunds.map((refund) => refund.id),
      status: refundedVnd >= part.amountVnd ? ("REFUNDED" as const) : ("PENDING" as const),
    };
  });
}

const itemSignature = (item: {
  variantId: string;
  quantity: number;
  options: { optionValueId: string; quantity: number }[];
}) =>
  `${item.variantId}|${item.quantity}|${item.options
    .map((option) => `${option.optionValueId}:${option.quantity}`)
    .sort()
    .join(",")}`;

export function returnView(record: ReturnRecord) {
  const refundedVnd = record.refunds.reduce((sum, refund) => sum + refund.amountVnd, 0);
  return {
    id: record.id,
    code: record.code,
    order: { id: record.orderId, code: record.orderCode },
    branch: record.branch,
    status: record.status,
    mode: record.mode,
    reason: record.reason,
    refundVnd: record.refundVnd,
    /** Money reserved per payment on approval and what each already refunded for this return. */
    refundPlan: planProgress(record),
    refundedVnd,
    pendingRefundVnd:
      record.status === "APPROVED" ? Math.max(0, record.refundVnd - refundedVnd) : 0,
    lines: record.lines,
    replacementLines: record.replacementLines,
    replacementSubtotalVnd: record.replacementSubtotalVnd,
    replacementTotalVnd: record.replacementTotalVnd,
    /** > 0: the customer pays the difference; < 0: the store gives it back (EXCHANGE only). */
    differenceVnd:
      record.replacementTotalVnd === null ? null : record.replacementTotalVnd - record.refundVnd,
    replacementOrder: record.replacementOrder,
    requestedBy: record.requestedBy,
    decidedBy: record.decidedBy,
    decidedAt: record.decidedAt,
    decisionNote: record.decisionNote,
    completedBy: record.completedBy,
    completedAt: record.completedAt,
    refunds: record.refunds,
    history: [
      { action: "CREATED", by: record.requestedBy, at: record.createdAt, note: record.reason },
      ...(record.decidedAt
        ? [
            {
              action: record.status === "REJECTED" ? "REJECTED" : "APPROVED",
              by: record.decidedBy,
              at: record.decidedAt,
              note: record.decisionNote,
            },
          ]
        : []),
      ...(record.completedAt
        ? [{ action: "COMPLETED", by: record.completedBy, at: record.completedAt, note: null }]
        : []),
    ],
    lockVersion: record.lockVersion,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
}

export function createReturnService(deps: OrderDeps & { returns?: ReturnDeps | undefined }) {
  const { clock, settings } = deps;
  const required = () => {
    if (!deps.returns) throw new Error("Returns are not configured.");
    return deps.returns;
  };
  const versionConflict = (record: ReturnRecord) =>
    orError(409, "OR_VERSION_CONFLICT", "Phiếu trả hàng đã được người khác thay đổi.", {
      current: returnView(record),
    });
  const reload = async (unitOfWork: ReturnUnitOfWork, id: string) => {
    const record = await unitOfWork.run((repo) => repo.find(id));
    if (!record) throw notFound();
    return returnView(record);
  };

  async function loadScoped(repo: ReturnRepository, principal: StaffPrincipal, id: string) {
    const record = await repo.find(id);
    if (!record) throw notFound();
    assertOrderInScope(principal, record.branch.id);
    return record;
  }

  async function lockedOrder(
    repo: ReturnRepository,
    principal: StaffPrincipal,
    orderId: string,
    exceptReturnId?: string,
  ) {
    const order = await repo.lockOrder(orderId, exceptReturnId);
    if (!order) throw notFound();
    assertOrderInScope(principal, order.branchId);
    return order;
  }

  /**
   * Checks quantities (and, with `amounts`, the stored money) of the lines against what the other
   * returns left, and returns the amount of each line.
   */
  async function priceLines(
    repo: ReturnRepository,
    order: ReturnOrder,
    lines: readonly { orderItemId: string; quantity: number; amountVnd?: number }[],
    excludeReturnId?: string,
  ) {
    const uses = await repo.lineUse(order.id, excludeReturnId);
    const items = new Map(order.items.map((item) => [item.id, item]));
    return lines.map((line, index) => {
      const item = items.get(line.orderItemId);
      if (!item)
        throw orError(422, "OR_RETURN_LINE_INVALID", "Dòng trả không thuộc đơn hàng.", { index });
      const use = uses.get(item.id) ?? NO_USE;
      const remainingQuantity = Math.max(0, item.quantity - use.returned - use.held);
      if (line.quantity > remainingQuantity)
        throw orError(422, "OR_RETURN_QUANTITY_EXCEEDED", "Số lượng trả vượt số còn được trả.", {
          index,
          remainingQuantity,
        });
      const net = item.lineTotalVnd - item.discountVnd;
      const remainingVnd = Math.max(0, net - use.returnedVnd - use.heldVnd);
      if (line.amountVnd !== undefined) {
        if (line.amountVnd > remainingVnd)
          throw orError(
            422,
            "OR_RETURN_AMOUNT_EXCEEDED",
            "Số tiền trả vượt phần còn lại của dòng.",
            {
              index,
              remainingVnd,
            },
          );
        return line.amountVnd;
      }
      return lineReturnAmount(net, item.quantity, use, line.quantity);
    });
  }

  /** RESTOCK lots must be issued to the order, within what is left on each lot. */
  async function assertRestock(
    repo: ReturnRepository,
    orderId: string,
    stockItems: readonly ReturnStockItem[],
    excludeReturnId?: string,
  ) {
    if (!stockItems.length) return;
    const lots = new Map(
      (await repo.restockableLots(orderId, excludeReturnId)).map((lot) => [lot.lotId, lot]),
    );
    for (const item of mergeStock(stockItems)) {
      const lot = lots.get(item.lotId);
      if (!lot || toMilli(item.quantity) > toMilli(lot.maxQuantity))
        throw orError(
          422,
          "OR_RETURN_RESTOCK_INVALID",
          "Lô nhập lại phải là lô đã xuất cho đơn và không vượt lượng còn được nhập.",
          { lotId: item.lotId, maxQuantity: lot?.maxQuantity ?? "0.000" },
        );
    }
  }

  /** EXCHANGE: the replacement sale must be the priced replacement, paid, at the branch. */
  async function assertReplacement(
    repo: ReturnRepository,
    record: ReturnRecord,
    replacementOrderId: string | undefined,
  ) {
    if (record.mode !== "EXCHANGE") {
      if (replacementOrderId)
        throw orError(
          422,
          "OR_RETURN_REPLACEMENT_INVALID",
          "Phiếu hoàn tiền không có đơn thay thế.",
        );
      return;
    }
    if (!replacementOrderId)
      throw orError(
        422,
        "OR_RETURN_REPLACEMENT_REQUIRED",
        "Đổi món cần gắn đơn bán món thay thế khi hoàn tất.",
      );
    const order = await repo.replacementOrder(replacementOrderId, record.id);
    const invalid = (reason: string, details: Record<string, unknown> = {}) =>
      orError(422, "OR_RETURN_REPLACEMENT_INVALID", "Đơn thay thế không khớp phiếu đổi món.", {
        reason,
        ...details,
      });
    if (!order || order.id === record.orderId) throw invalid("NOT_FOUND");
    if (order.branchId !== record.branch.id) throw invalid("OTHER_BRANCH");
    if (order.status === "CANCELLED") throw invalid("CANCELLED");
    if (order.paymentStatus !== "PAID") throw invalid("NOT_PAID");
    if (order.linked) throw invalid("ALREADY_LINKED");
    const expected = record.replacementLines.map(itemSignature).sort();
    const actual = order.items.map(itemSignature).sort();
    if (expected.join(";") !== actual.join(";")) throw invalid("ITEMS_MISMATCH");
    if (
      record.replacementSubtotalVnd !== null &&
      order.subtotalVnd !== record.replacementSubtotalVnd
    )
      throw invalid("TOTAL_MISMATCH", {
        expectedSubtotalVnd: record.replacementSubtotalVnd,
        actualSubtotalVnd: order.subtotalVnd,
      });
  }

  return {
    // --- RET-01 -------------------------------------------------------------
    async returnableItems(context: AuthContext, orderId: string) {
      const principal = await requireStaff(deps, context, "orders.read");
      return required().unitOfWork.run(async (repo) => {
        const order = await lockedOrder(repo, principal, orderId);
        const items = returnableItems(order.items, await repo.lineUse(order.id));
        let reason: string | null = null;
        try {
          assertReturnableOrder(order);
        } catch (error) {
          reason = (error as { code?: string }).code ?? "OR_RETURN_NOT_ALLOWED";
        }
        return {
          order: {
            id: order.id,
            code: order.code,
            status: order.status,
            paymentStatus: order.paymentStatus,
            totalVnd: order.totalVnd,
          },
          eligible: reason === null,
          reason,
          /** What the payments can still refund, money of approved returns excluded. */
          refundableVnd: order.payments.reduce((sum, p) => sum + p.refundableVnd, 0),
          items,
          /**
           * Lots issued to this order (the stock is issued per order, not per line), with what
           * may still go back; `canRestock` = the caller may name them on a return.
           */
          restockableLots: await repo.restockableLots(order.id),
          canRestock: principal.user.role === "ADMIN" || principal.user.assignments.length > 0,
        };
      });
    },

    // --- RET-02 -------------------------------------------------------------
    async createReturn(context: AuthContext, key: string | null, input: CreateReturnInput) {
      const principal = await requireStaff(deps, context, "returns.create");
      const { unitOfWork } = required();
      if (new Set(input.lines.map((line) => line.orderItemId)).size !== input.lines.length)
        throw orError(422, "OR_RETURN_LINE_INVALID", "Mỗi dòng đơn chỉ trả một lần trong phiếu.");
      input.lines.forEach((line, index) => {
        const stock = line.stockItems ?? [];
        if ((line.disposition === "RESTOCK") !== stock.length > 0)
          throw orError(
            422,
            "OR_RETURN_DISPOSITION_INVALID",
            "Chỉ dòng nhập lại kho (RESTOCK) mới khai báo lô và bắt buộc khai báo.",
            { index },
          );
      });
      if ((input.mode === "EXCHANGE") !== Boolean(input.replacementLines?.length))
        throw orError(
          422,
          "OR_RETURN_REPLACEMENT_INVALID",
          "Đổi món cần món thay thế; trả hàng hoàn tiền thì không gửi món thay thế.",
        );
      const hash = key ? requestHash(`staff:${principal.user.id}`, input) : null;
      const replay = async () => {
        if (!key) return null;
        const existing = await unitOfWork.run((repo) => repo.findByKey(principal.user.id, key));
        if (!existing) return null;
        if (existing.requestHash !== hash)
          throw orError(409, "OR_IDEMPOTENCY_CONFLICT", "Mã yêu cầu đã được dùng cho phiếu khác.");
        assertOrderInScope(principal, existing.branch.id);
        return { view: returnView(existing), created: false };
      };
      const previous = await replay();
      if (previous) return previous;

      let id: string;
      try {
        id = await unitOfWork.run(async (repo) => {
          const order = await lockedOrder(repo, principal, input.orderId);
          assertBranchPermission(principal, "returns.create", order.branchId);
          assertReturnableOrder(order);
          const amounts = await priceLines(repo, order, input.lines);
          const refundVnd = amounts.reduce((sum, value) => sum + value, 0);
          allocateRefund(refundVnd, order.payments);
          await assertRestock(
            repo,
            order.id,
            input.lines.flatMap((line) => line.stockItems ?? []),
          );
          let replacementLines: ReplacementLine[] = [];
          let replacementSubtotalVnd: number | null = null;
          let replacementTotalVnd: number | null = null;
          if (input.replacementLines?.length) {
            const quote = await priceOrder(deps.repository, {
              branchId: order.branchId,
              channel: "COUNTER",
              lines: input.replacementLines,
              member: null,
              at: clock(),
              shipping: settings.shipping,
            });
            if (!quote.priced.isValid)
              throw orError(422, "OR_LINES_INVALID", "Món thay thế không hợp lệ.", {
                lines: quote.priced.lines,
              });
            // The configuration as priced, defaults included: the replacement sale must match it.
            replacementLines = quote.priced.lines.flatMap((line) =>
              line.snapshot
                ? [
                    {
                      variantId: line.snapshot.variantId,
                      sku: line.snapshot.sku,
                      productName: line.snapshot.productName,
                      quantity: line.quantity,
                      options: line.snapshot.options.map((option) => ({
                        optionValueId: option.optionValueId,
                        code: option.code,
                        quantity: option.quantity,
                        isDefaultApplied: option.isDefaultApplied,
                      })),
                      unitPriceVnd: line.snapshot.unitPriceVnd,
                      lineTotalVnd: line.lineTotalVnd ?? 0,
                    },
                  ]
                : [],
            );
            replacementSubtotalVnd = quote.totals.subtotalVnd;
            replacementTotalVnd = quote.totals.totalVnd;
          }
          const created = randomUUID();
          const code = returnCode(order.branchCode, await repo.nextSequence(order.branchId));
          await repo.create({
            id: created,
            code,
            orderId: order.id,
            branchId: order.branchId,
            mode: input.mode,
            reason: input.reason,
            refundVnd,
            replacementLines,
            replacementSubtotalVnd,
            replacementTotalVnd,
            requestedById: principal.user.id,
            idempotencyKey: key,
            requestHash: hash,
            lines: input.lines.map((line, index) => ({
              orderItemId: line.orderItemId,
              quantity: line.quantity,
              amountVnd: amounts[index] ?? 0,
              disposition: line.disposition,
              stockItems: line.stockItems ?? [],
            })),
          });
          await repo.audit({
            actorId: principal.user.id,
            targetId: created,
            branchId: order.branchId,
            action: "SALES_RETURN_CREATED",
            reason: input.reason,
            details: { code, orderId: order.id, mode: input.mode, refundVnd },
          });
          return created;
        });
      } catch (error) {
        // Two requests with the same key at once: the loser reads the winner's return.
        if (error instanceof AppError && error.code === "OR_CONFLICT") {
          const raced = await replay();
          if (raced) return raced;
        }
        throw error;
      }
      return { view: await reload(unitOfWork, id), created: true };
    },

    // --- RET-03 -------------------------------------------------------------
    async listReturns(context: AuthContext, query: ReturnListQuery) {
      const principal = await requireStaff(deps, context, "orders.read");
      const page = await required().unitOfWork.run((repo) =>
        repo.list({ ...query, branchIds: scopeBranchIds(principal, query.branchId) }),
      );
      return { items: page.items.map(returnView), total: page.total };
    },

    // --- RET-04 -------------------------------------------------------------
    async getReturn(context: AuthContext, id: string) {
      const principal = await requireStaff(deps, context, "orders.read");
      return returnView(await required().unitOfWork.run((repo) => loadScoped(repo, principal, id)));
    },

    // --- RET-05 -------------------------------------------------------------
    /**
     * APPROVE reserves the refund plan on the payments. REJECT also releases an APPROVED return
     * that refunded nothing yet (a stuck return), logged as SALES_RETURN_RELEASED.
     */
    async decideReturn(
      context: AuthContext,
      id: string,
      input: { decision: "APPROVE" | "REJECT"; note?: string | undefined; lockVersion: number },
    ) {
      const principal = await requireStaff(deps, context, "returns.approve");
      const { unitOfWork } = required();
      await unitOfWork.run(async (repo) => {
        const record = await loadScoped(repo, principal, id);
        assertBranchPermission(principal, "returns.approve", record.branch.id);
        const approve = input.decision === "APPROVE";
        assertReturnStatus(record.status, approve ? ["PENDING"] : ["PENDING", "APPROVED"]);
        if (record.lockVersion !== input.lockVersion) throw versionConflict(record);
        if (record.status === "APPROVED" && record.refunds.length)
          throw orError(
            409,
            "OR_RETURN_REFUND_STARTED",
            "Phiếu đã hoàn một phần; hoàn tất phần còn lại thay vì trả lại phiếu.",
            { refundedVnd: record.refunds.reduce((sum, refund) => sum + refund.amountVnd, 0) },
          );
        let refundPlan: RefundPlanPart[] | undefined;
        if (approve) {
          // Quantities, money and lots are checked again: other returns or refunds may have moved.
          const order = await lockedOrder(repo, principal, record.orderId, record.id);
          assertReturnableOrder(order);
          await priceLines(repo, order, record.lines, record.id);
          await assertRestock(
            repo,
            order.id,
            record.lines.flatMap((line) => line.stockItems),
            record.id,
          );
          const methods = new Map(order.payments.map((payment) => [payment.id, payment.method]));
          refundPlan = allocateRefund(record.refundVnd, order.payments).map((part) => ({
            paymentId: part.paymentId,
            method: methods.get(part.paymentId) ?? "",
            amountVnd: part.amountVnd,
          }));
        }
        const now = clock();
        if (
          !(await repo.update(
            id,
            { lockVersion: input.lockVersion, status: record.status },
            {
              status: approve ? "APPROVED" : "REJECTED",
              decidedById: principal.user.id,
              decidedAt: now,
              decisionNote: input.note ?? null,
              ...(refundPlan ? { refundPlan } : {}),
            },
          ))
        )
          throw versionConflict(record);
        await repo.audit({
          actorId: principal.user.id,
          targetId: id,
          branchId: record.branch.id,
          action: approve
            ? "SALES_RETURN_APPROVED"
            : record.status === "APPROVED"
              ? "SALES_RETURN_RELEASED"
              : "SALES_RETURN_REJECTED",
          reason: input.note ?? record.reason,
          details: {
            code: record.code,
            refundVnd: record.refundVnd,
            ...(refundPlan ? { refundPlan: refundPlan.map((part) => ({ ...part })) } : {}),
          },
        });
      });
      return reload(unitOfWork, id);
    },

    // --- RET-06 -------------------------------------------------------------
    async completeReturn(
      context: AuthContext,
      id: string,
      input: {
        lockVersion: number;
        shiftId?: string | undefined;
        replacementOrderId?: string | undefined;
      },
    ) {
      const principal = await requireStaff(deps, context, "payments.refund");
      const { unitOfWork, refunds } = required();

      // 1. Check everything before any money moves.
      const plan = await unitOfWork.run(async (repo) => {
        const record = await loadScoped(repo, principal, id);
        assertBranchPermission(principal, "payments.refund", record.branch.id);
        // A retry after a lost response reads the finished return; nothing runs twice.
        if (record.status === "COMPLETED") return { record, pending: null };
        assertReturnStatus(record.status, ["APPROVED"]);
        if (record.lockVersion !== input.lockVersion) throw versionConflict(record);
        const order = await lockedOrder(repo, principal, record.orderId, record.id);
        await assertReplacement(repo, record, input.replacementOrderId);
        let lockVersion = record.lockVersion;
        let parts = record.refundPlan;
        const refundedVnd = record.refunds.reduce((sum, refund) => sum + refund.amountVnd, 0);
        const payable = new Map(order.payments.map((payment) => [payment.id, payment]));
        const pendingOf = (planParts: RefundPlanPart[]) =>
          planParts
            .map((part) => ({
              ...part,
              amountVnd:
                part.amountVnd -
                record.refunds
                  .filter((refund) => refund.paymentId === part.paymentId)
                  .reduce((sum, refund) => sum + refund.amountVnd, 0),
            }))
            .filter((part) => part.amountVnd > 0);
        let pending = pendingOf(parts);
        const feasible = pending.every(
          (part) => (payable.get(part.paymentId)?.refundableVnd ?? 0) >= part.amountVnd,
        );
        if (
          record.refundVnd > refundedVnd &&
          (!feasible ||
            pending.reduce((sum, part) => sum + part.amountVnd, 0) !==
              record.refundVnd - refundedVnd)
        ) {
          // A return approved before plans existed, or whose payment moved: plan the rest again.
          const rest = allocateRefund(
            record.refundVnd - refundedVnd,
            order.payments.filter(
              (payment) => !record.refunds.some((refund) => refund.paymentId === payment.id),
            ),
          );
          parts = [
            ...record.refundPlan.filter((part) =>
              record.refunds.some((refund) => refund.paymentId === part.paymentId),
            ),
            ...rest.map((part) => ({
              paymentId: part.paymentId,
              method: payable.get(part.paymentId)?.method ?? "",
              amountVnd: part.amountVnd,
            })),
          ];
          if (!(await repo.update(id, { lockVersion, status: "APPROVED" }, { refundPlan: parts })))
            throw versionConflict(record);
          lockVersion += 1;
          await repo.audit({
            actorId: principal.user.id,
            targetId: id,
            branchId: record.branch.id,
            action: "SALES_RETURN_REPLANNED",
            reason: record.reason,
            details: { code: record.code, refundPlan: parts.map((part) => ({ ...part })) },
          });
          pending = pendingOf(parts);
        }
        if (pending.some((part) => CASH_METHODS.has(part.method))) {
          if (!input.shiftId)
            throw new AppError(422, "PA_SHIFT_REQUIRED", "Hoàn tiền mặt cần chọn ca đang mở.");
          const shift = await repo.shift(input.shiftId);
          if (!shift || shift.branchId !== record.branch.id) throw notFound();
          if (shift.closedAt) throw new AppError(409, "PA_SHIFT_CLOSED", "Ca thu tiền đã đóng.");
        }
        const items = mergeStock(
          record.lines.flatMap((line) => (line.disposition === "RESTOCK" ? line.stockItems : [])),
        );
        // Stock is posted with the first refund of the return (same transaction in PA).
        const stockPosted = record.refunds.some((refund) =>
          record.refundPlan.some((part) => part.paymentId === refund.paymentId),
        );
        if (items.length && !stockPosted) await assertRestock(repo, order.id, items, record.id);
        return { record, pending, items: stockPosted ? [] : items, lockVersion };
      });
      if (!plan.pending) return returnView(plan.record);

      // 2. Refund what is missing, one reference per payment; a replay or a race is harmless.
      const { record, pending, items, lockVersion } = plan;
      const access = { context };
      const reason = `Trả hàng ${record.code}: ${record.reason}`.slice(0, 300);
      const shift = input.shiftId ? { shiftId: input.shiftId } : {};
      for (const [index, part] of pending.entries()) {
        try {
          await refunds.settleCustomerReturn(access, part.paymentId, {
            returnId: record.id,
            amountVnd: part.amountVnd,
            reason,
            ...shift,
            items: index === 0 ? items : [],
          });
        } catch (error) {
          const current = await unitOfWork.run((repo) => repo.find(id));
          if (!current?.refunds.some((refund) => refund.paymentId === part.paymentId)) throw error;
        }
      }
      if (!pending.length && items.length)
        await refunds.recordCustomerReturnStock(access, record.orderId, {
          returnId: record.id,
          reason,
          items,
        });

      // 3. Close the return once all of its money is refunded.
      await unitOfWork.run(async (repo) => {
        const current = await repo.find(id);
        if (!current) throw notFound();
        if (current.status === "COMPLETED") return;
        const refundedVnd = current.refunds.reduce((sum, refund) => sum + refund.amountVnd, 0);
        if (refundedVnd !== current.refundVnd)
          throw orError(409, "OR_RETURN_REFUND_INCOMPLETE", "Phiếu chưa hoàn đủ tiền, thử lại.", {
            refundedVnd,
            refundVnd: current.refundVnd,
          });
        const now = clock();
        const done = await repo.update(
          id,
          { lockVersion, status: "APPROVED" },
          {
            status: "COMPLETED",
            completedById: principal.user.id,
            completedAt: now,
            refundIds: current.refunds.map((refund) => refund.id),
            replacementOrderId: input.replacementOrderId ?? null,
          },
        );
        if (!done) {
          const again = await repo.find(id);
          if (again?.status === "COMPLETED") return;
          if (again) throw versionConflict(again);
          throw notFound();
        }
        await repo.settlePoints(record.orderId, `Trả hàng ${record.code}`, now);
        await repo.audit({
          actorId: principal.user.id,
          targetId: id,
          branchId: record.branch.id,
          action: "SALES_RETURN_COMPLETED",
          reason: record.reason,
          details: {
            code: record.code,
            refundVnd: record.refundVnd,
            refundIds: current.refunds.map((refund) => refund.id),
            stockItems: items.map((item) => ({ ...item })),
            replacementOrderId: input.replacementOrderId ?? null,
          },
        });
      });
      return reload(unitOfWork, id);
    },
  };
}
