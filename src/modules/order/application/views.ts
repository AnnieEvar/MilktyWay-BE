/** Response shapes of the order API (doc/modules/order/03-api-contract.md §3). */
import { canRequestCancel, derivedViews } from "../domain/lifecycle.js";
import type { CupGuide } from "./kitchen-guide.js";
import type { OrderItemRecord, OrderRecord, OrderSummaryRecord } from "./ports/order.repository.js";

const itemView = (item: OrderItemRecord) => ({
  id: item.id,
  lineNo: item.lineNo,
  variantId: item.variantId,
  productId: item.productId,
  productCode: item.productCode,
  productName: item.productName,
  productType: item.productType,
  sku: item.sku,
  sizeCode: item.sizeCode,
  quantity: item.quantity,
  options: item.options.map((option) => ({
    optionValueId: option.optionValueId,
    optionGroupCode: option.optionGroupCode,
    code: option.code,
    name: option.name,
    quantity: option.quantity,
    unitPriceVnd: option.unitPriceVnd,
    isDefaultApplied: option.isDefaultApplied,
  })),
  comboItems: Array.isArray(item.comboItems) ? item.comboItems : [],
  note: item.note,
  basePriceVnd: item.basePriceVnd,
  unitPriceVnd: item.unitPriceVnd,
  lineTotalVnd: item.lineTotalVnd,
  discountVnd: item.discountVnd,
});

const recipientOf = (order: OrderRecord) =>
  order.channel === "ONLINE"
    ? { name: order.recipientName, phone: order.recipientPhone, address: order.deliveryAddress }
    : null;

const pendingRequestOf = (order: OrderRecord) =>
  order.cancelRequests.find((request) => request.status === "PENDING") ?? null;

function commonView(order: OrderRecord) {
  return {
    id: order.id,
    code: order.code,
    queueNumber: order.queueNumber,
    branch: order.branch,
    channel: order.channel,
    status: order.status,
    ...derivedViews(order.status, order.channel),
    cancelReason: order.cancelReason,
    cancelNote: order.cancelNote,
    paymentMethod: order.paymentMethod,
    paymentStatus: order.paymentStatus,
    recipient: recipientOf(order),
    note: order.note,
    items: order.items.map(itemView),
    subtotalVnd: order.subtotalVnd,
    memberDiscountVnd: order.memberDiscountVnd,
    promotionDiscountVnd: order.promotionDiscountVnd,
    promotions: order.promotions.map((promotion) => ({
      code: promotion.code,
      name: promotion.name,
      discountType: promotion.discountType,
      discountVnd: promotion.discountVnd,
      status: promotion.status,
    })),
    manualDiscountVnd: order.manualDiscountVnd,
    shippingFeeVnd: order.shippingFeeVnd,
    totalVnd: order.totalVnd,
    createdAt: order.createdAt,
    confirmedAt: order.confirmedAt,
    readyAt: order.readyAt,
    completedAt: order.completedAt,
    cancelledAt: order.cancelledAt,
    confirmDueAt: order.confirmDueAt,
    paymentDueAt: order.paymentDueAt,
  };
}

/** `Order` for staff (03 §3.2). */
export function staffOrderView(order: OrderRecord) {
  const pending = pendingRequestOf(order);
  return {
    ...commonView(order),
    customer:
      order.customerId || order.customerPhone || order.customerName
        ? {
            id: order.customerId,
            name: order.customerName,
            phone: order.customerPhone,
            tier: order.memberTier,
          }
        : null,
    payments: order.payments.map((payment) => ({
      id: payment.id,
      method: payment.method,
      status: payment.status,
      amountVnd: payment.amountVnd,
      tenderedVnd: payment.tenderedVnd,
      changeVnd: payment.changeVnd,
      shiftId: payment.shiftId,
      createdAt: payment.createdAt,
      completedAt: payment.completedAt,
      voidedAt: payment.voidedAt,
    })),
    pendingCancelRequest: pending
      ? { id: pending.id, reason: pending.reason, createdAt: pending.createdAt }
      : null,
    timeline: order.events.map((event) => ({
      fromStatus: event.fromStatus,
      toStatus: event.toStatus,
      actorType: event.actorType,
      actorId: event.actorId,
      reason: event.reason,
      note: event.note,
      at: event.createdAt,
    })),
    terminalId: order.terminalId,
    shiftId: order.shiftId,
    createdById: order.createdById,
    manualDiscount: order.manualDiscountVnd
      ? {
          percent: order.manualDiscountPercent,
          reason: order.manualDiscountReason,
          byId: order.manualDiscountById,
        }
      : null,
  };
}

