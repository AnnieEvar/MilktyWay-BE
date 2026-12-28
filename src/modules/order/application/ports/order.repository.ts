/** Data access needed by the order use cases. Implemented with Prisma in infrastructure/. */
import type { ApprovedRecipe, CatalogData } from "../../../catalog/domain/catalog.js";
import type { DraftRepository } from "./draft.repository.js";
import type { RedemptionDraft } from "../../../promotion/application/promotion-pricing.js";
import type { PromotionPricingRepository } from "../../../promotion/application/ports/promotion.repository.js";
import type {
  CancelReason,
  CancelRequestStatus,
  MemberTier,
  OrderActorType,
  OrderPaymentStatus,
  OrderStatus,
  PaymentMethod,
  PaymentStatus,
  SalesChannel,
} from "../../domain/order.js";

export interface BranchRef {
  id: string;
  code: string;
  name: string;
  isActive: boolean;
  acceptsOnline: boolean;
  maxPendingOnline: number;
}
export interface TerminalRef {
  id: string;
  code: string;
  branchId: string;
  isActive: boolean;
}
export interface CustomerRef {
  id: string;
  phone: string;
  fullName: string | null;
  joinedAt: Date | null;
}

export interface OrderOptionRecord {
  id: string;
  optionValueId: string;
  optionGroupCode: string;
  code: string;
  name: string;
  quantity: number;
  unitPriceVnd: number;
  isDefaultApplied: boolean;
  sortOrder: number;
}
export interface OrderItemRecord {
  id: string;
  lineNo: number;
  variantId: string;
  productId: string;
  productCode: string;
  productName: string;
  productType: "DRINK" | "COMBO" | "FOOD";
  sku: string;
  sizeCode: "M" | "L" | "ONE";
  quantity: number;
  basePriceVnd: number;
  unitPriceVnd: number;
  lineTotalVnd: number;
  discountVnd: number;
  note: string;
  comboItems: unknown;
  options: OrderOptionRecord[];
}
export interface OrderEventRecord {
  fromStatus: OrderStatus | null;
  toStatus: OrderStatus;
  actorType: OrderActorType;
  actorId: string | null;
  reason: string | null;
  note: string;
  createdAt: Date;
}
export interface PaymentRecord {
  id: string;
  method: PaymentMethod;
  status: PaymentStatus;
  amountVnd: number;
  tenderedVnd: number | null;
  changeVnd: number | null;
  shiftId: string | null;
  createdAt: Date;
  completedAt: Date | null;
  voidedAt: Date | null;
}
export interface CancelRequestRecord {
  id: string;
  orderId: string;
  customerId: string;
  reason: string;
  status: CancelRequestStatus;
  createdAt: Date;
  reviewedById: string | null;
  reviewedAt: Date | null;
  reviewNote: string | null;
}
/** A promotion used by the order (module PM). */
export interface OrderPromotionRecord {
  code: string;
  name: string;
  discountType: RedemptionDraft["discountType"];
  discountVnd: number;
  status: "APPLIED" | "RELEASED";
}
export interface OrderRecord {
  id: string;
  code: string;
  queueNumber: number;
  branchId: string;
  branch: { id: string; code: string; name: string };
  channel: SalesChannel;
  status: OrderStatus;
  cancelReason: CancelReason | null;
  cancelNote: string | null;
  paymentMethod: PaymentMethod;
  paymentStatus: OrderPaymentStatus;
  customerId: string | null;
  customerName: string | null;
  customerPhone: string | null;
  memberTier: MemberTier | null;
  recipientName: string | null;
  recipientPhone: string | null;
  deliveryAddress: string | null;
  note: string;
  subtotalVnd: number;
  memberDiscountVnd: number;
  promotionDiscountVnd: number;
  shippingFeeVnd: number;
  /** M01: manual POS discount; percent, reason and author are null without one. */
  manualDiscountVnd: number;
  manualDiscountPercent: number | null;
  manualDiscountReason: string | null;
  manualDiscountById: string | null;
  totalVnd: number;
  terminalId: string | null;
  shiftId: string | null;
  createdById: string | null;
  requestHash: string;
  confirmDueAt: Date | null;
  paymentDueAt: Date | null;
  confirmedAt: Date | null;
  readyAt: Date | null;
  completedAt: Date | null;
  cancelledAt: Date | null;
  lockVersion: number;
  createdAt: Date;
  items: OrderItemRecord[];
  events: OrderEventRecord[];
  payments: PaymentRecord[];
  cancelRequests: CancelRequestRecord[];
  promotions: OrderPromotionRecord[];
}

