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
  currentTerminal: boolean;
  handoverPending: boolean;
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
  createRefund(input: Omit<Refund, "id">): Promise<Refund>;
  shiftPayments(shiftId: string): Promise<Payment[]>;
  shiftRefunds(shiftId: string): Promise<(Refund & { method: PaymentMethod })[]>;
}
export interface SalesReturnRecord {
  id: string;
  idempotencyKey: string | null;
  requestHash: string | null;
  createdBy?: { id: string; fullName: string; employeeCode: string };
  decidedBy?: { id: string; fullName: string; employeeCode: string } | null;
  completedBy?: { id: string; fullName: string; employeeCode: string } | null;
  orderId: string;
  mode: string;
  reason: string;
  status: string;
  lines: unknown;
  replacementLines: unknown;
  returnValueVnd: number;
  replacementValueVnd: number;
  createdById: string;
  createdAt: Date;
  decidedById: string | null;
  decisionReason: string | null;
  decidedAt: Date | null;
  completedById: string | null;
  completedAt: Date | null;
  refundIds: string[];
  replacementOrderId: string | null;
  lockVersion: number;
}

type NewReturn = Pick<
  SalesReturnRecord,
  "orderId" | "mode" | "reason" | "returnValueVnd" | "replacementValueVnd" | "createdById"
> & {
  idempotencyKey: string;
  requestHash: string;
  lines: { orderItemId: string; quantity: number; disposition: string; amountVnd: number }[];
  replacementLines: {
    variantId: string;
    quantity: number;
    note: string;
    options: { optionValueId: string; quantity?: number }[];
  }[];
};
export interface ReturnFilter {
  branchIds: string[] | null;
  orderCode?: string | undefined;
  id?: string | undefined;
  orderId?: string | undefined;
  status?: string | undefined;
  from?: string | undefined;
  to?: string | undefined;
}
export interface ReturnRepository {
  byKey(key: string): Promise<SalesReturnRecord | null>;
  audit(input: {
    actorId: string;
    targetId: string;
    branchId: string;
    action: string;
    reason: string;
    details: Record<string, unknown>;
  }): Promise<void>;
  history(id: string): Promise<
    {
      id: string;
      action: string;
      reason: string;
      actorId: string;
      createdAt: Date;
      details: unknown;
    }[]
  >;
  active(orderId: string, excludeId?: string): Promise<SalesReturnRecord[]>;
  find(id: string): Promise<SalesReturnRecord | null>;
  create(data: NewReturn): Promise<SalesReturnRecord>;
  list(
    filter: ReturnFilter,
    page: number,
    pageSize: number,
  ): Promise<{
    data: SalesReturnRecord[];
    meta: { page: number; pageSize: number; total: number };
  }>;
  update(
    id: string,
    lockVersion: number,
    data: Partial<
      Pick<
        SalesReturnRecord,
        | "status"
        | "decidedById"
        | "decisionReason"
        | "decidedAt"
        | "completedById"
        | "completedAt"
        | "refundIds"
        | "replacementOrderId"
      >
    >,
  ): Promise<SalesReturnRecord>;
}
export interface PaymentWork {
  returns: ReturnRepository;
  payments: PaymentRepository;
  orders: OrderRepository;
  stockLotItems(ids: string[]): Promise<{ id: string; inventoryItemId: string }[]>;
  returnMovements(id: string): Promise<{ id: string; lotId: string; quantity: string }[]>;
  postReturnStock: (input: CustomerReturnStockInput) => Promise<void>;
}
export interface PaymentUnitOfWork {
  run<T>(work: (repos: PaymentWork) => Promise<T>): Promise<T>;
}
export interface PaymentTokens {
  issue(kind: "order" | "payment", id: string): string;
  valid(kind: "order" | "payment", id: string, token: string): boolean;
}
