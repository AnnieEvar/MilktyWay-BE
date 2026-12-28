/** Data access of the report use cases. Implemented with Prisma in infrastructure/. */
import type { OrderListCriteria } from "../../../order/application/ports/order.repository.js";
import type { RawSales } from "../../domain/metrics.js";
import type { DateRange, TimeGroup } from "../../domain/period.js";
import type { ExpenseCategory, PlCell } from "../../domain/profit-loss.js";
import type { ExpenseStatus } from "../../domain/expense.js";

export type SalesChannel = "COUNTER" | "TAKEAWAY" | "ONLINE";

export interface Ref {
  id: string;
  code: string;
  name: string;
}

export interface SalesFilter extends DateRange {
  /** null = every branch. */
  branchIds: string[] | null;
  channel?: SalesChannel | undefined;
}

export type SalesGroup = TimeGroup | "branch" | "channel" | "shift" | "none";

export interface SalesRow extends RawSales {
  /** Bucket key; a week arrives as its Monday (period.bucketKey). */
  key: string;
  /** Set when split by branch. */
  branchId: string | null;
}

export interface ProductRow {
  key: string;
  productId: string;
  productCode: string;
  productName: string;
  variantId: string;
  sku: string;
  sizeCode: string;
  categoryId: string;
  quantity: number;
  orderCount: number;
  gross: number;
  discount: number;
  /** Share of the orders' refunds, split by line value and capped at the item value. */
  refunded: number;
}

export interface PromotionUsageRow {
  promotionId: string;
  uses: number;
  discount: number;
  ordersGross: number;
  /** Refunds of the orders that used the code (by the order's business date). */
  refunded: number;
}

export interface PromotionInfo {
  id: string;
  code: string;
  name: string;
  discountType: "PERCENT" | "FIXED" | "BUY_X_GET_Y";
  startsOn: string;
  endsOn: string;
  branchMode: "ALL" | "INCLUDE" | "EXCLUDE";
  branches: Ref[];
  budgetVnd: number;
  budgetUsedVnd: number;
}

export interface MemberActivityRow {
  customerId: string;
  name: string | null;
  phone: string;
  orderCount: number;
  netSales: number;
  lastOrderAt: Date;
  favoriteBranchId: string;
  orderDates: string[];
  firstOrderDate: string;
  points: number;
}

export interface ExpenseRecord {
  id: string;
  code: string;
  branch: Ref;
  category: ExpenseCategory;
  amountVnd: number;
  expenseDate: string;
  description: string;
  attachmentName: string | null;
  attachment: ExpenseAttachment | null;
  status: ExpenseStatus;
  createdById: string;
  reviewedById: string | null;
  reviewedAt: Date | null;
  reviewNote: string | null;
  voidedById: string | null;
  voidedAt: Date | null;
  voidReason: string | null;
  lockVersion: number;
  createdAt: Date;
  updatedAt: Date;
}

/** M06: the private file (purpose EXPENSE) linked to a voucher. */
export interface ExpenseAttachment {
  fileId: string;
  name: string;
  contentType: string;
  sizeBytes: number;
}

export interface ExpenseFilter {
  branchIds: string[] | null;
  category?: ExpenseCategory | undefined;
  status?: ExpenseStatus | undefined;
  from?: string | undefined;
  to?: string | undefined;
  q?: string | undefined;
}

export interface ExpensePatch {
  category?: ExpenseCategory;
  amountVnd?: number;
  expenseDate?: string;
  description?: string;
  attachmentName?: string | null;
  attachmentFileId?: string | null;
  status?: ExpenseStatus;
  reviewedById?: string;
  reviewedAt?: Date;
  reviewNote?: string | null;
  voidedById?: string;
  voidedAt?: Date;
  voidReason?: string;
}

/** One row of the order CSV export. */
export interface OrderExportRow {
  code: string;
  businessDate: string;
  createdAt: Date;
  branchCode: string;
  channel: SalesChannel;
  status: string;
  paymentStatus: string;
  customerName: string | null;
  itemCount: number;
  subtotalVnd: number;
  memberDiscountVnd: number;
  promotionDiscountVnd: number;
  /** M01 */
  manualDiscountVnd: number;
  shippingFeeVnd: number;
  totalVnd: number;
  promotionCodes: string[];
  shift: { terminalCode: string; openedAt: Date } | null;
}

