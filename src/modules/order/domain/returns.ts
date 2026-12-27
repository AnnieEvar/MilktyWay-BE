/** RET-01..06: line returns and exchanges of completed orders. Pure rules. */
import { orError } from "./order.js";

export type ReturnStatus = "PENDING" | "APPROVED" | "REJECTED" | "COMPLETED";
export type ReturnMode = "REFUND" | "EXCHANGE";
/** DISCARD: thrown away; NO_RESTOCK: kept aside, no stock change; RESTOCK: back to the given lots. */
export type ReturnDisposition = "DISCARD" | "NO_RESTOCK" | "RESTOCK";

/** Statuses whose lines hold quantity of the order lines (REJECTED frees it). */
export const HOLDING_STATUSES: readonly ReturnStatus[] = ["PENDING", "APPROVED", "COMPLETED"];

/** Code of a return: TR-{branch code}-{0001}. */
export const returnCode = (branchCode: string, sequence: number) =>
  `TR-${branchCode}-${String(sequence).padStart(4, "0")}`;

/**
 * The refundable amount of `count` more units of a line whose net value (total − discounts) is
 * `netVnd` for `quantity` units, `taken` units being already returned or held. Cumulative
 * rounding: all returns of a line add up to exactly its net value.
 */
export function lineReturnAmount(netVnd: number, quantity: number, taken: number, count: number) {
  if (quantity <= 0 || count <= 0) return 0;
  const at = (units: number) => Math.round((netVnd * units) / quantity);
  return at(taken + count) - at(taken);
}

export interface ReturnableItem {
  orderItemId: string;
  lineNo: number;
  productName: string;
  sku: string;
  quantity: number;
  netVnd: number;
  returnedQuantity: number;
  heldQuantity: number;
  remainingQuantity: number;
  /** Refundable amount of the remaining quantity. */
  maxRefundVnd: number;
}

/** RET-01: what is left to return on each line. */
export function returnableItems(
  items: readonly {
    id: string;
    lineNo: number;
    productName: string;
    sku: string;
    quantity: number;
    lineTotalVnd: number;
    discountVnd: number;
  }[],
  taken: ReadonlyMap<string, { returned: number; held: number }>,
): ReturnableItem[] {
  return items.map((item) => {
    const use = taken.get(item.id) ?? { returned: 0, held: 0 };
    const netVnd = item.lineTotalVnd - item.discountVnd;
    const used = use.returned + use.held;
    const remainingQuantity = Math.max(0, item.quantity - used);
    return {
      orderItemId: item.id,
      lineNo: item.lineNo,
      productName: item.productName,
      sku: item.sku,
      quantity: item.quantity,
      netVnd,
      returnedQuantity: use.returned,
      heldQuantity: use.held,
      remainingQuantity,
      maxRefundVnd: lineReturnAmount(netVnd, item.quantity, used, remainingQuantity),
    };
  });
}

/** Only a completed, paid order can be returned line by line; anything else is cancelled. */
export function assertReturnableOrder(order: { status: string; paymentStatus: string }) {
  if (order.status !== "COMPLETED")
    throw orError(
      409,
      "OR_RETURN_ORDER_NOT_COMPLETED",
      "Chỉ trả hàng theo dòng cho đơn đã hoàn tất. Đơn đang xử lý dùng hủy đơn.",
    );
  if (!["PAID", "PARTIALLY_REFUNDED"].includes(order.paymentStatus))
    throw orError(409, "OR_RETURN_ORDER_NOT_PAID", "Đơn chưa thu tiền hoặc đã hoàn hết.");
}

export function assertReturnStatus(status: ReturnStatus, allowed: readonly ReturnStatus[]) {
  if (!allowed.includes(status))
    throw orError(409, "OR_RETURN_INVALID_STATE", "Phiếu trả hàng không ở trạng thái phù hợp.", {
      status,
    });
}

/**
 * Splits a refund over the order's successful payments, oldest first, within what each can
 * still refund. Throws when the payments cannot cover it.
 */
export function allocateRefund(
  amountVnd: number,
  payments: readonly { id: string; refundableVnd: number }[],
): { paymentId: string; amountVnd: number }[] {
  let left = amountVnd;
  const parts: { paymentId: string; amountVnd: number }[] = [];
  for (const payment of payments) {
    if (left <= 0) break;
    const part = Math.min(left, payment.refundableVnd);
    if (part > 0) parts.push({ paymentId: payment.id, amountVnd: part });
    left -= part;
  }
  if (left > 0)
    throw orError(422, "OR_RETURN_EXCEEDS_PAYMENTS", "Số tiền trả vượt số tiền còn hoàn được.", {
      missingVnd: left,
    });
  return parts;
}
