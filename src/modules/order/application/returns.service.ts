/**
 * RET-01..06: line returns and exchanges of completed orders. The BE orchestrates the refund on
 * completion through the PA refund flow (idempotent keys per return and payment), returns points
 * and posts stock per line disposition; the FE never refunds a return itself.
 */
import { randomUUID } from "node:crypto";
import { notFound } from "../../../shared/application/errors.js";
import type { AuthContext } from "../../../shared/application/auth-context.js";
import { assertBranchPermission } from "../../auth-users/index.js";
import { orError } from "../domain/order.js";
import {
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
  ReturnOrder,
  ReturnRecord,
  ReturnRepository,
  ReturnStockItem,
  ReturnUnitOfWork,
} from "./ports/return.repository.js";

type RefundResult = Promise<{ refund: { id: string }; created: boolean }>;
/** The PA operations a return completion uses (implemented by the payment service). */
export interface ReturnRefundPort {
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
  refund(
    access: { context: AuthContext },
    paymentId: string,
    key: string,
    input: { amountVnd: number; reason: string; shiftId?: string | undefined },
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
/** RESTOCK quantities of several lines on the same lot are posted as one stock line. */
function mergeStock(items: readonly ReturnStockItem[]): ReturnStockItem[] {
  const byLot = new Map<string, number>();
  for (const item of items)
    byLot.set(item.lotId, (byLot.get(item.lotId) ?? 0) + Math.round(Number(item.quantity) * MILLI));
  return [...byLot.entries()].map(([lotId, milli]) => ({
    lotId,
    quantity: String(milli / MILLI),
  }));
}

export function returnView(record: ReturnRecord) {
  return {
    id: record.id,
    code: record.code,
    order: { id: record.orderId, code: record.orderCode },
    branch: record.branch,
    status: record.status,
    mode: record.mode,
    reason: record.reason,
    refundVnd: record.refundVnd,
    lines: record.lines,
    replacementLines: record.replacementLines,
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

  async function loadScoped(repo: ReturnRepository, principal: StaffPrincipal, id: string) {
    const record = await repo.find(id);
    if (!record) throw notFound();
    assertOrderInScope(principal, record.branch.id);
    return record;
  }

  async function lockedOrder(repo: ReturnRepository, principal: StaffPrincipal, orderId: string) {
    const order = await repo.lockOrder(orderId);
    if (!order) throw notFound();
    assertOrderInScope(principal, order.branchId);
    return order;
  }

  /** Quantities and amount still allowed for these lines, other returns excluded. */
  async function priceLines(
    repo: ReturnRepository,
    order: ReturnOrder,
    lines: readonly { orderItemId: string; quantity: number }[],
    excludeReturnId?: string,
  ) {
    const taken = await repo.takenQuantities(order.id, excludeReturnId);
    const items = new Map(order.items.map((item) => [item.id, item]));
    return lines.map((line, index) => {
      const item = items.get(line.orderItemId);
      if (!item)
        throw orError(422, "OR_RETURN_LINE_INVALID", "Dòng trả không thuộc đơn hàng.", { index });
      const use = taken.get(item.id) ?? { returned: 0, held: 0 };
      const used = use.returned + use.held;
      if (line.quantity > item.quantity - used)
        throw orError(422, "OR_RETURN_QUANTITY_EXCEEDED", "Số lượng trả vượt số còn được trả.", {
          index,
          remainingQuantity: Math.max(0, item.quantity - used),
        });
      return lineReturnAmount(
        item.lineTotalVnd - item.discountVnd,
        item.quantity,
        used,
        line.quantity,
      );
    });
  }

  return {
    // --- RET-01 -------------------------------------------------------------
    async returnableItems(context: AuthContext, orderId: string) {
      const principal = await requireStaff(deps, context, "orders.read");
      return required().unitOfWork.run(async (repo) => {
        const order = await lockedOrder(repo, principal, orderId);
        const items = returnableItems(order.items, await repo.takenQuantities(order.id));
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
          refundableVnd: order.payments.reduce((sum, p) => sum + p.refundableVnd, 0),
          items,
        };
      });
    },

    // --- RET-02 -------------------------------------------------------------
    async createReturn(context: AuthContext, input: CreateReturnInput) {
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
      const id = await unitOfWork.run(async (repo) => {
        const order = await lockedOrder(repo, principal, input.orderId);
        assertBranchPermission(principal, "returns.create", order.branchId);
        assertReturnableOrder(order);
        const amounts = await priceLines(repo, order, input.lines);
        const refundVnd = amounts.reduce((sum, value) => sum + value, 0);
        allocateRefund(refundVnd, order.payments);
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
          replacementLines: input.replacementLines ?? [],
          replacementTotalVnd,
          requestedById: principal.user.id,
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
      return returnView((await unitOfWork.run((repo) => repo.find(id))) as ReturnRecord);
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
        assertReturnStatus(record.status, ["PENDING"]);
        if (record.lockVersion !== input.lockVersion) throw versionConflict(record);
        if (input.decision === "APPROVE") {
          // Quantities and money are checked again: other returns or refunds may have moved.
          const order = await lockedOrder(repo, principal, record.orderId);
          assertReturnableOrder(order);
          await priceLines(repo, order, record.lines, record.id);
          allocateRefund(record.refundVnd, order.payments);
        }
        const now = clock();
        const approved = input.decision === "APPROVE";
        if (
          !(await repo.update(
            id,
            { lockVersion: input.lockVersion, status: "PENDING" },
            {
              status: approved ? "APPROVED" : "REJECTED",
              decidedById: principal.user.id,
              decidedAt: now,
              decisionNote: input.note ?? null,
            },
          ))
        )
          throw versionConflict(record);
        await repo.audit({
          actorId: principal.user.id,
          targetId: id,
          branchId: record.branch.id,
          action: approved ? "SALES_RETURN_APPROVED" : "SALES_RETURN_REJECTED",
          reason: input.note ?? record.reason,
          details: { code: record.code, refundVnd: record.refundVnd },
        });
      });
      return returnView((await unitOfWork.run((repo) => repo.find(id))) as ReturnRecord);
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
      const plan = await unitOfWork.run(async (repo) => {
        const record = await loadScoped(repo, principal, id);
        assertBranchPermission(principal, "payments.refund", record.branch.id);
        // A retry after a lost response reads the finished return; nothing runs twice.
        if (record.status === "COMPLETED") return { record, parts: null, items: [] };
        assertReturnStatus(record.status, ["APPROVED"]);
        if (record.lockVersion !== input.lockVersion) throw versionConflict(record);
        const order = await lockedOrder(repo, principal, record.orderId);
        if (input.replacementOrderId) {
          const replacement = await repo.replacementOrder(input.replacementOrderId, record.id);
          if (
            record.mode !== "EXCHANGE" ||
            !replacement ||
            replacement.id === record.orderId ||
            replacement.branchId !== record.branch.id ||
            replacement.status === "CANCELLED" ||
            replacement.linked
          )
            throw orError(
              422,
              "OR_RETURN_REPLACEMENT_INVALID",
              "Đơn thay thế phải là đơn khác cùng chi nhánh, chưa hủy và chưa gắn phiếu trả khác.",
            );
        }
        const parts = record.refundVnd > 0 ? allocateRefund(record.refundVnd, order.payments) : [];
        const items = mergeStock(
          record.lines.flatMap((line) => (line.disposition === "RESTOCK" ? line.stockItems : [])),
        );
        return { record, parts, items };
      });
      if (!plan.parts) return returnView(plan.record);

      const { record, parts, items } = plan;
      const access = { context };
      const reason = `Trả hàng ${record.code}: ${record.reason}`.slice(0, 300);
      const shift = input.shiftId ? { shiftId: input.shiftId } : {};
      const refundIds: string[] = [];
      for (const [index, part] of parts.entries()) {
        // The first refund carries the stock posting; the keys make every retry a replay.
        const result =
          index === 0 && items.length
            ? await refunds.settleCustomerReturn(access, part.paymentId, {
                returnId: record.id,
                amountVnd: part.amountVnd,
                reason,
                ...shift,
                items,
              })
            : await refunds.refund(
                access,
                part.paymentId,
                `sales-return:${record.id}:${part.paymentId}`,
                {
                  amountVnd: part.amountVnd,
                  reason,
                  ...shift,
                },
              );
        refundIds.push(result.refund.id);
      }
      if (!parts.length && items.length)
        await refunds.recordCustomerReturnStock(access, record.orderId, {
          returnId: record.id,
          reason,
          items,
        });

      await unitOfWork.run(async (repo) => {
        const now = clock();
        const done = await repo.update(
          id,
          { lockVersion: input.lockVersion, status: "APPROVED" },
          {
            status: "COMPLETED",
            completedById: principal.user.id,
            completedAt: now,
            refundIds,
            replacementOrderId: input.replacementOrderId ?? null,
          },
        );
        if (!done) {
          const current = await repo.find(id);
          if (current?.status === "COMPLETED") return;
          if (current) throw versionConflict(current);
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
            refundIds,
            stockItems: items.map((item) => ({ ...item })),
            replacementOrderId: input.replacementOrderId ?? null,
          },
        });
      });
      return returnView((await unitOfWork.run((repo) => repo.find(id))) as ReturnRecord);
    },
  };
}
