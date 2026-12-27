import { createReturnService } from "./return.service.js";
import type { CustomerReturnStockItems } from "../../inventory/index.js";
import type { AuthContext } from "../../../shared/application/auth-context.js";
import { forbidden, notFound } from "../../../shared/application/errors.js";
import { assertBranchPermission, type Permission, type Principal } from "../../auth-users/index.js";
import type { OrderRecord } from "../../order/index.js";
import type { SalesPolicyReader } from "../../auth-users/index.js";
import {
  assertCashTender,
  paError,
  paymentMethods,
  type PaymentMethod,
  type PaymentOutcome,
} from "../domain/payment.js";
import type {
  Payment,
  PaymentShift,
  PaymentTokens,
  PaymentUnitOfWork,
  PaymentWork,
  Refund,
} from "./ports/payment.repository.js";

export interface PaymentAccess {
  context?: AuthContext | undefined;
  orderToken?: string | undefined;
}
type Staff = Extract<Principal, { kind: "STAFF" }>;
export interface CreatePaymentInput {
  method: PaymentMethod;
  shiftId?: string | undefined;
}

export function createPaymentService(deps: {
  unitOfWork: PaymentUnitOfWork;
  identity: { me(context: AuthContext): Promise<Principal> };
  tokens: PaymentTokens;
  clock: () => Date;
  settings: { publicUrl: string; mockEnabled: boolean; ttlMinutes: number; confirmMinutes: number };
  salesPolicies?: SalesPolicyReader;
}) {
  const { unitOfWork, tokens, clock, settings } = deps;
  const refundView = ({ id, paymentId, amountVnd, reason, createdAt }: Refund) => ({
    id,
    paymentId,
    amountVnd,
    reason,
    createdAt,
    simulated: true as const,
  });
  const loadOrder = async (repos: PaymentWork, id: string) => {
    const order = await repos.orders.findOrder(id);
    if (!order) throw notFound();
    return order;
  };
  async function authorize(
    order: OrderRecord,
    access: PaymentAccess,
    permission: Permission = "payments.read",
  ) {
    if (access.context) {
      const principal = await deps.identity.me(access.context);
      // B01: an order-lookup session only reads orders; it never pays or reads payments here.
      if (principal.kind === "CUSTOMER_LOOKUP") throw forbidden();
      if (principal.kind === "CUSTOMER") {
        if (
          order.customerId !== principal.customer.id &&
          order.recipientPhone !== principal.customer.phone
        )
          throw notFound();
      } else {
        if (
          principal.user.role !== "ADMIN" &&
          !principal.user.assignments.some((a) => a.branchId === order.branchId)
        )
          throw notFound();
        assertBranchPermission(principal, permission, order.branchId);
      }
      return principal;
    }
    if (!access.orderToken || !tokens.valid("order", order.id, access.orderToken)) throw notFound();
    return null;
  }
  function assertStaff(
    principal: Principal | null,
    order: OrderRecord,
    permission: Permission,
  ): Staff {
    if (principal?.kind !== "STAFF") throw forbidden();
    assertBranchPermission(principal, permission, order.branchId);
    return principal;
  }
  /**
   * POS-TERM-02: a cashier works the shifts of their terminal, or of every terminal of a branch
   * they are assigned to without a terminal (one current terminal per branch, PR #19). The same
   * rule as the branch module's visibleTerminalIds.
   */
  function coversShift(staff: Staff, shift: PaymentShift) {
    return (
      staff.user.role !== "POS_STAFF" ||
      staff.user.assignments.some(
        (a) =>
          a.branchId === shift.branchId && (!a.terminalId || a.terminalId === shift.terminalId),
      )
    );
  }
  async function shiftFor(
    repos: PaymentWork,
    staff: Staff,
    order: OrderRecord,
    id: string | undefined,
  ): Promise<PaymentShift> {
    if (!id) throw paError("PA_SHIFT_REQUIRED", "Cần chọn ca đang mở.", 422);
    const shift = await repos.payments.findShift(id);
    if (!shift || shift.branchId !== order.branchId) throw notFound();
    if (!coversShift(staff, shift)) throw forbidden();
    if (shift.handoverPending) throw paError("PA_HANDOVER_PENDING", "Shift handover is pending.");
    if (!shift.currentTerminal)
      throw paError("PA_TERMINAL_ARCHIVED", "Choose the branch's current terminal.");
    if (shift.closedAt) throw paError("PA_SHIFT_CLOSED", "Ca thu tiền đã đóng.");
    return shift;
  }
  function view(payment: Payment, includeCheckout = true) {
    const {
      id,
      orderId,
      method,
      status,
      amountVnd,
      tenderedVnd,
      changeVnd,
      shiftId,
      expiresAt,
      failureReason,
      createdAt,
      completedAt,
      voidedAt,
    } = payment;
    const checkoutUrl =
      includeCheckout && settings.mockEnabled && !["CASH", "COD"].includes(method)
        ? `${settings.publicUrl}/payments/mock/${id}#${tokens.issue("payment", id)}`
        : null;
    return {
      id,
      orderId,
      method,
      status,
      amountVnd,
      tenderedVnd,
      changeVnd,
      shiftId,
      expiresAt,
      failureReason,
      createdAt,
      completedAt,
      voidedAt,
      simulated: true as const,
      checkoutUrl,
      qrContent: checkoutUrl,
    };
  }
  function assertPayable(order: OrderRecord) {
    if (
      ["CANCELLED", "COMPLETED"].includes(order.status) ||
      order.paymentStatus !== "UNPAID" ||
      order.totalVnd <= 0
    )
      throw paError("PA_ORDER_NOT_PAYABLE", "Đơn hàng không còn cần thanh toán.");
    if (order.paymentDueAt && order.paymentDueAt.getTime() <= clock().getTime())
      throw paError("PA_EXPIRED", "Đơn đã hết hạn thanh toán.");
  }
  async function settle(
    repos: PaymentWork,
    payment: Payment,
    outcome: PaymentOutcome,
    actor: Staff | null,
    reason: string,
    tenderedVnd?: number,
  ) {
    if (payment.status === outcome) return payment;
    if (payment.status !== "PENDING") throw paError("PA_FINALIZED", "Giao dịch đã kết thúc.");
    const now = clock();
    if (payment.expiresAt && payment.expiresAt.getTime() <= now.getTime()) {
      await repos.payments.finish(payment.id, "FAILED", now, "PAYMENT_EXPIRED");
      return {
        ...payment,
        status: "FAILED" as const,
        completedAt: now,
        failureReason: "PAYMENT_EXPIRED",
      };
    }
    const order = await loadOrder(repos, payment.orderId);
    assertPayable(order);
    let cash: ReturnType<typeof assertCashTender> | undefined;
    if (outcome === "SUCCEEDED") {
      if (payment.shiftId) {
        const shift = await repos.payments.findShift(payment.shiftId);
        if (!shift || shift.closedAt) throw paError("PA_SHIFT_CLOSED", "Ca thu tiền đã đóng.");
      }
      if (["CASH", "COD"].includes(payment.method))
        cash = assertCashTender(payment.amountVnd, tenderedVnd);
      const policy =
        order.channel === "ONLINE" && order.status === "AWAITING_PAYMENT"
          ? await deps.salesPolicies?.sales()
          : null;
      const autoAccept = policy?.onlineAcceptance === "auto";
      const nextStatus =
        order.status === "AWAITING_PAYMENT"
          ? order.channel === "ONLINE"
            ? autoAccept
              ? "CONFIRMED"
              : "PENDING_CONFIRMATION"
            : "CONFIRMED"
          : order.status;
      const changed = await repos.orders.transition(order.id, order.status, {
        status: nextStatus,
        paymentStatus: "PAID",
        paymentDueAt: null,
        ...(order.status === "AWAITING_PAYMENT" && order.channel === "ONLINE"
          ? {
              confirmDueAt: autoAccept
                ? null
                : new Date(
                    now.getTime() +
                      (policy?.confirmationTimeoutMinutes ?? settings.confirmMinutes) * 60_000,
                  ),
              ...(autoAccept ? { confirmedAt: now } : {}),
            }
          : {}),
        ...(order.status === "AWAITING_PAYMENT" && order.channel !== "ONLINE"
          ? { confirmedAt: now }
          : {}),
      });
      if (!changed) throw paError("PA_STATE_CHANGED", "Đơn hàng đã thay đổi.");
      await repos.orders.addEvent(order.id, {
        fromStatus: order.status,
        toStatus: nextStatus,
        actorType: actor ? "STAFF" : "SYSTEM",
        actorId: actor?.user.id ?? null,
        reason: "PAYMENT_SUCCEEDED",
        note: reason,
        at: now,
      });
    }
    await repos.payments.finish(
      payment.id,
      outcome,
      now,
      outcome === "SUCCEEDED" ? null : reason || outcome,
      cash,
    );
    if (actor)
      await repos.orders.audit({
        actorId: actor.user.id,
        targetId: payment.id,
        action: "PAYMENT_CONFIRMED",
        reason,
        details: { orderId: order.id, outcome, amountVnd: payment.amountVnd, simulated: true },
      });
    const result = await repos.payments.find(payment.id);
    if (!result) throw notFound();
    return result;
  }

  async function refundInWork(
    repos: PaymentWork,
    access: PaymentAccess,
    id: string,
    key: string,
    input: { amountVnd: number; reason: string; shiftId?: string | undefined },
    customerReturn?: { id: string; items: CustomerReturnStockItems },
  ) {
    const payment = await repos.payments.find(id);
    if (!payment) throw notFound();
    const order = await loadOrder(repos, payment.orderId);
    const staff = assertStaff(
      await authorize(order, access, "payments.refund"),
      order,
      "payments.refund",
    );
    const previous = await repos.payments.refundByKey(key);
    if (previous) {
      if (
        previous.paymentId !== id ||
        previous.amountVnd !== input.amountVnd ||
        previous.reason !== input.reason ||
        previous.approvedById !== staff.user.id ||
        previous.shiftId !== (input.shiftId ?? null) ||
        (previous.returnReferenceId ?? null) !== (customerReturn?.id ?? null)
      )
        throw paError("PA_IDEMPOTENCY_CONFLICT", "Mã hoàn tiền đã dùng với nội dung khác.");
      if (customerReturn) {
        await repos.postReturnStock({
          returnId: customerReturn.id,
          items: customerReturn.items,
          branchId: order.branchId,
          orderId: order.id,
          actorId: staff.user.id,
          reason: input.reason,
          now: clock(),
        });
      }
      return { refund: refundView(previous), created: false };
    }
    if (payment.status !== "SUCCEEDED")
      throw paError("PA_REFUND_NOT_ALLOWED", "Chỉ hoàn giao dịch đã thu thành công.");
    const refunded = (await repos.payments.refunds(id)).reduce(
      (sum, row) => sum + row.amountVnd,
      0,
    );
    if (input.amountVnd > payment.amountVnd - refunded)
      throw paError("PA_REFUND_EXCEEDS_PAYMENT", "Tiền hoàn vượt số tiền còn lại.", 422);
    if (order.status === "COMPLETED" && !customerReturn) {
      const reserved = (await repos.returns.active(order.id))
        .filter((doc) => doc.status === "APPROVED")
        .reduce((sum, doc) => sum + doc.returnValueVnd, 0);
      if (reserved) {
        let available = 0;
        for (const collected of order.payments.filter((row) => row.status === "SUCCEEDED")) {
          available +=
            collected.amountVnd -
            (await repos.payments.refunds(collected.id)).reduce(
              (sum, row) => sum + row.amountVnd,
              0,
            );
        }
        if (input.amountVnd > available - reserved)
          throw paError("PA_RETURN_RESERVED", "An approved return reserves this amount.");
      }
    }
    const cancelActive = !["COMPLETED", "CANCELLED"].includes(order.status);
    if (customerReturn && order.status !== "COMPLETED")
      throw paError(
        "PA_RETURN_REQUIRES_COMPLETED_ORDER",
        "Customer returns require a completed order.",
      );
    if (cancelActive && input.amountVnd !== payment.amountVnd - refunded)
      throw paError("PA_REFUND_NOT_ALLOWED", "Đơn chưa kết thúc phải hoàn toàn bộ và hủy đơn.");
    const cash = ["CASH", "COD"].includes(payment.method);
    if (cash || input.shiftId) await shiftFor(repos, staff, order, input.shiftId);
    const now = clock();
    const refund = await repos.payments.createRefund({
      paymentId: id,
      returnReferenceId: customerReturn?.id ?? null,
      amountVnd: input.amountVnd,
      reason: input.reason,
      shiftId: input.shiftId ?? null,
      approvedById: staff.user.id,
      idempotencyKey: key,
      createdAt: now,
    });
    if (customerReturn) {
      await repos.postReturnStock({
        returnId: customerReturn.id,
        items: customerReturn.items,
        branchId: order.branchId,
        orderId: order.id,
        actorId: staff.user.id,
        reason: input.reason,
        now,
      });
    }
    let totalRefunded = 0;
    for (const row of (await repos.payments.list(order.id)).filter((p) => p.status === "SUCCEEDED"))
      totalRefunded += (await repos.payments.refunds(row.id)).reduce(
        (sum, item) => sum + item.amountVnd,
        0,
      );
    const full = totalRefunded >= order.totalVnd;
    if (
      !(await repos.orders.transition(order.id, order.status, {
        status: cancelActive ? "CANCELLED" : order.status,
        paymentStatus: full ? "REFUNDED" : "PARTIALLY_REFUNDED",
        ...(cancelActive
          ? { cancelReason: "STORE_CANCELLED", cancelNote: input.reason, cancelledAt: now }
          : {}),
      }))
    )
      throw paError("PA_STATE_CHANGED", "Đơn hàng đã thay đổi.");
    if (cancelActive) {
      await repos.orders.addEvent(order.id, {
        fromStatus: order.status,
        toStatus: "CANCELLED",
        actorType: "STAFF",
        actorId: staff.user.id,
        reason: "PAYMENT_REFUNDED",
        note: input.reason,
        at: now,
      });
      await repos.orders.releaseForOrder(order.id, now);
      await repos.orders.closePendingCancelRequests(order.id, input.reason, now);
      await repos.orders.cancelPendingPayments(order.id, now);
    }
    if (full) await repos.orders.revokeEarnedPoints(order.id, now);
    await repos.orders.audit({
      actorId: staff.user.id,
      targetId: refund.id,
      action: "PAYMENT_REFUNDED",
      reason: input.reason,
      details: {
        orderId: order.id,
        paymentId: id,
        amountVnd: input.amountVnd,
        simulated: true,
        ...(customerReturn ? { returnReferenceId: customerReturn.id } : {}),
      },
    });
    return { refund: refundView(refund), created: true };
  }

  function refund(
    access: PaymentAccess,
    id: string,
    key: string,
    input: { amountVnd: number; reason: string; shiftId?: string | undefined },
    customerReturn?: { id: string; items: CustomerReturnStockItems },
  ) {
    return unitOfWork.run((repos) => refundInWork(repos, access, id, key, input, customerReturn));
  }

  return {
    ...createReturnService(deps, refundInWork, shiftFor),
    async create(access: PaymentAccess, orderId: string, key: string, input: CreatePaymentInput) {
      return unitOfWork.run(async (repos) => {
        const order = await loadOrder(repos, orderId);
        const principal = await authorize(order, access, "payments.collect");
        const fingerprint = JSON.stringify({
          orderId,
          method: input.method,
          shiftId: input.shiftId ?? null,
          actor:
            principal?.kind === "STAFF"
              ? principal.user.id
              : principal?.kind === "CUSTOMER"
                ? principal.customer.id
                : "guest",
        });
        const previous = await repos.payments.byKey(key);
        if (previous) {
          if (previous.requestHash !== fingerprint)
            throw paError("PA_IDEMPOTENCY_CONFLICT", "Mã yêu cầu đã được dùng với nội dung khác.");
          return { payment: view(previous), created: false };
        }
        assertPayable(order);
        if (
          input.method !== order.paymentMethod &&
          !(order.paymentMethod === "COD" && input.method === "CASH")
        )
          throw paError("PA_METHOD_MISMATCH", "Phương thức không khớp với đơn hàng.", 422);
        const manual = ["CASH", "COD"].includes(input.method);
        const staff = principal?.kind === "STAFF" ? principal : null;
        if (manual && !staff) throw forbidden();
        if (!manual && !settings.mockEnabled)
          throw paError("PA_MOCK_DISABLED", "Thanh toán giả lập đang tắt.");
        if (!staff && input.shiftId) throw forbidden();
        const shift = staff
          ? await shiftFor(repos, staff, order, input.shiftId ?? order.shiftId ?? undefined)
          : null;
        const now = clock();
        for (const pending of (await repos.payments.list(order.id)).filter(
          (p) => p.status === "PENDING",
        )) {
          if (pending.expiresAt && pending.expiresAt.getTime() <= now.getTime())
            await repos.payments.finish(pending.id, "FAILED", now, "PAYMENT_EXPIRED");
          else
            throw paError(
              "PA_PENDING_EXISTS",
              "Đơn hàng đã có giao dịch đang chờ. Dùng lại hoặc hủy giao dịch đó.",
            );
        }
        const payment = await repos.payments.create({
          orderId,
          method: input.method,
          status: "PENDING",
          amountVnd: order.totalVnd,
          tenderedVnd: null,
          changeVnd: null,
          shiftId: shift?.id ?? null,
          createdById: staff?.user.id ?? null,
          idempotencyKey: key,
          requestHash: fingerprint,
          createdAt: now,
          expiresAt: new Date(
            Math.min(
              now.getTime() + settings.ttlMinutes * 60_000,
              order.paymentDueAt?.getTime() ?? Infinity,
            ),
          ),
        });
        return { payment: view(payment), created: true };
      });
    },
    async list(access: PaymentAccess, orderId: string) {
      return unitOfWork.run(async (repos) => {
        await authorize(await loadOrder(repos, orderId), access);
        const rows = await repos.payments.list(orderId);
        return Promise.all(
          rows.map(async (row) => ({
            ...view(row),
            refunds: (await repos.payments.refunds(row.id)).map(refundView),
          })),
        );
      });
    },
    async get(access: PaymentAccess, id: string) {
      return unitOfWork.run(async (repos) => {
        const payment = await repos.payments.find(id);
        if (!payment) throw notFound();
        await authorize(await loadOrder(repos, payment.orderId), access);
        if (
          payment.status === "PENDING" &&
          payment.expiresAt &&
          payment.expiresAt.getTime() <= clock().getTime()
        ) {
          await repos.payments.finish(id, "FAILED", clock(), "PAYMENT_EXPIRED");
          payment.status = "FAILED";
          payment.failureReason = "PAYMENT_EXPIRED";
          payment.completedAt = clock();
        }
        return { ...view(payment), refunds: (await repos.payments.refunds(id)).map(refundView) };
      });
    },
    async confirm(
      access: PaymentAccess,
      id: string,
      input: { outcome: PaymentOutcome; tenderedVnd?: number | undefined; note: string },
      verify = false,
    ) {
      return unitOfWork.run(async (repos) => {
        const payment = await repos.payments.find(id);
        if (!payment) throw notFound();
        const order = await loadOrder(repos, payment.orderId);
        const permission = verify ? "payments.verify" : "payments.collect";
        const staff = assertStaff(await authorize(order, access, permission), order, permission);
        if (payment.status === input.outcome) return view(payment);
        if (payment.shiftId) await shiftFor(repos, staff, order, payment.shiftId);
        return view(
          await settle(repos, payment, input.outcome, staff, input.note, input.tenderedVnd),
        );
      });
    },
    async cancel(access: PaymentAccess, id: string) {
      return unitOfWork.run(async (repos) => {
        const payment = await repos.payments.find(id);
        if (!payment) throw notFound();
        const principal = await authorize(await loadOrder(repos, payment.orderId), access);
        return view(
          await settle(
            repos,
            payment,
            "CANCELLED",
            principal?.kind === "STAFF" ? principal : null,
            "USER_CANCELLED",
          ),
        );
      });
    },
    async mock(id: string, token: string, outcome?: PaymentOutcome) {
      if (!settings.mockEnabled) throw notFound();
      if (!tokens.valid("payment", id, token)) throw notFound();
      return unitOfWork.run(async (repos) => {
        const payment = await repos.payments.find(id);
        if (!payment || ["CASH", "COD"].includes(payment.method)) throw notFound();
        const order = await loadOrder(repos, payment.orderId);
        const expired =
          payment.status === "PENDING" &&
          payment.expiresAt &&
          payment.expiresAt.getTime() <= clock().getTime();
        const result =
          outcome || expired
            ? await settle(repos, payment, outcome ?? "FAILED", null, "MOCK_CHECKOUT")
            : payment;
        return { ...view(result, false), orderCode: order.code };
      });
    },
    refund,
    settleCustomerReturn(
      access: PaymentAccess,
      paymentId: string,
      input: {
        returnId: string;
        amountVnd: number;
        reason: string;
        shiftId?: string;
        items: CustomerReturnStockItems;
      },
    ) {
      if (!Number.isSafeInteger(input.amountVnd) || input.amountVnd <= 0)
        throw paError(
          "PA_INVALID_REFUND_AMOUNT",
          "The refund must be a positive integer amount.",
          422,
        );
      return refund(access, paymentId, `customer-return:${input.returnId}:${paymentId}`, input, {
        id: input.returnId,
        items: input.items,
      });
    },
    async recordCustomerReturnStock(
      access: PaymentAccess,
      orderId: string,
      input: { returnId: string; reason: string; items: CustomerReturnStockItems },
    ) {
      return unitOfWork.run(async (repos) => {
        const order = await loadOrder(repos, orderId);
        const staff = assertStaff(
          await authorize(order, access, "payments.refund"),
          order,
          "payments.refund",
        );
        if (order.status !== "COMPLETED")
          throw paError(
            "PA_RETURN_REQUIRES_COMPLETED_ORDER",
            "Customer returns require a completed order.",
          );
        await repos.postReturnStock({
          ...input,
          actorId: staff.user.id,
          branchId: order.branchId,
          orderId,
          now: clock(),
        });
      });
    },
    async reconciliation(context: AuthContext, id: string) {
      return unitOfWork.run(async (repos) => {
        const shift = await repos.payments.findShift(id);
        if (!shift) throw notFound();
        const principal = await deps.identity.me(context);
        assertBranchPermission(principal, "payments.read", shift.branchId);
        if (principal.kind !== "STAFF" || !coversShift(principal, shift)) throw forbidden();
        const payments = await repos.payments.shiftPayments(id);
        const refunds = await repos.payments.shiftRefunds(id);
        const methods = paymentMethods.map((method) => {
          const rows = payments.filter((p) => p.method === method);
          const succeededVnd = rows
            .filter((p) => p.status === "SUCCEEDED")
            .reduce((sum, p) => sum + p.amountVnd, 0);
          const refundedVnd = refunds
            .filter((r) => r.method === method)
            .reduce((sum, r) => sum + r.amountVnd, 0);
          return {
            method,
            succeededVnd,
            refundedVnd,
            netVnd: succeededVnd - refundedVnd,
            voidedVnd: rows
              .filter((p) => p.status === "VOIDED")
              .reduce((sum, p) => sum + p.amountVnd, 0),
            pendingCount: rows.filter((p) => p.status === "PENDING").length,
          };
        });
        const expectedCashVnd =
          shift.openingCashVnd +
          methods
            .filter((m) => ["CASH", "COD"].includes(m.method))
            .reduce((sum, m) => sum + m.netVnd, 0);
        return {
          shiftId: id,
          openingCashVnd: shift.openingCashVnd,
          closingCashVnd: shift.closingCashVnd,
          expectedCashVnd,
          differenceVnd:
            shift.closingCashVnd === null ? null : shift.closingCashVnd - expectedCashVnd,
          methods,
        };
      });
    },
  };
}
export type PaymentService = ReturnType<typeof createPaymentService>;