export interface NewOrderItem extends Omit<OrderItemRecord, "id" | "options"> {
  options: Omit<OrderOptionRecord, "id">[];
}
export interface NewOrder {
  code: string;
  queueNumber: number;
  businessDate: string;
  branchId: string;
  channel: SalesChannel;
  status: OrderStatus;
  paymentMethod: PaymentMethod;
  paymentStatus: OrderPaymentStatus;
  customerId: string | null;
  customerName: string | null;
  customerPhone: string | null;
  memberTier: MemberTier | null;
  recipientName: string | null;
  recipientPhone: string | null;
  deliveryAddress: string | null;
  note: string;
  subtotalVnd: number;
  memberDiscountVnd: number;
  promotionDiscountVnd: number;
  shippingFeeVnd: number;
  manualDiscountVnd?: number;
  manualDiscountPercent?: number | null;
  manualDiscountReason?: string | null;
  manualDiscountById?: string | null;
  totalVnd: number;
  terminalId: string | null;
  shiftId: string | null;
  createdById: string | null;
  idempotencyKey: string;
  requestHash: string;
  confirmDueAt: Date | null;
  confirmedAt: Date | null;
  paymentDueAt?: Date | null;
  createdAt: Date;
  items: NewOrderItem[];
  /** The creation event; its target status is the order's initial status. */
  event: Omit<OrderEventRecord, "fromStatus" | "toStatus" | "createdAt">;
  payment: NewPayment | null;
  /** BR-P17: one redemption per applied promotion code. */
  promotions: RedemptionDraft[];
}
export interface NewPayment {
  method: PaymentMethod;
  amountVnd: number;
  tenderedVnd: number | null;
  changeVnd: number | null;
  shiftId: string | null;
  createdById: string | null;
  at: Date;
}

/** Fields a status transition may set alongside the new status. */
export interface TransitionPatch {
  status: OrderStatus;
  paymentStatus?: OrderPaymentStatus;
  confirmDueAt?: Date | null;
  paymentDueAt?: Date | null;
  cancelReason?: CancelReason;
  cancelNote?: string;
  confirmedAt?: Date;
  readyAt?: Date;
  completedAt?: Date;
  cancelledAt?: Date;
}

export interface OrderListFilter {
  /** null = every branch (ADMIN without a branch filter). */
  branchIds: string[] | null;
  statuses?: OrderStatus[] | undefined;
  channel?: SalesChannel | undefined;
  /** Preparation/delivery filter as statuses per channel kind (lifecycle.statusesForViews). */
  views?: { online: OrderStatus[]; inStore: OrderStatus[] } | undefined;
  shiftId?: string | undefined;
  paymentStatus?: OrderPaymentStatus | undefined;
  /** Inclusive `YYYY-MM-DD` Vietnam business dates. */
  from?: string | undefined;
  to?: string | undefined;
  q?: string | undefined;
  sort: "-createdAt" | "createdAt" | "-totalVnd";
  page: number;
  pageSize: number;
}
/** The filter part of the list (no sort or paging): shared with the report export. */
export type OrderListCriteria = Omit<OrderListFilter, "sort" | "page" | "pageSize">;
export interface OrderSummaryRecord {
  id: string;
  code: string;
  queueNumber: number;
  branch: { id: string; code: string; name: string };
  channel: SalesChannel;
  status: OrderStatus;
  paymentMethod: PaymentMethod;
  paymentStatus: OrderPaymentStatus;
  customerName: string | null;
  customerPhone: string | null;
  recipientName: string | null;
  totalVnd: number;
  promotionDiscountVnd: number;
  shiftId: string | null;
  itemCount: number;
  firstItemName: string | null;
  hasPendingCancelRequest: boolean;
  createdAt: Date;
}

export interface CancelRequestRef {
  id: string;
  orderId: string;
  branchId: string;
  status: CancelRequestStatus;
}
export interface CancelRequestSummaryRecord extends CancelRequestRecord {
  order: { id: string; code: string; status: OrderStatus; totalVnd: number; branchId: string };
}

/** FR-20 stock issue of a completed order (implemented by the inventory module). */
export interface OrderConsumptionInput {
  orderId: string;
  orderCode: string;
  branchId: string;
  /** Business date of the order (YYYY-MM-DD): lots expiring on or before it are skipped. */
  businessDate: string;
  actorId: string;
  /** Quantities in each item's base unit, at most 3 decimals. */
  requirements: { inventoryItemId: string; quantity: string }[];
}

export interface OrderConsumptionResult {
  issued: { inventoryItemId: string; lotId: string; quantity: string; unitCost: string }[];
  shortages: { inventoryItemId: string; missing: string }[];
  /** Σ quantity × unit cost of the issued lots, rounded to VND. */
  costVnd: number;
}

