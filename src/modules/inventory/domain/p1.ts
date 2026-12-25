import { z } from "zod";
import { AppError } from "../../../shared/application/errors.js";
import { decimal, scaled, type StockScope } from "./stock.js";
import { guardSchema, type Purchase, type Page } from "./workflows.js";

const id = z.uuid();
const reason = z.string().trim().normalize("NFC").min(1).max(2000);
const quantity = z
  .string()
  .regex(/^(?:0|[1-9]\d{0,8})(?:\.\d{1,3})?$/)
  .refine((value) => scaled(value, 3) > 0n, "Must be positive.");
export const shortageCreate = z
  .object({
    clientRequestId: id,
    branchId: id.nullable().default(null),
    warehouseId: id.nullable().default(null),
    inventoryItemId: id.nullable().default(null),
    productId: id.nullable().default(null),
    quantityNeeded: quantity.nullable().default(null),
    reason,
    priority: z.enum(["NORMAL", "URGENT"]).default("NORMAL"),
  })
  .strict()
  .refine(
    (input) => (input.branchId !== null) !== (input.warehouseId !== null),
    "Choose a branch or warehouse.",
  )
  .refine(
    (input) => (input.inventoryItemId !== null) !== (input.productId !== null),
    "Choose an inventory item or product.",
  )
  .refine(
    (input) => input.quantityNeeded === null || input.inventoryItemId !== null,
    "Quantity needs an inventory item with a base unit.",
  );
export const shortageUpdate = guardSchema.extend({
  status: z.enum(["ACKNOWLEDGED", "RESOLVED", "REJECTED"]),
  resolution: reason,
});
export const shortageQuery = z
  .object({
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(20),
    branchId: id.optional(),
    warehouseId: id.optional(),
    status: z.enum(["OPEN", "ACKNOWLEDGED", "RESOLVED", "REJECTED"]).optional(),
  })
  .strict();
export const supplierReturnCreate = z
  .object({
    code: z.string().trim().toUpperCase().min(1).max(80),
    purchaseOrderId: id,
    settlement: z.enum(["REPLACEMENT", "CREDIT", "RETURN_ONLY"]),
    reason,
    lines: z
      .array(z.object({ receiptLineId: id, quantity }).strict())
      .min(1)
      .max(100),
  })
  .strict()
  .refine(
    (input) => new Set(input.lines.map((line) => line.receiptLineId)).size === input.lines.length,
    "Duplicate receipt lines.",
  );
export const supplierRefundCreate = guardSchema.extend({
  code: z.string().trim().toUpperCase().min(1).max(80),
  amount: z
    .string()
    .regex(/^(?:0|[1-9]\d{0,11})(?:\.\d{1,2})?$/)
    .refine((value) => scaled(value, 2) > 0n, "Must be positive."),
  reason,
});
export const p1Query = z
  .object({
    page: z.coerce.number().int().min(1).max(100_000).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(20),
    warehouseId: id.optional(),
    supplierId: id.optional(),
    purchaseOrderId: id.optional(),
    inventoryItemId: id.optional(),
    status: z.enum(["DRAFT", "CONFIRMED", "CANCELLED"]).optional(),
  })
  .strict();
export const reportQuery = p1Query
  .omit({ status: true })
  .extend({ dateFrom: z.iso.date(), dateTo: z.iso.date() });
export type ShortageInput = z.infer<typeof shortageCreate>;
export type Shortage = ShortageInput & {
  id: string;
  status: string;
  resolution: string;
  reportedBy: string;
  handledBy: string | null;
  createdAt: Date;
  updatedAt: Date;
  lockVersion: number;
};
export interface ShortageScope {
  branchIds: string[] | null;
  warehouseIds: string[] | null;
}
export type ReturnInput = z.infer<typeof supplierReturnCreate>;
export interface SupplierReturn {
  id: string;
  code: string;
  purchaseOrderId: string;
  warehouseId: string;
  settlement: string;
  reason: string;
  status: string;
  creditVnd: string;
  createdBy: string;
  confirmedBy: string | null;
  createdAt: Date;
  confirmedAt: Date | null;
  lockVersion: number;
  lines: Array<{
    id: string;
    receiptLineId: string;
    lotId: string;
    quantity: string;
    creditVnd: string;
  }>;
}
export interface ReturnSource {
  id: string;
  lotId: string | null;
  purchaseOrderId: string | null;
  purchaseLineId: string | null;
  quantity: string;
  qualityAtReceipt: "PASS" | "QUARANTINE" | null;
  returnedQuantity: string;
}
export interface SupplierRefund {
  id: string;
  code: string;
  purchaseOrderId: string;
  amount: string;
  reason: string;
  recordedBy: string;
  createdAt: Date;
}
export type P1Query = z.infer<typeof p1Query>;
export type ReportQuery = z.infer<typeof reportQuery>;
export const stockPeriodQuery = reportQuery
  .omit({ supplierId: true, purchaseOrderId: true })
  .extend({
    lotId: id.optional(),
    groupBy: z.enum(["ITEM", "LOT"]).default("ITEM"),
  });
