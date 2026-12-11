/** Order state machine, cancel rules and derived views (doc/modules/order/01-requirements.md §4). */
import {
  isTerminal,
  orderStatuses,
  orError,
  type OrderStatus,
  type SalesChannel,
  type StaffCancelReason,
} from "./order.js";

// ---------------------------------------------------------------------------
// Kitchen / delivery progress (S6)
// ---------------------------------------------------------------------------

export type ProgressAction = "START" | "READY" | "COMPLETE" | "DISPATCH";

/** Target status of a progress action, or null when the action does not apply. */
export function progressTarget(
  action: ProgressAction,
  status: OrderStatus,
  channel: SalesChannel,
): OrderStatus | null {
  const online = channel === "ONLINE";
  switch (action) {
    case "START":
      return status === "CONFIRMED" ? "PREPARING" : null;
    case "READY":
      return status === "PREPARING" ? "READY" : null;
    case "DISPATCH":
      return online && status === "READY" ? "DELIVERING" : null;
    case "COMPLETE":
      if (online) return status === "DELIVERING" ? "COMPLETED" : null;
      return status === "READY" ? "COMPLETED" : null;
  }
}

export const invalidTransition = () =>
  orError(
    409,
    "OR_INVALID_TRANSITION",
    "Thao tác không phù hợp với trạng thái hoặc loại đơn hiện tại.",
  );

export const statusChanged = (status: OrderStatus) =>
  orError(409, "OR_STATUS_CHANGED", "Trạng thái đơn đã thay đổi. Vui lòng tải lại.", { status });

/** BR-17: the caller's view of the status must still be current. */
export function assertExpectedStatus(current: OrderStatus, expected: OrderStatus) {
  if (current !== expected) throw statusChanged(current);
}

// ---------------------------------------------------------------------------
// Cancellation by staff (BR-12)
// ---------------------------------------------------------------------------

export type CancellingRole = "POS_STAFF" | "BRANCH_MANAGER";

const cancelForbidden = (message: string) => orError(403, "OR_CANCEL_FORBIDDEN", message);

/** Throws when `role` may not cancel an order in `status` with `reason`. */
export function assertStaffCanCancel(
  role: CancellingRole,
  status: OrderStatus,
  reason: StaffCancelReason,
) {
  if (isTerminal(status) || status === "AWAITING_PAYMENT") throw invalidTransition();
  if (reason === "DELIVERY_FAILED") {
    if (status !== "DELIVERING") throw cancelForbidden("Chỉ báo giao thất bại cho đơn đang giao.");
    return;
  }
  if (role === "BRANCH_MANAGER") return;
  if (status === "PENDING_CONFIRMATION")
    throw cancelForbidden("Đơn đang chờ tiếp nhận: dùng thao tác từ chối đơn.");
  if (status !== "CONFIRMED")
    throw cancelForbidden("Đơn đã vào pha chế: chỉ quản lý chi nhánh được hủy.");
}

// ---------------------------------------------------------------------------
// Customer cancel requests (BR-15)
// ---------------------------------------------------------------------------

const customerCancellable: readonly OrderStatus[] = ["PENDING_CONFIRMATION", "CONFIRMED"];

export const canRequestCancel = (status: OrderStatus, hasPendingRequest: boolean) =>
  customerCancellable.includes(status) && !hasPendingRequest;

export function assertCustomerCanRequestCancel(status: OrderStatus, hasPendingRequest: boolean) {
  if (!customerCancellable.includes(status))
    throw orError(409, "OR_CANCEL_NOT_ALLOWED", "Đơn hàng không còn được yêu cầu hủy.");
  if (hasPendingRequest)
    throw orError(409, "OR_CANCEL_REQUEST_PENDING", "Đơn hàng đã có yêu cầu hủy đang chờ xử lý.");
}

/** Approving a request cancels the order only while it is not being prepared yet. */
export function assertCancelRequestApprovable(status: OrderStatus) {
  if (!customerCancellable.includes(status))
    throw orError(
      409,
      "OR_CANCEL_NOT_ALLOWED",
      "Đơn đã vào pha chế hoặc đã kết thúc; chỉ có thể từ chối yêu cầu.",
    );
}

// ---------------------------------------------------------------------------
// Views
// ---------------------------------------------------------------------------

export type PreparationView = "WAITING" | "PREPARING" | "READY";
export type DeliveryView = "PICKUP" | "WAITING" | "DELIVERING" | "DELIVERED";

/** Two QLY axes derived from the single status (01 §4); never stored. */
export function derivedViews(
  status: OrderStatus,
  channel: SalesChannel,
): { preparation: PreparationView | null; delivery: DeliveryView | null } {
  const beforeHandover: DeliveryView = channel === "ONLINE" ? "WAITING" : "PICKUP";
  switch (status) {
    case "CONFIRMED":
      return { preparation: "WAITING", delivery: beforeHandover };
    case "PREPARING":
      return { preparation: "PREPARING", delivery: beforeHandover };
    case "READY":
      return { preparation: "READY", delivery: beforeHandover };
    case "DELIVERING":
      return { preparation: null, delivery: "DELIVERING" };
    case "COMPLETED":
      return { preparation: null, delivery: "DELIVERED" };
    default:
      return { preparation: null, delivery: null };
  }
}

/**
 * Inverse of derivedViews for list filters: the statuses that show the requested preparation
 * and/or delivery value, split by online vs in-store channel (delivery differs between them).
 * Empty status lists mean no order of that channel can match.
 */
export function statusesForViews(
  preparation: PreparationView | undefined,
  delivery: DeliveryView | undefined,
): { online: OrderStatus[]; inStore: OrderStatus[] } {
  const matching = (channel: SalesChannel) =>
    orderStatuses.filter((status) => {
      const views = derivedViews(status, channel);
      return (
        (preparation === undefined || views.preparation === preparation) &&
        (delivery === undefined || views.delivery === delivery)
      );
    });
  return { online: matching("ONLINE"), inStore: matching("COUNTER") };
}

/** Customer tabs (C2). */
export type CustomerTab = "ACTIVE" | "COMPLETED" | "CANCELLED";
export const statusesForTab = (tab: CustomerTab): OrderStatus[] =>
  tab === "COMPLETED"
    ? ["COMPLETED"]
    : tab === "CANCELLED"
      ? ["CANCELLED"]
      : [
          "AWAITING_PAYMENT",
          "PENDING_CONFIRMATION",
          "CONFIRMED",
          "PREPARING",
          "READY",
          "DELIVERING",
        ];

/** Kitchen queue statuses (S8). */
export const kitchenStatuses: readonly OrderStatus[] = ["CONFIRMED", "PREPARING", "READY"];
