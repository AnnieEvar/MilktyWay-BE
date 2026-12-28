/** Order use cases (doc/modules/order/03-api-contract.md). */
import { AppError, forbidden, notFound } from "../../../shared/application/errors.js";
import type { AuthContext } from "../../../shared/application/auth-context.js";
import { assertBranchPermission, hasPermission, type Permission } from "../../auth-users/index.js";
import { businessDate, isUuid, orderCode, requestHash } from "../domain/identity.js";
import {
  assertCancelRequestApprovable,
  assertCustomerCanRequestCancel,
  assertExpectedStatus,
  assertStaffCanCancel,
  invalidTransition,
  type CancellingRole,
  kitchenStatuses,
  progressTarget,
  statusChanged,
  statusesForTab,
  statusesForViews,
  type CustomerTab,
  type DeliveryView,
  type PreparationView,
  type ProgressAction,
} from "../domain/lifecycle.js";
import {
  orError,
  type CancelReason,
  type CancelRequestStatus,
  type OrderActorType,
  type StaffCancelReason,
  type OrderPaymentStatus,
  type OrderStatus,
  type PaymentMethod,
  type SalesChannel,
} from "../domain/order.js";
import {
  DEFAULT_SPEND_PER_POINT_VND,
  MANUAL_DISCOUNT_MAX_PERCENT,
  pointsEarned,
} from "../domain/totals.js";
import { loyaltyExpiresAt } from "../../auth-users/index.js";
import {
  assertOrderInScope,
  requireCustomer,
  requireStaff,
  scopeBranchIds,
  singleBranchId,
  type OrderDeps,
  type StaffPrincipal,
} from "./order.deps.js";
import { redemptionDrafts } from "../../promotion/application/promotion-pricing.js";
import { kitchenGuides, orderRequirements } from "./kitchen-guide.js";
import { createInvoiceService } from "./invoice.service.js";
import { createComplaintService } from "./complaint.service.js";
import { createDraftService, effectiveStatus } from "./draft.service.js";
import { createReturnService } from "./returns.service.js";
import {
  assertOrderable,
  memberOf,
  priceOrder,
  quoteView,
  type OrderLineInput,
  type PricedOrder,
} from "./order-pricing.js";
import type {
  BranchRef,
  CancelRequestRef,
  NewOrderItem,
  OrderListCriteria,
  OrderRecord,
  OrderRepository,
  TransitionPatch,
} from "./ports/order.repository.js";
import {
  customerOrderView,
  customerSummaryView,
  kitchenView,
  staffOrderView,
  staffSummaryView,
} from "./views.js";

const branchNotFound = () =>
  new AppError(
    404,
    "CA_BRANCH_NOT_FOUND",
    "Chi nhánh không tồn tại hoặc đang tạm ngừng hoạt động.",
  );

export interface QuoteInput {
  branchId: string;
  channel: SalesChannel;
  lines: OrderLineInput[];
  customerPhone?: string | undefined;
  promotionCodes?: string[] | undefined;
  /** M01: preview a manual discount (staff with orders.manualDiscount, counter channels). */
  manualDiscount?: ManualDiscountInput | undefined;
}
export interface ManualDiscountInput {
  percent: number;
  reason: string;
}
export interface PosOrderInput {
  /** M01: the held cart this sale comes from (POS-05). */
  draft?: { id: string; lockVersion: number } | undefined;
  terminalId: string;
  channel: "COUNTER" | "TAKEAWAY";
  lines: OrderLineInput[];
  customerPhone?: string | undefined;
  customerName: string;
  note: string;
  payment: {
    method: "CASH" | "CARD" | "BANK_TRANSFER";
    tenderedVnd?: number | undefined;
    defer?: boolean | undefined;
  };
  expectedTotalVnd: number;
  promotionCodes?: string[] | undefined;
  /** POS-TERM-04: the shift the cashier confirmed; a different current shift is refused. */
  expectedShiftId?: string | undefined;
  /** M01: cashier ≤ 10%, manager ≤ 100% of the amount after member and promotion discounts. */
  manualDiscount?: ManualDiscountInput | undefined;
}

/** M01: 403 without orders.manualDiscount, 422 OR_MANUAL_DISCOUNT_LIMIT above the role's cap. */
function assertManualDiscount(principal: StaffPrincipal, percent: number) {
  if (!hasPermission(principal, "orders.manualDiscount")) throw forbidden();
  const maxPercent = MANUAL_DISCOUNT_MAX_PERCENT[principal.user.role] ?? 0;
  if (percent > maxPercent)
    throw orError(
      422,
      "OR_MANUAL_DISCOUNT_LIMIT",
      `Bạn chỉ được giảm thủ công tối đa ${maxPercent}%.`,
      { maxPercent },
    );
}
export interface OnlineOrderInput {
  branchId: string;
  lines: OrderLineInput[];
  recipient: { name: string; phone: string; address: string };
  note: string;
  paymentMethod: "COD" | "MOMO" | "BANK_TRANSFER";
  expectedTotalVnd: number;
  promotionCodes?: string[] | undefined;
}
export interface OrderListQuery {
  branchId?: string | undefined;
  status?: OrderStatus[] | undefined;
  channel?: SalesChannel | undefined;
  preparation?: PreparationView | undefined;
  delivery?: DeliveryView | undefined;
  shiftId?: string | undefined;
  paymentStatus?: OrderPaymentStatus | undefined;
  from?: string | undefined;
  to?: string | undefined;
  q?: string | undefined;
  sort: "-createdAt" | "createdAt" | "-totalVnd";
  page: number;
  pageSize: number;
}