export interface PeriodRow {
  lotId?: string | null;
  lotCode?: string | null;
  warehouseName?: string;
  warehouseId: string;
  inventoryItemId: string;
  code: string;
  name: string;
  baseUnit: string;
  opening: string;
  received: string;
  produced: string;
  transferIn: string;
  transferOut: string;
  used: string;
  wasted: string;
  returned: string;
  adjustment: string;
  closing: string;
  closingValueVnd: string;
}
export interface ReceiptReportRow {
  receiptId: string;
  code: string;
  receivedAt: Date;
  warehouseId: string;
  purchaseOrderId: string | null;
  supplierId: string | null;
  receivedLines: number;
  passedLines: number;
  quarantinedLines: number;
  unassessedLines: number;
  receivedValueVnd: string;
}
export interface SupplierScorecard {
  supplierId: string;
  code: string;
  name: string;
  category: string;
  foodSafetyStandard: string;
  deliveryCount: number;
  inspectedLines: number;
  unassessedLines: number;
  onTimeRate: number | null;
  qualityPassRate: number | null;
  averageLeadTimeDays: number | null;
  score: number | null;
  tier: string | null;
}
export interface P1Repository {
  shortageReferences(input: ShortageInput): Promise<boolean>;
  findShortageByRequest(id: string): Promise<Shortage | null>;
  createShortage(input: ShortageInput, actorId: string): Promise<Shortage>;
  listShortages(
    scope: ShortageScope,
    input: z.infer<typeof shortageQuery>,
  ): Promise<Page<Shortage>>;
  findShortage(id: string, scope: ShortageScope): Promise<Shortage | null>;
  updateShortage(
    id: string,
    input: z.infer<typeof shortageUpdate>,
    actorId: string,
  ): Promise<Shortage>;
  findReturnSource(id: string): Promise<ReturnSource | null>;
  createSupplierReturn(
    input: ReturnInput & { warehouseId: string; createdBy: string; lots: Record<string, string> },
  ): Promise<SupplierReturn>;
  findSupplierReturn(id: string, scope: StockScope): Promise<SupplierReturn | null>;
  listSupplierReturns(scope: StockScope, input: P1Query): Promise<Page<SupplierReturn>>;
  updateSupplierReturn(
    id: string,
    version: number,
    status: "CONFIRMED" | "CANCELLED",
    actorId: string,
    credits: Record<string, string>,
    now: Date,
  ): Promise<SupplierReturn>;
  creditPurchaseLine(id: string, quantity: string, amount: string): Promise<void>;
  reopenPurchaseLine(id: string, quantity: string): Promise<void>;
  purchaseLineCredits(
    orderId: string,
  ): Promise<Array<{ id: string; creditedQuantity: string; creditedVnd: string }>>;
  updatePurchaseFinancials(
    id: string,
    version: number,
    creditVnd: string,
    refundedVnd: string,
  ): Promise<void>;
  createSupplierRefund(
    orderId: string,
    input: z.infer<typeof supplierRefundCreate>,
    actorId: string,
  ): Promise<SupplierRefund>;
  listSupplierRefunds(orderId: string): Promise<SupplierRefund[]>;
  inventoryPeriodReport(
    scope: StockScope,
    input: ReportQuery & { lotId?: string | undefined; groupBy?: "ITEM" | "LOT" },
  ): Promise<Page<PeriodRow>>;
  receiptsReport(scope: StockScope, input: ReportQuery): Promise<Page<ReceiptReportRow>>;
  supplierScorecards(scope: StockScope, input: ReportQuery): Promise<Page<SupplierScorecard>>;
}

export function purchaseBalance(order: {
  total: string;
  paid: string;
  creditVnd: string;
  refundedVnd: string;
}) {
  const netTotal = scaled(order.total, 2) - scaled(order.creditVnd, 2);
  const netPaid = scaled(order.paid, 2) - scaled(order.refundedVnd, 2);
  return {
    netTotalVnd: decimal(netTotal, 2),
    netPaidVnd: decimal(netPaid, 2),
    debtVnd: decimal(netTotal > netPaid ? netTotal - netPaid : 0n, 2),
    refundDueVnd: decimal(netPaid > netTotal ? netPaid - netTotal : 0n, 2),
  };
}

// Allocate merchandise after discount plus tax; freight remains payable. Largest
// remainders make full-order returns exact to the cent across multiple lines.
export function lineCreditAllocations(order: Purchase): Map<string, bigint> {
  const total = scaled(order.subtotal, 2) - scaled(order.discount, 2) + scaled(order.tax, 2);
  const weights = order.lines.map((line) => ({
    id: line.id,
    weight: scaled(line.orderedQuantity, 3) * scaled(line.unitPrice, 6),
  }));
  const sum = weights.reduce((value, row) => value + row.weight, 0n);
  if (!sum) return new Map(weights.map((row) => [row.id, 0n]));
  const rows = weights.map((row) => ({
    ...row,
    amount: (total * row.weight) / sum,
    remainder: (total * row.weight) % sum,
  }));
  let remaining = total - rows.reduce((value, row) => value + row.amount, 0n);
  rows.sort((a, b) =>
    a.remainder === b.remainder ? a.id.localeCompare(b.id) : a.remainder > b.remainder ? -1 : 1,
  );
  for (const row of rows) {
    if (remaining <= 0n) break;
    row.amount += 1n;
    remaining -= 1n;
  }
  return new Map(rows.map((row) => [row.id, row.amount]));
}

export function reportBounds(input: ReportQuery) {
  const start = new Date(`${input.dateFrom}T00:00:00+07:00`);
  const end = new Date(new Date(`${input.dateTo}T00:00:00+07:00`).getTime() + 86_400_000);
  if (start >= end || end.getTime() - start.getTime() > 366 * 86_400_000)
    throw new AppError(422, "IN_REPORT_RANGE_INVALID", "Khoảng báo cáo không hợp lệ.");
  return { start, end };
}

export function supplierGrade(
  onTimeRate: number | null,
  qualityPassRate: number | null,
  unassessedLines: number,
) {
  const score =
    onTimeRate === null || qualityPassRate === null || unassessedLines > 0
      ? null
      : Math.round((onTimeRate * 0.3 + qualityPassRate * 0.7) * 100) / 100;
  return {
    score,
    tier: score === null ? null : score >= 95 ? "A+" : score >= 85 ? "A" : score >= 70 ? "B" : "C",
  };
}
