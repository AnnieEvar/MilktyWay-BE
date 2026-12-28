/** Data access of RET-01..06. Implemented with Prisma in infrastructure/. */
import type { LineUse, ReturnDisposition, ReturnMode, ReturnStatus } from "../../domain/returns.js";

export type { LineUse };

export interface ReturnStockItem {
  lotId: string;
  quantity: string;
}

/** One part of the refund of an approved return, reserved on that payment. */
export interface RefundPlanPart {
  paymentId: string;
  method: string;
  amountVnd: number;
}

/** A priced replacement line of an exchange (options include the defaults applied). */
export interface ReplacementLine {
  variantId: string;
  sku: string;
  productName: string;
  quantity: number;
  options: { optionValueId: string; code: string; quantity: number; isDefaultApplied: boolean }[];
  unitPriceVnd: number;
  lineTotalVnd: number;
  /** Free text of the line (e.g. "ít ngọt"), kept on the return; not part of the match. */
  note?: string | null;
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
  /**
   * Successful payments, oldest first. `refundableVnd` = amount − refunded − money reserved by
   * other APPROVED returns (the return given to `lockOrder` excluded).
   */
  payments: { id: string; method: string; amountVnd: number; refundableVnd: number }[];
}

/** A lot issued to the order (USE movement), with what may still go back to it. */
export interface RestockableLot {
  lotId: string;
  lotCode: string;
  inventoryItemId: string;
  itemCode: string;
  itemName: string;
  unitCode: string;
  issuedQuantity: string;
  returnedQuantity: string;
  heldQuantity: string;
  maxQuantity: string;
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
  refundPlan: RefundPlanPart[];
  replacementLines: ReplacementLine[];
  replacementSubtotalVnd: number | null;
  replacementTotalVnd: number | null;
  replacementOrder: { id: string; code: string } | null;
  requestedBy: { id: string; name: string };
  decidedBy: { id: string; name: string } | null;
  decidedAt: Date | null;
  decisionNote: string | null;
  completedBy: { id: string; name: string } | null;
  completedAt: Date | null;
  /**
   * Refunds of this return: by return reference (`referenced`, one per payment), or recorded
   * before references existed (refund_ids, key sales-return:<return>:<payment>).
   */
  refunds: {
    id: string;
    paymentId: string;
    amountVnd: number;
    createdAt: Date;
    referenced: boolean;
  }[];
  lines: (NewReturnLine & {
    id: string;
    lineNo: number;
    productName: string;
    sku: string;
    orderedQuantity: number;
  })[];
  requestHash: string | null;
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

export interface ReplacementOrder {
  id: string;
  branchId: string;
  status: string;
  paymentStatus: string;
  subtotalVnd: number;
  linked: boolean;
  items: {
    variantId: string;
    quantity: number;
    options: {
      optionValueId: string;
      quantity: number;
      isDefaultApplied: boolean;
      unitPriceVnd: number;
    }[];
  }[];
}

export interface ReturnRepository {
  lockOrder(orderId: string, exceptReturnId?: string): Promise<ReturnOrder | null>;
  lineUse(orderId: string, excludeReturnId?: string): Promise<Map<string, LineUse>>;
  restockableLots(orderId: string, excludeReturnId?: string): Promise<RestockableLot[]>;
  nextSequence(branchId: string): Promise<number>;
  findByKey(requestedById: string, key: string): Promise<ReturnRecord | null>;
  create(input: {
    id: string;
    code: string;
    orderId: string;
    branchId: string;
    mode: ReturnMode;
    reason: string;
    refundVnd: number;
    replacementLines: ReplacementLine[];
    replacementSubtotalVnd: number | null;
    replacementTotalVnd: number | null;
    requestedById: string;
    idempotencyKey: string | null;
    requestHash: string | null;
    lines: NewReturnLine[];
  }): Promise<void>;
  find(id: string): Promise<ReturnRecord | null>;
  list(filter: ReturnFilter): Promise<{ items: ReturnRecord[]; total: number }>;
  /** Conditional on lock_version and status; false when either moved. Bumps lock_version. */
  update(
    id: string,
    guard: { lockVersion: number; status: ReturnStatus },
    patch: {
      status?: ReturnStatus;
      refundPlan?: RefundPlanPart[];
      decidedById?: string;
      decidedAt?: Date;
      decisionNote?: string | null;
      completedById?: string;
      completedAt?: Date;
      refundIds?: string[];
      replacementOrderId?: string | null;
    },
  ): Promise<boolean>;
  /** The open shift a cash refund would use, if it exists. */
  shift(id: string): Promise<{ id: string; branchId: string; closedAt: Date | null } | null>;
  replacementOrder(orderId: string, returnId: string): Promise<ReplacementOrder | null>;
  /** Whether the return's stock was posted back (one posting per return). */
  stockPosted(returnId: string): Promise<boolean>;
  /**
   * Brings the order's points to what its net paid amount earns at the order's own earn rate
   * (none once fully refunded), with one ADJUST row per order; no-op without earned points.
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