/** S2 query → repository criteria (also used by the report CSV export). */
export function orderListCriteria(
  query: Omit<OrderListQuery, "sort" | "page" | "pageSize">,
  branchIds: string[] | null,
): OrderListCriteria {
  return {
    branchIds,
    statuses: query.status,
    channel: query.channel,
    views:
      query.preparation || query.delivery
        ? statusesForViews(query.preparation, query.delivery)
        : undefined,
    shiftId: query.shiftId,
    paymentStatus: query.paymentStatus,
    from: query.from,
    to: query.to,
    q: query.q,
  };
}

/** Snapshot of each priced line into order items (D-O6) with its share of the discount (BR-07). */
function itemsOf(quote: PricedOrder, lines: readonly OrderLineInput[]): NewOrderItem[] {
  return quote.priced.lines.map((line, index) => {
    const snapshot = line.snapshot;
    if (!snapshot || line.lineTotalVnd === null) throw new Error("Unpriced order line.");
    return {
      lineNo: index + 1,
      variantId: snapshot.variantId,
      productId: snapshot.productId,
      productCode: snapshot.productCode,
      productName: snapshot.productName,
      productType: snapshot.productType,
      sku: snapshot.sku,
      sizeCode: snapshot.sizeCode,
      quantity: line.quantity,
      basePriceVnd: snapshot.basePriceVnd,
      unitPriceVnd: snapshot.unitPriceVnd,
      lineTotalVnd: line.lineTotalVnd,
      discountVnd: quote.totals.lineDiscountsVnd[index] ?? 0,
      note: lines[index]?.note ?? "",
      comboItems: snapshot.comboItems,
      options: snapshot.options.map((option, position) => ({
        optionValueId: option.optionValueId,
        optionGroupCode: option.optionGroupCode,
        code: option.code,
        name: option.name,
        quantity: option.quantity,
        unitPriceVnd: option.unitPriceVnd,
        isDefaultApplied: option.isDefaultApplied,
        sortOrder: position + 1,
      })),
    };
  });
}

/** BR-P14: codes are part of the request hash, sorted; none hashes like before PM. */
const hashed = <T extends { promotionCodes?: string[] | undefined }>(input: T) => ({
  ...input,
  promotionCodes: input.promotionCodes?.length ? [...input.promotionCodes].sort() : undefined,
});

/** M04 (doc/modules/order/09-pos-drafts.md §5): revenue of the COMPLETED orders of a filter. */
export function listSummary(
  totals: Awaited<ReturnType<OrderRepository["orderListTotals"]>>,
  cogsPercent: number,
) {
  const netSalesVnd = totals.grossVnd - totals.discountVnd - totals.refundedVnd;
  const estimated = Math.round(((totals.grossVnd - totals.costedGrossVnd) * cogsPercent) / 100);
  const cogsVnd = totals.actualCogsVnd + estimated;
  return {
    basis: "COMPLETED" as const,
    completedOrderCount: totals.completedCount,
    grossSalesVnd: totals.grossVnd,
    discountVnd: totals.discountVnd,
    refundedVnd: totals.refundedVnd,
    netSalesVnd,
    cogsVnd,
    actualCogsVnd: totals.actualCogsVnd,
    cogsPercent,
    grossProfitVnd: netSalesVnd - cogsVnd,
  };
}

const isConflict = (error: unknown) => error instanceof AppError && error.code === "OR_CONFLICT";

