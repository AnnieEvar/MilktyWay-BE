/** Data access of RET-01..06. Implemented with Prisma in infrastructure/. */
import type { ReturnDisposition, ReturnMode, ReturnStatus } from "../../domain/returns.js";

export interface ReturnStockItem {
  lotId: string;
  quantity: string;
}

/** The order as a return sees it; locked for the transaction by `lockOrder`. */
export interface ReturnOrder {
  id: string;
  code: string;
  branchId: string;
  branchCode: string;
  status: string;
  paymentStatus: string;
  totalVnd: number;
  customerId: string | null;
  items: {
    id: string;
    lineNo: number;
    productName: string;
    sku: string;
    quantity: number;
    lineTotalVnd: number;
    discountVnd: number;
  }[];
  /** Successful payments, oldest first, with what each can still refund. */
  payments: { id: string; method: string; amountVnd: number; refundableVnd: number }[];
}

export interface NewReturnLine {
  orderItemId: string;
  quantity: number;
  amountVnd: number;
  disposition: ReturnDisposition;
  stockItems: ReturnStockItem[];
}

export interface ReturnRecord {
  id: string;
  code: string;
  orderId: string;
  orderCode: string;
  branch: { id: string; code: string; name: string };
  status: ReturnStatus;
  mode: ReturnMode;
  reason: string;
  refundVnd: number;
  replacementLines: unknown;
  replacementTotalVnd: number | null;
  replacementOrder: { id: string; code: string } | null;
  requestedBy: { id: string; name: string };
  decidedBy: { id: string; name: string } | null;
  decidedAt: Date | null;
  decisionNote: string | null;
  completedBy: { id: string; name: string } | null;
  completedAt: Date | null;
  refunds: { id: string; paymentId: string; amountVnd: number; createdAt: Date }[];
  lines: (NewReturnLine & {
    id: string;
    lineNo: number;
    productName: string;
    sku: string;
    orderedQuantity: number;
  })[];
  lockVersion: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface ReturnFilter {
  branchIds: string[] | null;
  orderId?: string | undefined;
  status?: ReturnStatus | undefined;
  from?: string | undefined;
  to?: string | undefined;
  q?: string | undefined;
  page: number;
  pageSize: number;
}

export interface ReturnRepository {
  lockOrder(orderId: string): Promise<ReturnOrder | null>;
  /** Quantities of each order line in COMPLETED (returned) and PENDING/APPROVED (held) returns. */
  takenQuantities(
    orderId: string,
    excludeReturnId?: string,
  ): Promise<Map<string, { returned: number; held: number }>>;
  nextSequence(branchId: string): Promise<number>;
  create(input: {
    id: string;
    code: string;
    orderId: string;
    branchId: string;
    mode: ReturnMode;
    reason: string;
    refundVnd: number;
    replacementLines: unknown;
    replacementTotalVnd: number | null;
    requestedById: string;
    lines: NewReturnLine[];
  }): Promise<void>;
  find(id: string): Promise<ReturnRecord | null>;
  list(filter: ReturnFilter): Promise<{ items: ReturnRecord[]; total: number }>;
  /** Conditional on lock_version and status; false when either moved. Bumps lock_version. */
  update(
    id: string,
    guard: { lockVersion: number; status: ReturnStatus },
    patch: {
      status: ReturnStatus;
      decidedById?: string;
      decidedAt?: Date;
      decisionNote?: string | null;
      completedById?: string;
      completedAt?: Date;
      refundIds?: string[];
      replacementOrderId?: string | null;
    },
  ): Promise<boolean>;
  /** A replacement sale: same branch, not cancelled, not linked to another return. */
  replacementOrder(
    orderId: string,
    returnId: string,
  ): Promise<{ id: string; branchId: string; status: string; linked: boolean } | null>;
  /**
   * Brings the order's points to what its net paid amount earns (none once fully refunded),
   * with an ADJUST row; no-op without earned points.
   */
  settlePoints(orderId: string, note: string, at: Date): Promise<void>;
  audit(entry: {
    actorId: string;
    targetId: string;
    branchId: string;
    action: string;
    reason: string;
    details: Record<string, unknown>;
  }): Promise<void>;
}

export interface ReturnUnitOfWork {
  run<T>(work: (repo: ReturnRepository) => Promise<T>): Promise<T>;
}