export interface OrderRepository extends PromotionPricingRepository, DraftRepository {
  findBranch(branchId: string): Promise<BranchRef | null>;
  findTerminal(terminalId: string): Promise<TerminalRef | null>;
  /** Ids of the shifts of a terminal that are still open. */
  openShiftIds(terminalId: string): Promise<string[]>;
  /**
   * POS-TERM-04: the open shifts of a terminal, row-locked until the transaction ends so a close
   * or handover request cannot slip in between the check and the sale.
   */
  lockOpenShifts(terminalId: string): Promise<{ id: string; handoverPending: boolean }[]>;
  /** Open cash shifts of every active terminal of a branch (COD collected by a manager). */
  openBranchShifts(branchId: string): Promise<{ id: string; terminalCode: string }[]>;
  /** Catalog data of a branch at a moment, read through the current transaction. */
  loadCatalog(branchId: string, at: Date): Promise<CatalogData>;
  /** APPROVED recipes of variants and option values (KDS measuring guide). */
  loadApprovedRecipes(input: { variantIds: string[]; optionValueIds: string[] }): Promise<{
    byVariant: Map<string, ApprovedRecipe>;
    byOptionValue: Map<string, ApprovedRecipe>;
  }>;
  findCustomerByPhone(phone: string): Promise<CustomerRef | null>;
  findCustomer(customerId: string): Promise<CustomerRef | null>;
  pointsBalance(customerId: string, now?: Date): Promise<number>;
  countByStatus(branchId: string, status: OrderStatus): Promise<number>;
  findIdempotency(key: string): Promise<{ id: string; requestHash: string } | null>;
  /** Next number of (branch, Vietnam date), allocated atomically. */
  nextSequence(branchId: string, businessDate: string): Promise<number>;
  createOrder(order: NewOrder): Promise<string>;
  findOrder(orderId: string): Promise<OrderRecord | null>;
  findOrderIdByCode(code: string): Promise<string | null>;
  listOrders(filter: OrderListFilter): Promise<{ items: OrderSummaryRecord[]; total: number }>;
  /** M04: sums of the COMPLETED orders matching the list filter (every page). */
  orderListTotals(filter: OrderListCriteria): Promise<{
    completedCount: number;
    grossVnd: number;
    discountVnd: number;
    refundedVnd: number;
    actualCogsVnd: number;
    costedGrossVnd: number;
  }>;
  customerOrders(input: {
    customerId: string;
    phone: string;
    statuses: OrderStatus[];
    page: number;
    pageSize: number;
  }): Promise<{ items: OrderSummaryRecord[]; total: number }>;
  customerOrderCounts(input: {
    customerId: string;
    phone: string;
  }): Promise<Partial<Record<OrderStatus, number>>>;
  kitchenQueue(branchId: string): Promise<OrderRecord[]>;
  statusCounts(branchIds: string[] | null): Promise<Partial<Record<OrderStatus, number>>>;
  pendingCancelRequestCount(branchIds: string[] | null): Promise<number>;
  /** Conditional update: applies only while the order is still in `from`; false otherwise. */
  transition(orderId: string, from: OrderStatus, patch: TransitionPatch): Promise<boolean>;
  addEvent(
    orderId: string,
    event: Omit<OrderEventRecord, "createdAt"> & { at: Date },
  ): Promise<void>;
  addPayment(orderId: string, payment: NewPayment): Promise<void>;
  earnPoints(input: {
    customerId: string;
    orderId: string;
    points: number;
    /** Stored on the order so later partial refunds use the same rate. */
    spendPerPointVnd: number;
    expiresAt?: Date;
    at?: Date;
  }): Promise<void>;
  revokeEarnedPoints(orderId: string, at: Date): Promise<void>;
  /** FR-20: issue the ingredients of a completed order from its branch stock (FEFO). */
  consumeStock(input: OrderConsumptionInput): Promise<OrderConsumptionResult>;
  /** Real cost of goods of a completed order, when every ingredient was issued. */
  setCostOfGoods(orderId: string, costVnd: number): Promise<void>;
  cancelPendingPayments(orderId: string, at: Date): Promise<void>;
  /** Pending cancel requests of an order become REJECTED with a system note. */
  closePendingCancelRequests(orderId: string, note: string, at: Date): Promise<void>;
  /** Whether a cash shift is still open (BR-13). */
  shiftIsOpen(shiftId: string): Promise<boolean>;
  /** Succeeded payments of an order become VOIDED. */
  voidPayments(orderId: string, input: { at: Date; voidedById: string | null }): Promise<void>;
  createCancelRequest(input: {
    orderId: string;
    customerId: string;
    reason: string;
    at: Date;
  }): Promise<string>;
  findCancelRequest(requestId: string): Promise<CancelRequestRef | null>;
  /** Conditional review: applies only while the request is PENDING; false otherwise. */
  reviewCancelRequest(
    requestId: string,
    input: {
      status: "APPROVED" | "REJECTED";
      reviewedById: string;
      at: Date;
      note: string;
    },
  ): Promise<boolean>;
  listCancelRequests(filter: {
    branchIds: string[] | null;
    status: CancelRequestStatus;
    page: number;
    pageSize: number;
  }): Promise<{ items: CancelRequestSummaryRecord[]; total: number }>;
  /** Ids of online orders still waiting for confirmation after their deadline (BR-16). */
  expiredConfirmations(now: Date, limit: number): Promise<string[]>;
  audit(entry: {
    actorId: string;
    targetId: string;
    action: string;
    reason: string;
    details: Record<string, unknown>;
  }): Promise<void>;
}

export interface OrderUnitOfWork {
  /** Runs `work` in one serializable transaction (retried on serialization failures). */
  run<T>(work: (repository: OrderRepository) => Promise<T>): Promise<T>;
}