export function createOrderService(deps: OrderDeps) {
  const { repository, unitOfWork, clock, settings } = deps;

  /** M01 (09 §4): only the staff member holding the claim, or the holder of a free cart. */
  async function convertDraft(
    repo: OrderRepository,
    principal: StaffPrincipal,
    ref: { id: string; lockVersion: number },
    branchId: string,
    orderId: string,
    now: Date,
  ) {
    const draft = await repo.findDraft(ref.id);
    if (!draft || draft.branch.id !== branchId) throw notFound();
    const status = effectiveStatus(draft, now);
    const owner = status === "CLAIMED" ? draft.claimedBy?.id : draft.heldBy.id;
    if (status === "CONVERTED" || status === "DISCARDED")
      throw orError(409, "OR_DRAFT_CLOSED", "Đơn giữ đã được chốt hoặc đã hủy.");
    if (owner !== principal.user.id)
      throw orError(409, "OR_DRAFT_CLAIMED", "Đơn giữ đang được quầy khác xử lý.");
    if (
      draft.lockVersion !== ref.lockVersion ||
      !(await repo.updateDraft(draft.id, draft.lockVersion, {
        status: "CONVERTED",
        claim: null,
        convertedOrderId: orderId,
        convertedAt: now,
      }))
    )
      throw orError(409, "OR_VERSION_CONFLICT", "Đơn giữ vừa được cập nhật. Vui lòng tải lại.", {
        current: draft.lockVersion,
      });
  }

  async function load(repo: OrderRepository, orderId: string): Promise<OrderRecord> {
    const order = await repo.findOrder(orderId);
    if (!order) throw notFound();
    return order;
  }

  async function activeBranch(repo: OrderRepository, branchId: string): Promise<BranchRef> {
    const branch = await repo.findBranch(branchId);
    if (!branch?.isActive) throw branchNotFound();
    return branch;
  }

  /**
   * D-O13: a key already used returns its order when the request is the same (and from the same
   * caller, which is part of the hash), and conflicts otherwise. Two concurrent first requests
   * race on the unique key: the loser re-reads it.
   */
  async function idempotent(
    key: string,
    hash: string,
    create: () => Promise<string>,
  ): Promise<{ orderId: string; created: boolean }> {
    const replay = (existing: { id: string; requestHash: string }) => {
      if (existing.requestHash !== hash)
        throw orError(409, "OR_IDEMPOTENCY_CONFLICT", "Mã yêu cầu đã được dùng cho một đơn khác.");
      return { orderId: existing.id, created: false };
    };
    const existing = await repository.findIdempotency(key);
    if (existing) return replay(existing);
    try {
      return { orderId: await create(), created: true };
    } catch (error) {
      if (isConflict(error)) {
        const again = await repository.findIdempotency(key);
        if (again) return replay(again);
      }
      throw error;
    }
  }

  async function nextCode(repo: OrderRepository, branch: BranchRef, now: Date) {
    const date = businessDate(now);
    const sequence = await repo.nextSequence(branch.id, date);
    return {
      businessDate: date,
      code: orderCode(branch.code, date, sequence),
      queueNumber: sequence,
    };
  }

  /** Conditional status change plus its history event (BR-17, BR-18). */
  async function move(
    repo: OrderRepository,
    order: OrderRecord,
    patch: TransitionPatch,
    event: {
      actorType: OrderActorType;
      actorId: string | null;
      reason: string | null;
      note?: string;
    },
    at: Date,
  ) {
    if (!(await repo.transition(order.id, order.status, patch))) throw statusChanged(order.status);
    await repo.addEvent(order.id, {
      fromStatus: order.status,
      toStatus: patch.status,
      actorType: event.actorType,
      actorId: event.actorId,
      reason: event.reason,
      note: event.note ?? "",
      at,
    });
  }

  /** Loads an order the staff member may act on with `permission` (404 outside their branches). */
  async function staffAction<T>(
    context: AuthContext,
    orderId: string,
    permission: Permission,
    work: (
      repo: OrderRepository,
      order: OrderRecord,
      principal: StaffPrincipal,
      now: Date,
    ) => Promise<T>,
  ) {
    const principal = await requireStaff(deps, context, permission);
    await unitOfWork.run(async (repo) => {
      const order = await load(repo, orderId);
      assertOrderInScope(principal, order.branchId);
      assertBranchPermission(principal, permission, order.branchId);
      return work(repo, order, principal, clock());
    });
    return staffOrderView(await load(repository, orderId));
  }

  /**
   * Cancels an order (any reason) with BR-13 for its payments: an unpaid order needs nothing, a
   * paid one is voided while every payment's shift is still open, and needs a refund otherwise.
   * Pending customer requests are closed and staff cancellations are audited (BR-15, BR-18).
   */
  async function cancel(
    repo: OrderRepository,
    order: OrderRecord,
    input: {
      reason: CancelReason;
      note: string;
      actorType: OrderActorType;
      actorId: string | null;
      now: Date;
    },
  ) {
    const paid = order.paymentStatus === "PAID";
    if (paid)
      for (const payment of order.payments.filter((p) => p.status === "SUCCEEDED"))
        if (
          (payment.shiftId && !(await repo.shiftIsOpen(payment.shiftId))) ||
          (!payment.shiftId && ["CASH", "COD"].includes(payment.method))
        )
          throw orError(
            409,
            "OR_REFUND_REQUIRED",
            "Đơn đã thu tiền và ca thu đã đóng; cần hoàn tiền qua quy trình thanh toán.",
          );
    await move(
      repo,
      order,
      {
        status: "CANCELLED",
        cancelReason: input.reason,
        cancelNote: input.note,
        cancelledAt: input.now,
        ...(paid ? { paymentStatus: "VOIDED" as const } : {}),
      },
      {
        actorType: input.actorType,
        actorId: input.actorId,
        reason: input.reason,
        note: input.note,
      },
      input.now,
    );
    const staffId = input.actorType === "STAFF" ? input.actorId : null;
    if (paid) await repo.voidPayments(order.id, { at: input.now, voidedById: staffId });
    await repo.cancelPendingPayments(order.id, input.now);
    await repo.closePendingCancelRequests(order.id, "Đơn đã được hủy bởi cửa hàng.", input.now);
    await repo.releaseForOrder(order.id, input.now); // BR-P18
    if (!staffId) return;
    await repo.audit({
      actorId: staffId,
      targetId: order.id,
      action: "ORDER_CANCELLED",
      reason: input.note || input.reason,
      details: { code: order.code, cancelReason: input.reason, from: order.status },
    });
    if (paid)
      await repo.audit({
        actorId: staffId,
        targetId: order.id,
        action: "ORDER_PAYMENT_VOIDED",
        reason: input.note || input.reason,
        details: { code: order.code, amountVnd: order.totalVnd },
      });
  }

  /** Staff side of a cancel request: loads it in scope with `orders.cancel` (404 outside). */
  async function reviewRequest<T>(
    context: AuthContext,
    requestId: string,
    work: (
      repo: OrderRepository,
      request: CancelRequestRef,
      principal: StaffPrincipal,
      now: Date,
    ) => Promise<T>,
  ) {
    const principal = await requireStaff(deps, context, "orders.cancel");
    const orderId = await unitOfWork.run(async (repo) => {
      const request = await repo.findCancelRequest(requestId);
      if (!request) throw notFound();
      assertOrderInScope(principal, request.branchId);
      assertBranchPermission(principal, "orders.cancel", request.branchId);
      if (request.status !== "PENDING")
        throw orError(409, "OR_INVALID_STATE", "Yêu cầu hủy đã được xử lý.");
      await work(repo, request, principal, clock());
      return request.orderId;
    });
    return staffOrderView(await load(repository, orderId));
  }

  /**
   * Cash shift that receives a COD payment (BR-14). The open shift of the actor's own terminal
   * comes first; a caller without one (a branch manager) uses the branch's only open shift, or
   * names one with `shiftId` when several are open. With no open shift the cash cannot be
   * reconciled, so completion is refused rather than recorded outside every shift.
   */
  async function codShiftId(
    repo: OrderRepository,
    principal: StaffPrincipal,
    branchId: string,
    requested: string | undefined,
  ) {
    const open = await repo.openBranchShifts(branchId);
    if (requested) {
      if (!open.some((shift) => shift.id === requested))
        throw orError(409, "OR_SHIFT_NOT_OPEN", "Ca được chọn không còn mở tại chi nhánh của đơn.");
      return requested;
    }
    const terminalId = principal.user.assignments.find((a) => a.branchId === branchId)?.terminalId;
    const own = terminalId ? (await repo.openShiftIds(terminalId))[0] : undefined;
    if (own) return own;
    const [only] = open;
    if (only && open.length === 1) return only.id;
    if (!only)
      throw orError(
        409,
        "OR_SHIFT_NOT_OPEN",
        "Chi nhánh chưa có ca nào đang mở để ghi nhận tiền COD. Vui lòng mở ca trước khi hoàn tất đơn.",
      );
    throw orError(
      409,
      "OR_SHIFT_REQUIRED",
      "Chi nhánh đang mở nhiều ca. Vui lòng chọn ca ghi nhận tiền COD.",
      { shifts: open },
    );
  }

  return {
    ...createInvoiceService(deps),
    ...createComplaintService(deps),
    ...createDraftService(deps),
    ...createReturnService(deps),

    // --- Q1 ---------------------------------------------------------------
    async quote(context: AuthContext | undefined, input: QuoteInput) {
      const principal = context ? await deps.identity.me(context) : null;
      // B01: an order-lookup session never prices or orders under the looked-up identity.
      if (principal?.kind === "CUSTOMER_LOOKUP") throw forbidden();
      const now = clock();
      await activeBranch(repository, input.branchId);
      if (input.manualDiscount) {
        if (principal?.kind !== "STAFF" || input.channel === "ONLINE") throw forbidden();
        assertBranchPermission(principal, "orders.manualDiscount", input.branchId);
        assertManualDiscount(principal, input.manualDiscount.percent);
      }
      let member = null;
      if (input.customerPhone) {
        // Looking a member up by phone is a counter action: never for customers or guests.
        if (principal?.kind !== "STAFF") throw forbidden();
        await requireStaff(deps, context as AuthContext, "orders.pos");
        member = await memberOf(
          repository,
          await repository.findCustomerByPhone(input.customerPhone),
          now,
        );
      } else if (principal?.kind === "CUSTOMER" && input.channel === "ONLINE") {
        member = await memberOf(repository, principal.customer, now);
      }
      return quoteView(
        await priceOrder(repository, {
          branchId: input.branchId,
          channel: input.channel,
          lines: input.lines,
          member,
          at: now,
          shipping: settings.shipping,
          promotionCodes: input.promotionCodes,
          manualDiscountPercent: input.manualDiscount?.percent,
        }),
      );
    },

    // --- S1 ---------------------------------------------------------------
    async createPosOrder(context: AuthContext, idempotencyKey: string, input: PosOrderInput) {
      const principal = await requireStaff(deps, context, "orders.pos");
      if (input.manualDiscount) assertManualDiscount(principal, input.manualDiscount.percent);
      const hash = requestHash(`staff:${principal.user.id}`, hashed(input));
      const result = await idempotent(idempotencyKey, hash, () =>
        unitOfWork.run(async (repo) => {
          const terminal = await repo.findTerminal(input.terminalId);
          if (!terminal?.isActive) throw notFound();
          assertBranchPermission(principal, "orders.pos", terminal.branchId);
          const assigned = principal.user.assignments.find((a) => a.branchId === terminal.branchId);
          if (assigned?.terminalId && assigned.terminalId !== terminal.id)
            throw orError(409, "OR_TERMINAL_MISMATCH", "Bạn được phân công ở quầy khác.");
          const branch = await activeBranch(repo, terminal.branchId);
          const shifts = await repo.lockOpenShifts(terminal.id);
          const current = shifts.length === 1 ? shifts[0] : undefined;
          // POS-TERM-04: nothing is written (order, payment, redemption, draft) on a refusal.
          const details = {
            currentShiftId: current?.id ?? null,
            handoverPending: current?.handoverPending ?? false,
          };
          if (!current)
            throw orError(
              409,
              "OR_SHIFT_NOT_OPEN",
              "Quầy chưa mở ca. Vui lòng mở ca trước khi bán.",
              details,
            );
          if (current.handoverPending)
            throw orError(
              409,
              "OR_SHIFT_NOT_OPEN",
              "Ca đang chờ bàn giao, không bán thêm được. Rút yêu cầu bàn giao hoặc chờ quản lý xử lý.",
              details,
            );
          if (input.expectedShiftId && input.expectedShiftId !== current.id)
            throw orError(
              409,
              "OR_SHIFT_NOT_OPEN",
              "Ca của quầy đã thay đổi. Vui lòng kiểm tra lại ca trước khi thu tiền.",
              details,
            );
          const shiftId = current.id;

          const now = clock();
          const customer = input.customerPhone
            ? await repo.findCustomerByPhone(input.customerPhone)
            : null;
          const member = await memberOf(repo, customer, now);
          const quote = await priceOrder(repo, {
            branchId: branch.id,
            channel: input.channel,
            lines: input.lines,
            member,
            at: now,
            shipping: settings.shipping,
            promotionCodes: input.promotionCodes,
            manualDiscountPercent: input.manualDiscount?.percent,
          });
          assertOrderable(quote, input.expectedTotalVnd);
          const total = quote.totals.totalVnd;
          const manual = quote.totals.manualDiscountVnd > 0 ? input.manualDiscount : undefined;
          const deferred = input.payment.defer === true && total > 0;
          const cash = input.payment.method === "CASH";
          const tendered = cash ? (input.payment.tenderedVnd ?? 0) : null;
          if (!deferred && tendered !== null && tendered < total)
            throw orError(422, "OR_PAYMENT_INSUFFICIENT", "Tiền khách đưa chưa đủ.", {
              totalVnd: total,
            });

          const orderId = await repo.createOrder({
            ...(await nextCode(repo, branch, now)),
            branchId: branch.id,
            channel: input.channel,
            status: deferred ? "AWAITING_PAYMENT" : "CONFIRMED",
            paymentMethod: input.payment.method,
            paymentStatus: deferred ? "UNPAID" : "PAID",
            customerId: customer?.id ?? null,
            customerName: member?.name ?? (input.customerName || null),
            customerPhone: input.customerPhone ?? null,
            memberTier: member?.tier ?? null,
            recipientName: null,
            recipientPhone: null,
            deliveryAddress: null,
            note: input.note,
            subtotalVnd: quote.totals.subtotalVnd,
            memberDiscountVnd: quote.totals.memberDiscountVnd,
            promotionDiscountVnd: quote.totals.promotionDiscountVnd,
            shippingFeeVnd: quote.totals.shippingFeeVnd,
            manualDiscountVnd: manual ? quote.totals.manualDiscountVnd : 0,
            manualDiscountPercent: manual?.percent ?? null,
            manualDiscountReason: manual?.reason ?? null,
            manualDiscountById: manual ? principal.user.id : null,
            totalVnd: total,
            terminalId: terminal.id,
            shiftId,
            createdById: principal.user.id,
            idempotencyKey,
            requestHash: hash,
            confirmDueAt: null,
            confirmedAt: deferred ? null : now,
            paymentDueAt: deferred
              ? new Date(now.getTime() + settings.paymentTimeoutMinutes * 60_000)
              : null,
            createdAt: now,
            items: itemsOf(quote, input.lines),
            event: { actorType: "STAFF", actorId: principal.user.id, reason: "CREATED", note: "" },
            payment:
              total > 0 && !deferred
                ? {
                    method: input.payment.method,
                    amountVnd: total,
                    tenderedVnd: tendered,
                    changeVnd: tendered === null ? null : tendered - total,
                    shiftId,
                    createdById: principal.user.id,
                    at: now,
                  }
                : null,
            promotions: redemptionDrafts(quote.promotion),
          });
          if (manual)
            await repo.audit({
              actorId: principal.user.id,
              targetId: orderId,
              action: "ORDER_MANUAL_DISCOUNT",
              reason: manual.reason,
              details: {
                percent: manual.percent,
                amountVnd: quote.totals.manualDiscountVnd,
                role: principal.user.role,
              },
            });
          // M01: a held cart becomes this order in the same transaction, exactly once.
          if (input.draft)
            await convertDraft(repo, principal, input.draft, branch.id, orderId, now);
          return orderId;
        }),
      );
      return {
        order: staffOrderView(await load(repository, result.orderId)),
        created: result.created,
      };
    },

    // --- C1 ---------------------------------------------------------------
    async createOnlineOrder(
      context: AuthContext | undefined,
      idempotencyKey: string,
      input: OnlineOrderInput,
    ) {
      const principal = context ? await deps.identity.me(context) : null;
      if (principal?.kind === "STAFF" || principal?.kind === "CUSTOMER_LOOKUP") throw forbidden();
      const customer = principal?.kind === "CUSTOMER" ? principal.customer : null;
      if (input.paymentMethod !== "COD" && !settings.paymentMockEnabled)
        throw orError(
          422,
          "OR_PAYMENT_METHOD_INVALID",
          "Cần bật PAYMENT_MOCK_ENABLED để tạo đơn trả trước giả lập.",
        );
      const hash = requestHash(customer ? `customer:${customer.id}` : "guest", hashed(input));
      const result = await idempotent(idempotencyKey, hash, () =>
        unitOfWork.run(async (repo) => {
          const branch = await activeBranch(repo, input.branchId);
          if (!branch.acceptsOnline)
            throw orError(
              409,
              "OR_BRANCH_NOT_ACCEPTING_ONLINE",
              "Chi nhánh đang tạm ngừng nhận đơn online.",
            );
          if (
            (await repo.countByStatus(branch.id, "PENDING_CONFIRMATION")) +
              (await repo.countByStatus(branch.id, "AWAITING_PAYMENT")) >=
            branch.maxPendingOnline
          )
            throw orError(
              409,
              "OR_BRANCH_BUSY",
              "Chi nhánh đang quá tải đơn online. Vui lòng chọn chi nhánh khác hoặc thử lại sau.",
            );
          const now = clock();
          const member = await memberOf(repo, customer, now);
          const quote = await priceOrder(repo, {
            branchId: branch.id,
            channel: "ONLINE",
            lines: input.lines,
            member,
            at: now,
            shipping: settings.shipping,
            promotionCodes: input.promotionCodes,
          });
          assertOrderable(quote, input.expectedTotalVnd);
          const prepaid = input.paymentMethod !== "COD" && quote.totals.totalVnd > 0;
          const policy = await deps.salesPolicies?.sales();
          const autoAccept = policy?.onlineAcceptance === "auto" && !prepaid;
          return repo.createOrder({
            ...(await nextCode(repo, branch, now)),
            branchId: branch.id,
            channel: "ONLINE",
            status: prepaid
              ? "AWAITING_PAYMENT"
              : autoAccept
                ? "CONFIRMED"
                : "PENDING_CONFIRMATION",
            paymentMethod: input.paymentMethod,
            paymentStatus: quote.totals.totalVnd === 0 ? "PAID" : "UNPAID",
            customerId: customer?.id ?? null,
            customerName: customer?.fullName ?? null,
            customerPhone: null,
            memberTier: member?.tier ?? null,
            recipientName: input.recipient.name,
            recipientPhone: input.recipient.phone,
            deliveryAddress: input.recipient.address,
            note: input.note,
            subtotalVnd: quote.totals.subtotalVnd,
            memberDiscountVnd: quote.totals.memberDiscountVnd,
            promotionDiscountVnd: quote.totals.promotionDiscountVnd,
            shippingFeeVnd: quote.totals.shippingFeeVnd,
            totalVnd: quote.totals.totalVnd,
            terminalId: null,
            shiftId: null,
            createdById: null,
            idempotencyKey,
            requestHash: hash,
            confirmDueAt:
              prepaid || autoAccept
                ? null
                : new Date(
                    now.getTime() +
                      (policy?.confirmationTimeoutMinutes ?? settings.confirmTimeoutMinutes) *
                        60_000,
                  ),
            paymentDueAt: prepaid
              ? new Date(now.getTime() + settings.paymentTimeoutMinutes * 60_000)
              : null,
            confirmedAt: autoAccept ? now : null,
            createdAt: now,
            items: itemsOf(quote, input.lines),
            event: {
              actorType: "CUSTOMER",
              actorId: customer?.id ?? null,
              reason: "CREATED",
              note: "",
            },
            payment: null,
            promotions: redemptionDrafts(quote.promotion),
          });
        }),
      );
      return {
        order: {
          ...customerOrderView(await load(repository, result.orderId)),
          paymentAccessToken: deps.paymentAccess.issue("order", result.orderId),
        },
        created: result.created,
      };
    },

    // --- C2, C3 -----------------------------------------------------------
    async customerOrders(
      context: AuthContext,
      query: { tab: CustomerTab; page: number; pageSize: number },
    ) {
      const { customer } = await requireCustomer(deps, context);
      const owner = { customerId: customer.id, phone: customer.phone };
      const [page, counts] = await Promise.all([
        repository.customerOrders({
          ...owner,
          statuses: statusesForTab(query.tab),
          page: query.page,
          pageSize: query.pageSize,
        }),
        repository.customerOrderCounts(owner),
      ]);
      const sum = (tab: CustomerTab) =>
        statusesForTab(tab).reduce((total, status) => total + (counts[status] ?? 0), 0);
      return {
        items: page.items.map(customerSummaryView),
        total: page.total,
        counts: { ACTIVE: sum("ACTIVE"), COMPLETED: sum("COMPLETED"), CANCELLED: sum("CANCELLED") },
      };
    },

    async customerOrder(context: AuthContext, orderId: string) {
      const { customer } = await requireCustomer(deps, context);
      const order = await load(repository, orderId);
      if (order.customerId !== customer.id && order.recipientPhone !== customer.phone)
        throw notFound();
      return customerOrderView(order);
    },

    // --- S2, S3, S9, S8 ---------------------------------------------------
    async listOrders(context: AuthContext, query: OrderListQuery) {
      const principal = await requireStaff(deps, context, "orders.read");
      const page = await repository.listOrders({
        ...orderListCriteria(query, scopeBranchIds(principal, query.branchId)),
        sort: query.sort,
        page: query.page,
        pageSize: query.pageSize,
      });
      // M04: totals of the whole filter, for staff allowed to see sales figures.
      const summary = hasPermission(principal, "reports.read")
        ? listSummary(
            await repository.orderListTotals(
              orderListCriteria(query, scopeBranchIds(principal, query.branchId)),
            ),
            settings.cogsPercent ?? 40,
          )
        : null;
      return { items: page.items.map(staffSummaryView), total: page.total, summary };
    },

    async getOrder(context: AuthContext, idOrCode: string) {
      const principal = await requireStaff(deps, context, "orders.read");
      const orderId = isUuid(idOrCode) ? idOrCode : await repository.findOrderIdByCode(idOrCode);
      if (!orderId) throw notFound();
      const order = await load(repository, orderId);
      assertOrderInScope(principal, order.branchId);
      return staffOrderView(order);
    },

    async counts(context: AuthContext, branchId?: string) {
      const principal = await requireStaff(deps, context, "orders.read");
      const branchIds = scopeBranchIds(principal, branchId);
      const [counts, pendingCancelRequests] = await Promise.all([
        repository.statusCounts(branchIds),
        repository.pendingCancelRequestCount(branchIds),
      ]);
      return {
        PENDING_CONFIRMATION: counts.PENDING_CONFIRMATION ?? 0,
        CONFIRMED: counts.CONFIRMED ?? 0,
        PREPARING: counts.PREPARING ?? 0,
        READY: counts.READY ?? 0,
        DELIVERING: counts.DELIVERING ?? 0,
        pendingCancelRequests,
      };
    },

    async kitchenQueue(context: AuthContext, branchId?: string) {
      const principal = await requireStaff(deps, context, "orders.kitchen");
      const scoped = singleBranchId(principal, branchId);
      const now = clock();
      const orders = (await repository.kitchenQueue(scoped)).filter((order) =>
        kitchenStatuses.includes(order.status),
      );
      const guides = await kitchenGuides(repository, scoped, orders, now);
      return {
        items: orders.map((order) => kitchenView(order, now, guides)),
        generatedAt: now,
      };
    },

    // --- S4, S5, S6 -------------------------------------------------------
    acceptOrder(context: AuthContext, orderId: string, input: { expectedStatus: OrderStatus }) {
      return staffAction(context, orderId, "orders.online", async (repo, order, principal, now) => {
        assertExpectedStatus(order.status, input.expectedStatus);
        if (order.status !== "PENDING_CONFIRMATION") throw invalidTransition();
        if (order.confirmDueAt && now.getTime() > order.confirmDueAt.getTime())
          throw orError(
            409,
            "OR_CONFIRMATION_EXPIRED",
            "Đơn đã quá hạn tiếp nhận và sẽ được hủy tự động.",
          );
        await move(
          repo,
          order,
          { status: "CONFIRMED", confirmedAt: now },
          { actorType: "STAFF", actorId: principal.user.id, reason: "ACCEPTED" },
          now,
        );
      });
    },

    rejectOrder(
      context: AuthContext,
      orderId: string,
      input: { expectedStatus: OrderStatus; note: string },
    ) {
      return staffAction(context, orderId, "orders.online", async (repo, order, principal, now) => {
        assertExpectedStatus(order.status, input.expectedStatus);
        if (order.status !== "PENDING_CONFIRMATION") throw invalidTransition();
        await cancel(repo, order, {
          reason: "STORE_REJECTED",
          note: input.note,
          actorType: "STAFF",
          actorId: principal.user.id,
          now,
        });
      });
    },

    progressOrder(
      context: AuthContext,
      orderId: string,
      input: { action: ProgressAction; expectedStatus: OrderStatus; shiftId?: string | undefined },
    ) {
      return staffAction(
        context,
        orderId,
        "orders.kitchen",
        async (repo, order, principal, now) => {
          assertExpectedStatus(order.status, input.expectedStatus);
          const target = progressTarget(input.action, order.status, order.channel);
          if (!target) throw invalidTransition();
          const collectCod =
            target === "COMPLETED" &&
            order.paymentMethod === "COD" &&
            order.paymentStatus === "UNPAID";
          // BR-14: resolve the shift before any write, so a refusal changes nothing.
          const codShift =
            collectCod && order.totalVnd > 0
              ? await codShiftId(repo, principal, order.branchId, input.shiftId)
              : null;
          const patch: TransitionPatch = {
            status: target,
            ...(target === "READY" ? { readyAt: now } : {}),
            ...(target === "COMPLETED" ? { completedAt: now } : {}),
            ...(collectCod ? { paymentStatus: "PAID" as const } : {}),
          };
          await move(
            repo,
            order,
            patch,
            { actorType: "STAFF", actorId: principal.user.id, reason: input.action },
            now,
          );
          if (collectCod) await repo.cancelPendingPayments(order.id, now);
          if (collectCod && order.totalVnd > 0)
            await repo.addPayment(order.id, {
              method: "COD" satisfies PaymentMethod,
              amountVnd: order.totalVnd,
              tenderedVnd: null,
              changeVnd: null,
              shiftId: codShift,
              createdById: principal.user.id,
              at: now,
            });
          // BR-20: a completed, paid order of a member earns points once.
          const paid = collectCod || order.paymentStatus === "PAID";
          if (target === "COMPLETED" && paid && order.customerId) {
            const customer = await repo.findCustomer(order.customerId);
            const policy = await deps.salesPolicies?.sales();
            const spendPerPointVnd = policy?.loyaltySpendPerPointVnd ?? DEFAULT_SPEND_PER_POINT_VND;
            const points = pointsEarned(order.totalVnd, spendPerPointVnd);
            if (customer?.joinedAt && points > 0)
              await repo.earnPoints({
                customerId: customer.id,
                orderId: order.id,
                points,
                spendPerPointVnd,
                at: now,
                ...(policy ? { expiresAt: loyaltyExpiresAt(now, policy.loyaltyRetention) } : {}),
              });
          }
          // FR-20: issue the ingredients from the branch stock in the same transaction.
          if (target === "COMPLETED") {
            const needs = await orderRequirements(repo, order, now);
            const stock = await repo.consumeStock({
              orderId: order.id,
              orderCode: order.code,
              branchId: order.branchId,
              businessDate: businessDate(now),
              actorId: principal.user.id,
              requirements: needs.totals,
            });
            if (needs.complete && stock.issued.length > 0 && stock.shortages.length === 0)
              await repo.setCostOfGoods(order.id, stock.costVnd);
          }
        },
      );
    },

    // --- S7 ---------------------------------------------------------------
    cancelOrder(
      context: AuthContext,
      orderId: string,
      input: { expectedStatus: OrderStatus; reason: StaffCancelReason; note: string },
    ) {
      return staffAction(context, orderId, "orders.cancel", async (repo, order, principal, now) => {
        assertExpectedStatus(order.status, input.expectedStatus);
        assertStaffCanCancel(principal.user.role as CancellingRole, order.status, input.reason);
        await cancel(repo, order, {
          reason: input.reason,
          note: input.note,
          actorType: "STAFF",
          actorId: principal.user.id,
          now,
        });
      });
    },

    // --- C4 ---------------------------------------------------------------
    async requestCancel(context: AuthContext, orderId: string, input: { reason: string }) {
      const { customer } = await requireCustomer(deps, context);
      await unitOfWork.run(async (repo) => {
        const order = await load(repo, orderId);
        if (order.customerId !== customer.id && order.recipientPhone !== customer.phone)
          throw notFound();
        assertCustomerCanRequestCancel(
          order.status,
          order.cancelRequests.some((request) => request.status === "PENDING"),
        );
        await repo.createCancelRequest({
          orderId: order.id,
          customerId: customer.id,
          reason: input.reason,
          at: clock(),
        });
      });
      return customerOrderView(await load(repository, orderId));
    },

    // --- S10–S12 ----------------------------------------------------------
    async listCancelRequests(
      context: AuthContext,
      query: {
        branchId?: string | undefined;
        status: CancelRequestStatus;
        page: number;
        pageSize: number;
      },
    ) {
      const principal = await requireStaff(deps, context, "orders.cancel");
      const page = await repository.listCancelRequests({
        branchIds: scopeBranchIds(principal, query.branchId),
        status: query.status,
        page: query.page,
        pageSize: query.pageSize,
      });
      return {
        items: page.items.map((request) => ({
          id: request.id,
          order: {
            id: request.order.id,
            code: request.order.code,
            status: request.order.status,
            totalVnd: request.order.totalVnd,
          },
          reason: request.reason,
          status: request.status,
          createdAt: request.createdAt,
          reviewedById: request.reviewedById,
          reviewedAt: request.reviewedAt,
          reviewNote: request.reviewNote,
        })),
        total: page.total,
      };
    },

    approveCancelRequest(context: AuthContext, requestId: string, input: { note: string }) {
      return reviewRequest(context, requestId, async (repo, request, principal, now) => {
        const order = await load(repo, request.orderId);
        assertCancelRequestApprovable(order.status);
        if (
          !(await repo.reviewCancelRequest(request.id, {
            status: "APPROVED",
            reviewedById: principal.user.id,
            at: now,
            note: input.note,
          }))
        )
          throw orError(409, "OR_INVALID_STATE", "Yêu cầu hủy đã được xử lý.");
        await cancel(repo, order, {
          reason: "CUSTOMER_REQUEST",
          note: input.note,
          actorType: "STAFF",
          actorId: principal.user.id,
          now,
        });
      });
    },

    rejectCancelRequest(context: AuthContext, requestId: string, input: { note: string }) {
      return reviewRequest(context, requestId, async (repo, request, principal, now) => {
        if (
          !(await repo.reviewCancelRequest(request.id, {
            status: "REJECTED",
            reviewedById: principal.user.id,
            at: now,
            note: input.note,
          }))
        )
          throw orError(409, "OR_INVALID_STATE", "Yêu cầu hủy đã được xử lý.");
      });
    },

    // --- Sweeper (BR-16) --------------------------------------------------
    /**
     * Cancels online orders not accepted before their deadline, each in its own transaction with a
     * conditional update, so several server processes may sweep at once. Returns how many it
     * cancelled.
     */
    async expireConfirmations(limit = 100) {
      const now = clock();
      let cancelled = 0;
      for (const orderId of await repository.expiredConfirmations(now, limit)) {
        try {
          const done = await unitOfWork.run(async (repo) => {
            const order = await repo.findOrder(orderId);
            const dueAt =
              order?.status === "AWAITING_PAYMENT" ? order.paymentDueAt : order?.confirmDueAt;
            if (
              !order ||
              !["PENDING_CONFIRMATION", "AWAITING_PAYMENT"].includes(order.status) ||
              !dueAt ||
              dueAt.getTime() > now.getTime()
            )
              return false;
            await cancel(repo, order, {
              reason:
                order.status === "AWAITING_PAYMENT" ? "PAYMENT_EXPIRED" : "CONFIRMATION_TIMEOUT",
              note: "",
              actorType: "SYSTEM",
              actorId: null,
              now,
            });
            return true;
          });
          if (done) cancelled += 1;
        } catch (error) {
          // Accepted or cancelled meanwhile by someone else: nothing to do.
          // A paid order tied to a closed shift requires manager refund through PA;
          // keep sweeping the remaining orders instead of aborting the entire batch.
          if (!(
            error instanceof AppError &&
            ["OR_STATUS_CHANGED", "OR_REFUND_REQUIRED"].includes(error.code)
          ))
            throw error;
        }
      }
      return cancelled;
    },
  };
}

export type OrderService = ReturnType<typeof createOrderService>;
