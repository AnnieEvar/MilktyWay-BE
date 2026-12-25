import { AppError } from "../../../shared/application/errors.js";
import type { Dimension } from "./inventory.js";

export interface StockScope {
  warehouseIds: string[] | null;
}
export interface StockWarehouse {
  id: string;
  code: string;
  name: string;
  branchId: string | null;
  kind: "CENTRAL" | "KITCHEN" | "COUNTER";
  isActive: boolean;
}
export interface StockPage {
  page: number;
  pageSize: number;
}
export interface StockQuery extends StockPage {
  warehouseId?: string | undefined;
  inventoryItemId?: string | undefined;
  q?: string | undefined;
}
export interface LotQuery extends StockQuery {
  status?: "AVAILABLE" | "EXPIRING" | "EXPIRED" | "QUARANTINE" | "LOCKED" | undefined;
}
export interface UnitConversion {
  id: string;
  name: string;
  baseUnitId: string;
  baseUnit: string;
  dimension: Dimension;
  inventoryItemId: string | null;
  factor: string;
  example: string;
  isActive: boolean;
  lockVersion: number;
}
export interface CreateConversion {
  name: string;
  baseUnitId: string;
  inventoryItemId: string | null;
  factor: string;
  example: string;
}
export interface UpdateConversion {
  lockVersion: number;
  factor?: string | undefined;
  example?: string | undefined;
  isActive?: boolean | undefined;
}
export interface StockLot {
  certificateFileId?: string | null;
  id: string;
  code: string;
  inventoryItemId: string;
  warehouseId: string;
  manufactureDate: string | null;
  expiryDate: string | null;
  quantity: string;
  reservedQuantity: string;
  unitCost: string;
  quality: "PASS" | "QUARANTINE";
  isLocked: boolean;
  lockVersion: number;
  createdAt: Date;
  baseUnit: string;
  itemName: string;
  warehouseName: string;
}
export interface ReceiptInput {
  attachmentFileId?: string | null | undefined;
  code: string;
  warehouseId: string;
  document: string;
  note: string;
  lines: Array<{
    inventoryItemId: string;
    lotCode: string;
    quantity: string;
    unitCost: string;
    manufactureDate: string | null;
    expiryDate: string | null;
    quality: "PASS" | "QUARANTINE";
    note: string;
  }>;
}
export interface StockReceipt {
  attachmentFileId?: string | null;
  id: string;
  code: string;
  warehouseId: string;
  document: string;
  note: string;
  receivedBy: string;
  receivedAt: Date;
  lines: Array<{
    id: string;
    quantity: string;
    note: string;
    lot: StockLot | null;
    purchaseLineId: string | null;
    qualityAtReceipt: "PASS" | "QUARANTINE" | null;
  }>;
}
export interface CountInput {
  code: string;
  lotId: string;
  date: string;
  shift: string | null;
  counted: string;
  reason: string;
  note: string;
  lotVersion: number;
}
export interface StockCount {
  id: string;
  code: string;
  lotId: string;
  date: string;
  shift: string | null;
  theoretical: string;
  counted: string;
  variance: string;
  unitCost: string;
  lotVersion: number;
  reason: string;
  note: string;
  countedBy: string;
  approvedBy: string | null;
  approvedAt: Date | null;
  status: "PENDING" | "APPROVED";
  createdAt: Date;
}
export interface StockBalance {
  inventoryItemId: string;
  code: string;
  name: string;
  baseUnit: string;
  warehouseId: string;
  minimum: string;
  onHand: string;
  available: string;
  low: boolean;
  lotCount: number;
  expiringLots: number;
  quarantineLots: number;
  alertMuted: boolean;
  reserved: string;
  locked: string;
  nearestExpiry: string | null;
  inventoryValueVnd: string;
}
export interface ThresholdMute {
  id: string;
  inventoryItemId: string;
  warehouseId: string | null;
  reason: string;
  isActive: boolean;
  updatedBy: string;
  updatedAt: Date;
  lockVersion: number;
}
export interface StockPolicy {
  id: string;
  warehouseId: string;
  inventoryItemId: string;
  minimum: string;
  lockVersion: number;
}
export interface MovementQuery extends StockQuery {
  lotId?: string | undefined;
  dateFrom?: string | undefined;
  dateTo?: string | undefined;
}
export interface StockMovement {
  id: string;
  lotId: string;
  kind: string;
  quantity: string;
  balanceAfter: string;
  referenceId: string;
  actorId: string;
  reason: string;
  createdAt: Date;
}

// Inventory arithmetic uses scaled integers; binary floats cannot represent 0.001 reliably.
export function scaled(value: string, places: number): bigint {
  const negative = value.startsWith("-");
  const [whole = "0", fraction = ""] = (negative ? value.slice(1) : value).split(".");
  const result = BigInt(whole) * 10n ** BigInt(places) + BigInt(fraction.padEnd(places, "0"));
  return negative ? -result : result;
}
export function decimal(value: bigint, places = 3): string {
  const sign = value < 0n ? "-" : "";
  const digits = (value < 0n ? -value : value).toString().padStart(places + 1, "0");
  return `${sign}${digits.slice(0, -places)}.${digits.slice(-places)}`;
}
export function convertQuantity(quantity: string, factor: string): string {
  const product = scaled(quantity, 3) * scaled(factor, 6);
  if (product % 1_000_000n !== 0n || product / 1_000_000n > 999_999_999_999n)
    throw new AppError(
      422,
      "IN_CONVERSION_PRECISION",
      "Kết quả quy đổi vượt giới hạn hoặc nhỏ hơn độ chính xác 0.001.",
    );
  return decimal(product / 1_000_000n);
}
export function lotAvailable(
  lot: Pick<StockLot, "quality" | "isLocked" | "expiryDate" | "quantity" | "reservedQuantity">,
  today: string,
) {
  return lot.quality === "PASS" && !lot.isLocked && (!lot.expiryDate || lot.expiryDate > today)
    ? decimal(scaled(lot.quantity, 3) - scaled(lot.reservedQuantity, 3))
    : "0.000";
}

export function validateLotDates(
  line: Pick<ReceiptInput["lines"][number], "manufactureDate" | "expiryDate" | "quality" | "note">,
  requiresExpiry: boolean,
  today: string,
) {
  if (
    (requiresExpiry && (!line.manufactureDate || !line.expiryDate)) ||
    (line.manufactureDate && line.manufactureDate > today) ||
    (line.manufactureDate && line.expiryDate && line.expiryDate <= line.manufactureDate) ||
    (line.quality === "PASS" && line.expiryDate && line.expiryDate <= today)
  )
    throw new AppError(
      422,
      "IN_INVALID_LOT_DATES",
      "Ngày sản xuất/hạn dùng không hợp lệ cho lô nhận.",
    );
  if (line.quality === "QUARANTINE" && !line.note.trim())
    throw new AppError(422, "IN_QUALITY_REASON_REQUIRED", "Lô cách ly cần ghi lý do.");
}