export interface ReportRepository {
  branches(ids: string[] | null): Promise<(Ref & { isActive: boolean })[]>;
  activeBranchCount(): Promise<number>;
  // --- Sales -----------------------------------------------------------------
  sales(filter: SalesFilter, group: SalesGroup, splitByBranch: boolean): Promise<SalesRow[]>;
  cancelReasons(
    filter: SalesFilter,
  ): Promise<{ reason: string; count: number; valueVnd: number }[]>;
  openCount(filter: SalesFilter): Promise<number>;
  shifts(ids: string[]): Promise<
    {
      id: string;
      terminalCode: string;
      branchCode: string;
      openedAt: Date;
      closedAt: Date | null;
    }[]
  >;
  products(
    filter: SalesFilter,
    group: "variant" | "product" | "category",
    categoryId: string | undefined,
  ): Promise<ProductRow[]>;
  categories(ids: string[]): Promise<Ref[]>;
  // --- Promotions --------------------------------------------------------------
  promotionUsage(filter: SalesFilter): Promise<PromotionUsageRow[]>;
  pendingPromotionUses(filter: SalesFilter): Promise<Map<string, number>>;
  promotions(ids: string[]): Promise<PromotionInfo[]>;
  // --- Members -----------------------------------------------------------------
  memberActivity(filter: SalesFilter): Promise<MemberActivityRow[]>;
  guestSales(filter: SalesFilter): Promise<{ orderCount: number; netSales: number }>;
  /** Points balance of every member who joined by `to` (Vietnam date). */
  memberPoints(to: string): Promise<number[]>;
  newMembers(range: DateRange): Promise<number>;
  // --- Profit and loss ------------------------------------------------------------
  plCells(months: string[], branchIds: string[] | null): Promise<PlCell[]>;
  // --- Expenses ------------------------------------------------------------------
  listExpenses(
    filter: ExpenseFilter,
    page: { page: number; pageSize: number } | null,
  ): Promise<{ items: ExpenseRecord[]; total: number }>;
  /**
   * Totals of the filter. `count`/`byStatus` count every voucher; `totalVnd`/`byCategory` sum
   * APPROVED vouchers only (the spending P&L uses); `amountByStatus` sums each status.
   */
  expenseSummary(filter: ExpenseFilter): Promise<{
    count: number;
    totalVnd: number;
    pendingTotalVnd: number;
    byCategory: Record<ExpenseCategory, number>;
    byStatus: Record<ExpenseStatus, number>;
    amountByStatus: Record<ExpenseStatus, number>;
  }>;
  findExpense(id: string): Promise<ExpenseRecord | null>;
  /**
   * M06: locks a READY `EXPENSE` file uploaded by `ownerId` and not linked to another voucher
   * (422 FILE_ATTACHMENT_INVALID otherwise), returning its name.
   */
  claimExpenseFile(fileId: string, ownerId: string, expenseId?: string): Promise<{ name: string }>;
  nextExpenseSequence(branchId: string): Promise<number>;
  createExpense(input: {
    code: string;
    branchId: string;
    category: ExpenseCategory;
    amountVnd: number;
    expenseDate: string;
    description: string;
    attachmentName: string | null;
    attachmentFileId: string | null;
    status: ExpenseStatus;
    createdById: string;
    reviewedById: string | null;
    reviewedAt: Date | null;
  }): Promise<string>;
  /** Conditional on lock_version and status; false when either moved. Bumps lock_version. */
  updateExpense(
    id: string,
    guard: { lockVersion: number; status: ExpenseStatus },
    patch: ExpensePatch,
  ): Promise<boolean>;
  deleteExpense(
    id: string,
    guard: { lockVersion: number; status: ExpenseStatus },
  ): Promise<boolean>;
  userNames(ids: string[]): Promise<Map<string, string>>;
  // --- Export ----------------------------------------------------------------------
  countOrders(criteria: OrderListCriteria): Promise<number>;
  exportOrders(criteria: OrderListCriteria, batchSize: number): AsyncGenerator<OrderExportRow[]>;
  audit(entry: {
    actorId: string;
    targetId: string;
    action: string;
    reason: string;
    details: Record<string, unknown>;
  }): Promise<void>;
}

export interface ReportUnitOfWork {
  run<T>(work: (repository: ReportRepository) => Promise<T>): Promise<T>;
}
