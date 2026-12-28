import type { CustomerReturnStockInput } from "../../../inventory/index.js";
import type { OrderRepository } from "../../../order/index.js";
import type { PaymentMethod, PaymentOutcome } from "../../domain/payment.js";

export interface Payment {
  id: string;
  orderId: string;
  method: PaymentMethod;
  status: "PENDING" | PaymentOutcome | "VOIDED";
  amountVnd: number;
  tenderedVnd: number | null;
  changeVnd: number | null;
  shiftId: string | null;
  createdById: string | null;
  idempotencyKey: string | null;
  requestHash: string | null;
  expiresAt: Date | null;
  failureReason: string | null;
  createdAt: Date;
  completedAt: Date | null;
  voidedAt: Date | null;
}
export interface Refund {
  returnReferenceId?: string | null;
  id: string;
  paymentId: string;
  amountVnd: number;
  reason: string;
  approvedById: string;
  shiftId: string | null;
  idempotencyKey: string;
  createdAt: Date;
}
export interface PaymentShift {
  id: string;
  branchId: string;
  terminalId: string;
  closedAt: Date | null;
  openingCashVnd: number;
  closingCashVnd: number | null;
}
export interface PaymentRepository {
  find(id: string): Promise<Payment | null>;
  byKey(key: string): Promise<Payment | null>;
  list(orderId: string): Promise<Payment[]>;
  create(
    input: Omit<Payment, "id" | "completedAt" | "voidedAt" | "failureReason">,
  ): Promise<Payment>;
  finish(
    id: string,
    outcome: PaymentOutcome,
    at: Date,
    reason: string | null,
    cash?: { tenderedVnd: number; changeVnd: number },
  ): Promise<void>;
  findShift(id: string): Promise<PaymentShift | null>;
  refundByKey(key: string): Promise<Refund | null>;
  refunds(paymentId: string): Promise<Refund[]>;
  /**
   * RET: money of this payment reserved by APPROVED returns (their refund plan) and not refunded
   * yet, `exceptReturnId` excluded. Other refunds may only use what is left.
   */
  reservedForReturns(paymentId: string, exceptReturnId?: string): Promise<number>;
  /**
   * RET: writes the sales return's row when it is still APPROVED, so a refund or a stock posting
   * of the return and a concurrent rejection cannot both commit. False only for a sales return
   * in another status; a reference that is no sales return passes.
   */
  holdApprovedReturn(returnId: string): Promise<boolean>;
  createRefund(input: Omit<Refund, "id">): Promise<Refund>;
  shiftPayments(shiftId: string): Promise<Payment[]>;
  shiftRefunds(shiftId: string): Promise<(Refund & { method: PaymentMethod })[]>;
}
export interface PaymentWork {
  payments: PaymentRepository;
  orders: OrderRepository;
  postReturnStock: (input: CustomerReturnStockInput) => Promise<void>;
}
export interface PaymentUnitOfWork {
  run<T>(work: (repos: PaymentWork) => Promise<T>): Promise<T>;
}
export interface PaymentTokens {
  issue(kind: "order" | "payment", id: string): string;
  valid(kind: "order" | "payment", id: string, token: string): boolean;
}
