/** Order (OR) domain vocabulary — doc/modules/order/02-data-model.md §2. Pure: no I/O. */
import { AppError } from "../../../shared/application/errors.js";

export const orderStatuses = [
  "AWAITING_PAYMENT",
  "PENDING_CONFIRMATION",
  "CONFIRMED",
  "PREPARING",
  "READY",
  "DELIVERING",
  "COMPLETED",
  "CANCELLED",
] as const;
export type OrderStatus = (typeof orderStatuses)[number];

export type SalesChannel = "COUNTER" | "TAKEAWAY" | "ONLINE";
export type PaymentMethod = "CASH" | "CARD" | "BANK_TRANSFER" | "MOMO" | "COD";
export type OrderPaymentStatus = "UNPAID" | "PAID" | "VOIDED" | "PARTIALLY_REFUNDED" | "REFUNDED";
export type PaymentStatus = "PENDING" | "SUCCEEDED" | "FAILED" | "CANCELLED" | "VOIDED";
export type OrderActorType = "STAFF" | "CUSTOMER" | "SYSTEM";
export type CancelRequestStatus = "PENDING" | "APPROVED" | "REJECTED";
export type MemberTier = "BRONZE" | "SILVER" | "GOLD" | "VIP";

export const cancelReasons = [
  "CUSTOMER_REQUEST",
  "STORE_REJECTED",
  "STORE_CANCELLED",
  "OUT_OF_STOCK",
  "DELIVERY_FAILED",
  "PAYMENT_EXPIRED",
  "CONFIRMATION_TIMEOUT",
] as const;
export type CancelReason = (typeof cancelReasons)[number];
/** Reasons a staff member may pick on the cancel endpoint (BR-12). */
export const staffCancelReasons = ["STORE_CANCELLED", "OUT_OF_STOCK", "DELIVERY_FAILED"] as const;
export type StaffCancelReason = (typeof staffCancelReasons)[number];

export const terminalStatuses: readonly OrderStatus[] = ["COMPLETED", "CANCELLED"];
export const isTerminal = (status: OrderStatus) => terminalStatuses.includes(status);

/** Counter/takeaway payment methods (BR-11). */
export const counterPaymentMethods = ["CASH", "CARD", "BANK_TRANSFER"] as const;
/** Online payment methods available in OR-1 (D-O2). */
export const onlinePaymentMethods = ["COD"] as const;

/** BR-04: line limits per channel. */
export const MAX_LINES = 50;
export const maxQuantityFor = (channel: SalesChannel) => (channel === "ONLINE" ? 20 : 99);

export const orError = (status: number, code: string, message: string, details?: unknown) =>
  new AppError(status, code, message, details);