/** `CustomerOrder` (03 §3.3): no staff, terminal or shift identifiers (BR-22). */
export function customerOrderView(order: OrderRecord) {
  const latest = order.cancelRequests.at(-1) ?? null;
  return {
    ...commonView(order),
    customer: order.memberTier ? { tier: order.memberTier } : null,
    payments: order.payments.map((payment) => ({
      method: payment.method,
      status: payment.status,
      amountVnd: payment.amountVnd,
      createdAt: payment.createdAt,
      completedAt: payment.completedAt,
    })),
    cancelRequest: latest
      ? {
          id: latest.id,
          status: latest.status,
          reason: latest.reason,
          reviewNote: latest.reviewNote,
          createdAt: latest.createdAt,
          reviewedAt: latest.reviewedAt,
        }
      : null,
    canRequestCancel: canRequestCancel(order.status, pendingRequestOf(order) !== null),
    timeline: order.events.map((event) => ({
      fromStatus: event.fromStatus,
      toStatus: event.toStatus,
      actorType: event.actorType,
      reason: event.reason,
      note: event.note,
      at: event.createdAt,
    })),
  };
}

export function staffSummaryView(summary: OrderSummaryRecord) {
  return {
    id: summary.id,
    code: summary.code,
    queueNumber: summary.queueNumber,
    branch: summary.branch,
    channel: summary.channel,
    status: summary.status,
    ...derivedViews(summary.status, summary.channel),
    paymentMethod: summary.paymentMethod,
    paymentStatus: summary.paymentStatus,
    customerName: summary.customerName,
    customerPhone: summary.customerPhone,
    recipientName: summary.recipientName,
    totalVnd: summary.totalVnd,
    promotionDiscountVnd: summary.promotionDiscountVnd,
    shiftId: summary.shiftId,
    itemCount: summary.itemCount,
    hasPendingCancelRequest: summary.hasPendingCancelRequest,
    createdAt: summary.createdAt,
  };
}

export function customerSummaryView(summary: OrderSummaryRecord) {
  return {
    id: summary.id,
    code: summary.code,
    branch: summary.branch,
    status: summary.status,
    paymentMethod: summary.paymentMethod,
    paymentStatus: summary.paymentStatus,
    totalVnd: summary.totalVnd,
    itemCount: summary.itemCount,
    firstItemName: summary.firstItemName,
    createdAt: summary.createdAt,
    hasPendingCancelRequest: summary.hasPendingCancelRequest,
  };
}

/** "50% · Vừa đá · Trân châu đen ×2", in the stored display order. */
export const optionSummary = (item: OrderItemRecord) =>
  item.options
    .map((option) => (option.quantity > 1 ? `${option.name} ×${option.quantity}` : option.name))
    .join(" · ");

const emptyGuide: CupGuide = { perCup: [], steps: [], complete: false };

/** One KDS card (03 §7 S8). */
export function kitchenView(order: OrderRecord, now: Date, guides: Map<string, CupGuide>) {
  const since = order.confirmedAt ?? order.createdAt;
  return {
    id: order.id,
    code: order.code,
    queueNumber: order.queueNumber,
    channel: order.channel,
    status: order.status,
    confirmedAt: order.confirmedAt,
    waitingMinutes: Math.max(0, Math.floor((now.getTime() - since.getTime()) / 60_000)),
    note: order.note,
    items: order.items.map((item) => ({
      id: item.id,
      productName: item.productName,
      sizeCode: item.sizeCode,
      quantity: item.quantity,
      optionSummary: optionSummary(item),
      note: item.note,
      variantId: item.variantId,
      options: item.options.map((option) => ({
        optionValueId: option.optionValueId,
        quantity: option.quantity,
      })),
      recipe: guides.get(item.id) ?? emptyGuide,
    })),
  };
}
