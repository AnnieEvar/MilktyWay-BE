import { z } from "zod";
import type { StockLot, StockPage, StockQuery, StockReceipt, StockScope } from "./stock.js";

const text = (max = 160) => z.string().trim().normalize("NFC").min(1).max(max);
const note = z.string().trim().max(2000).default("");
const quantity = z.string().regex(/^(?:0|[1-9]\d{0,8})(?:\.\d{1,3})?$/);
const positive = quantity.refine((value) => !/^0(?:\.0+)?$/.test(value), "Must be positive.");
const cost = z.string().regex(/^(?:0|[1-9]\d{0,11})(?:\.\d{1,6})?$/);
const money = z
  .string()
  .regex(/^(?:0|[1-9]\d{0,11})(?:\.\d{1,2})?$/)
  .default("0");
export const guardSchema = z
  .object({ lockVersion: z.number().int().min(0).max(2_000_000_000) })
  .strict();
export const supplierFields = z
  .object({
    code: text(40).transform((value) => value.toUpperCase()),
    name: text(),
    taxCode: note,
    province: note,
    address: note,
    category: note,
    contactPerson: note,
    phone: z.string().trim().max(40).default(""),
    email: z.union([z.email(), z.literal("")]).default(""),
    partnerSince: z.iso.date(),
    paymentTerm: note,
    foodSafetyStandard: note,
    isActive: z.boolean().default(true),
  })
  .strict();
export const supplierPatch = supplierFields.omit({ code: true }).extend(guardSchema.shape);
export const purchaseFields = z
  .object({
    code: text(80).transform((value) => value.toUpperCase()),
    supplierId: z.uuid(),
    warehouseId: z.uuid(),
    orderDate: z.iso.date(),
    expectedDelivery: z.iso.date(),
    paymentTerm: note,
    discount: money,
    shipping: money,
    tax: money,
    paid: money,
    note,
    lines: z
      .array(
        z
          .object({ inventoryItemId: z.uuid(), orderedQuantity: positive, unitPrice: cost })
          .strict(),
      )
      .min(1)
      .max(100),
  })
  .strict()
  .refine(
    (value) => value.expectedDelivery >= value.orderDate,
    "Delivery date must not precede order date.",
  )
  .refine(
    (value) => new Set(value.lines.map((line) => line.inventoryItemId)).size === value.lines.length,
    "Duplicate ingredient lines.",
  );
export const purchaseReceive = z
  .object({
    ...guardSchema.shape,
    code: text(80).transform((value) => value.toUpperCase()),
    document: text(),
    attachmentFileId: z.uuid().nullable().optional(),
    note,
    lines: z
      .array(
        z
          .object({
            purchaseLineId: z.uuid(),
            receivedQuantity: quantity,
            lotCode: z.string().trim().max(80).default(""),
            manufactureDate: z.iso.date().nullable().default(null),
            expiryDate: z.iso.date().nullable().default(null),
            quality: z.enum(["PASS", "QUARANTINE"]),
            note,
          })
          .strict(),
      )
      .min(1)
      .max(100),
  })
  .strict()
  .refine(
    (value) => new Set(value.lines.map((line) => line.purchaseLineId)).size === value.lines.length,
    "Duplicate purchase lines.",
  );
export const batchCreate = z
  .object({
    code: text(80).transform((value) => value.toUpperCase()),
    recipeId: z.uuid(),
    sourceWarehouseId: z.uuid(),
    warehouseId: z.uuid(),
    shift: text(80),
    plannedQuantity: positive,
  })
  .strict();
export const batchComplete = z
  .object({
    ...guardSchema.shape,
    actualQuantity: positive,
    wasteQuantity: quantity,
    expiryDate: z.iso.date(),
    quality: z.enum(["PASS", "FAIL"]),
    reason: text(1000),
  })
  .strict();
export const transferCreate = z
  .object({
    code: text(80).transform((value) => value.toUpperCase()),
    sourceId: z.uuid(),
    destinationId: z.uuid(),
    planId: z.uuid().nullable().default(null),
    date: z.iso.date(),
    shift: text(80),
    lines: z
      .array(z.object({ lotId: z.uuid(), proposedQuantity: positive }).strict())
      .min(1)
      .max(100),
  })
  .strict()
  .refine((value) => value.sourceId !== value.destinationId, "Source and destination must differ.")
  .refine(
    (value) => new Set(value.lines.map((line) => line.lotId)).size === value.lines.length,
    "Duplicate lots.",
  );
export const transferReceive = z
  .object({
    ...guardSchema.shape,
    reason: note,
    lines: z
      .array(z.object({ id: z.uuid(), receivedQuantity: quantity }).strict())
      .min(1)
      .max(100),
  })
  .strict()
  .refine(
    (value) => new Set(value.lines.map((line) => line.id)).size === value.lines.length,
    "Duplicate lines.",
  );
export const transferResolution = guardSchema
  .extend({
    resolution: text(1000),
  })
  .strict();
export const transferReceiveCommand = z.union([transferReceive, transferResolution]);
export const planCreate = z
  .object({
    code: text(80).transform((value) => value.toUpperCase()),
    warehouseId: z.uuid(),
    date: z.iso.date(),
    shift: text(80),
    expectedCups: z.number().int().min(0).max(1_000_000),
    note,
    lines: z
      .array(z.object({ inventoryItemId: z.uuid(), quantity: positive }).strict())
      .min(1)
      .max(100),
  })
  .strict()
  .refine(
    (value) => new Set(value.lines.map((line) => line.inventoryItemId)).size === value.lines.length,
    "Duplicate ingredients.",
  );
export const planApproval = z
  .object({
    ...guardSchema.shape,
    lines: z
      .array(z.object({ id: z.uuid(), approvedQuantity: quantity }).strict())
      .min(1)
      .max(100),
  })
  .strict()
  .refine(
    (value) => new Set(value.lines.map((line) => line.id)).size === value.lines.length,
    "Duplicate lines.",
  );
export const fixedPlan = z
  .object({
    warehouseId: z.uuid(),
    inventoryItemId: z.uuid(),
    fixedCupsPerDay: z.number().int().min(0).max(1_000_000),
    fixedQuantity: quantity,
    lockVersion: guardSchema.shape.lockVersion.nullable(),
  })
  .strict();
export const overrideCreate = z
  .object({
    warehouseId: z.uuid(),
    inventoryItemId: z.uuid(),
    extraCups: z.number().int().min(0).max(1_000_000),
    extraQuantity: positive,
    startDate: z.iso.date(),
    endDate: z.iso.date(),
    reason: text(1000),
  })
  .strict()
  .refine((value) => value.endDate >= value.startDate, "Invalid date range.");
const receivingWindow = z
  .object({
    opensAt: z.string().regex(/^(?:[01][0-9]|2[0-3]):[0-5][0-9]$/),
    closesAt: z.string().regex(/^(?:[01][0-9]|2[0-3]):[0-5][0-9]$/),
  })
  .strict()
  .refine(({ opensAt, closesAt }) => opensAt < closesAt);
const receivingSlot = z.object({ branchId: z.uuid(), shift: text(80) }).strict();
export const receivingSchedule = z
  .object({
    weekly: z
      .array(
        receivingSlot.extend({ weekday: z.number().int().min(1).max(7), window: receivingWindow }),
      )
      .max(500),
    exceptions: z
      .array(receivingSlot.extend({ date: z.iso.date(), window: receivingWindow.nullable() }))
      .max(500),
  })
  .strict()
  .refine(
    ({ weekly, exceptions }) =>
      new Set(weekly.map(({ branchId, shift, weekday }) => `${branchId}/${shift}/${weekday}`))
        .size === weekly.length &&
      new Set(exceptions.map(({ branchId, shift, date }) => `${branchId}/${shift}/${date}`))
        .size === exceptions.length,
    "Duplicate receiving slots.",
  );
export const settingsValue = z
  .object({
    receivingSchedule: receivingSchedule.optional(),
    fefo: z.enum(["FORCE", "WARN"]).default("FORCE"),
    expiryWarningDays: z.number().int().min(1).max(30).default(7),
    cookedPearlMaxHours: z.union([z.literal(4), z.literal(6)]).default(4),
    maxWastePercent: z.number().min(0).max(10).default(2.5),
    countMode: z.enum(["BLIND", "OPEN"]).default("BLIND"),
    countFrequency: z.enum(["DAILY", "WEEKLY", "MONTHLY"]).default("WEEKLY"),
    countApproval: z.enum(["MANAGER", "ADMIN"]).default("MANAGER"),
    minimumShelfLifePercent: z.number().int().min(0).max(100).default(70),
    minimumShelfLifeDays: z.number().int().min(0).max(36500).default(10),
    requireBatchCertificate: z.boolean().default(false),
    procurementFlow: z.enum(["TWO_STEPS", "THREE_STEPS"]).default("THREE_STEPS"),
    deliveryRadiusKm: z.number().int().min(1).max(100).default(5),
  })
  .strict();
export const receivingLookup = z
  .object({
    warehouseId: z.uuid(),
    date: z.iso.date(),
    shift: text(80),
  })
  .strict();
export const settingsUpdate = z
  .object({ lockVersion: guardSchema.shape.lockVersion.nullable(), value: settingsValue })
  .strict();
export const reconciliationCreate = z
  .object({
    warehouseId: z.uuid(),
    date: z.iso.date(),
    shift: text(80),
    openerId: z.uuid(),
    note,
    handoverReason: note,
    lines: z
      .array(
        z
          .object({
            lotId: z.uuid(),
            lotVersion: guardSchema.shape.lockVersion,
            counted: quantity,
            reason: text(1000),
          })
          .strict(),
      )
      .min(1)
      .max(100),
  })
  .strict()
  .refine(
    (value) => new Set(value.lines.map((line) => line.lotId)).size === value.lines.length,
    "Duplicate lots.",
  );

export type SupplierInput = z.infer<typeof supplierFields>;
export type Supplier = SupplierInput & { id: string; lockVersion: number };
export type PurchaseInput = z.infer<typeof purchaseFields>;
export type Purchase = Omit<PurchaseInput, "lines"> & {
  id: string;
  lockVersion: number;
  status: string;
  createdBy: string;
  createdAt: Date;
  subtotal: string;
  total: string;
  creditVnd: string;
  refundedVnd: string;
  lines: Array<PurchaseInput["lines"][number] & { id: string; receivedQuantity: string }>;
};
export type BatchInput = z.infer<typeof batchCreate>;
export type Batch = {
  id: string;
  code: string;
  warehouseId: string;
  recipeId: string;
  recipeSnapshot: PrepRecipe;
  shift: string;
  plannedQuantity: string;
  actualQuantity: string | null;
  wasteQuantity: string | null;
  expiryDate: string | null;
  status: string;
  quality: string;
  operatorId: string;
  approverId: string | null;
  lockVersion: number;
  outputLotId: string | null;
  startedAt: Date;
  completedAt: Date | null;
  inputs: Array<{
    id: string;
    lotId: string;
    plannedQuantity: string;
    actualQuantity: string | null;
  }>;
};
export interface PrepRecipe {
  id: string;
  code: string;
  versionNo: number;
  outputItemId: string;
  yieldQuantity: string;
  items: Array<{ inventoryItemId: string; quantity: string }>;
}
export type TransferInput = z.infer<typeof transferCreate>;
export type Transfer = Omit<TransferInput, "lines"> & {
  id: string;
  senderId: string;
  receiverId: string | null;
  status: string;
  discrepancyReason: string;
  discrepancyResolution?: string | null;
  resolvedAt?: Date | null;
  resolvedBy?: string | null;
  lockVersion: number;
  sentAt: Date | null;
  receivedAt: Date | null;
  lines: Array<
    TransferInput["lines"][number] & {
      id: string;
      sentQuantity: string;
      receivedQuantity: string | null;
      destinationLotId: string | null;
    }
  >;
};
export type PlanInput = z.infer<typeof planCreate>;
export type Plan = Omit<PlanInput, "lines"> & {
  id: string;
  status: string;
  createdBy: string;
  approvedBy: string | null;
  lockVersion: number;
  lines: Array<PlanInput["lines"][number] & { id: string; approvedQuantity: string | null }>;
};
export type FixedPlan = z.infer<typeof fixedPlan> & { id: string; updatedBy: string };
export type PlanOverride = z.infer<typeof overrideCreate> & {
  id: string;
  createdBy: string;
  status: string;
  lockVersion: number;
};
export interface Reconciliation {
  id: string;
  warehouseId: string;
  date: string;
  shift: string;
  openerId: string;
  countedBy: string;
  approvedBy: string | null;
  status: string;
  note: string;
  handoverReason: string;
  lockVersion: number;
  countIds: string[];
}
export type WorkflowQuery = StockQuery & {
  status?: string | undefined;
  supplierId?: string | undefined;
  dateFrom?: string | undefined;
  dateTo?: string | undefined;
};
export type Page<T> = { items: T[]; total: number };
export type Settings = {
  id: string;
  value: z.infer<typeof settingsValue>;
  lockVersion: number | null;
};

export interface WorkflowRepository {
  listSuppliers(input: StockPage & { q?: string | undefined }): Promise<Page<Supplier>>;
  findSupplier(id: string): Promise<Supplier | null>;
  createSupplier(input: SupplierInput): Promise<Supplier>;
  updateSupplier(id: string, input: z.infer<typeof supplierPatch>): Promise<Supplier>;
  listPurchases(scope: StockScope, input: WorkflowQuery): Promise<Page<Purchase>>;
  findPurchase(id: string, scope: StockScope): Promise<Purchase | null>;
  createPurchase(
    input: PurchaseInput & { subtotal: string; total: string; createdBy: string },
  ): Promise<Purchase>;
  updatePurchaseState(
    id: string,
    lockVersion: number,
    status: string,
    paid?: string,
  ): Promise<Purchase>;
  receivePurchase(
    order: Purchase,
    input: z.infer<typeof purchaseReceive>,
    actorId: string,
  ): Promise<StockReceipt>;
  findPrepRecipe(id: string): Promise<PrepRecipe | null>;
  listBatches(scope: StockScope, input: WorkflowQuery): Promise<Page<Batch>>;
  findBatch(id: string, scope: StockScope): Promise<Batch | null>;
  traceBatch(
    id: string,
    scope: StockScope,
  ): Promise<{ inputLots: StockLot[]; outputLot: StockLot | null; transfers: Transfer[] }>;
  createBatch(
    input: BatchInput & {
      recipeSnapshot: PrepRecipe;
      operatorId: string;
      inputs: Array<{ lotId: string; plannedQuantity: string }>;
    },
  ): Promise<Batch>;
  updateBatch(
    id: string,
    lockVersion: number,
    patch: {
      status: string;
      quality?: string;
      actualQuantity?: string;
      wasteQuantity?: string;
      expiryDate?: string;
      approverId?: string;
      outputLotId?: string;
      completedAt?: Date;
    },
  ): Promise<Batch>;
  completeBatchInputs(batchId: string): Promise<void>;
  createLot(input: {
    code: string;
    inventoryItemId: string;
    warehouseId: string;
    manufactureDate: string | null;
    expiryDate: string | null;
    quantity: string;
    unitCost: string;
    quality: "PASS" | "QUARANTINE";
  }): Promise<StockLot>;
  listTransfers(scope: StockScope, input: WorkflowQuery): Promise<Page<Transfer>>;
  findTransfer(id: string, scope: StockScope): Promise<Transfer | null>;
  createTransfer(input: TransferInput & { senderId: string }): Promise<Transfer>;
  updateTransfer(
    id: string,
    lockVersion: number,
    patch: {
      status: string;
      senderId?: string;
      receiverId?: string;
      discrepancyReason?: string;
      discrepancyResolution?: string;
      resolvedAt?: Date;
      resolvedBy?: string;
      sentAt?: Date;
      receivedAt?: Date;
    },
  ): Promise<Transfer>;
  dispatchTransferLines(id: string): Promise<void>;
  receiveTransferLine(id: string, quantity: string, destinationLotId: string | null): Promise<void>;
  listPlans(scope: StockScope, input: WorkflowQuery): Promise<Page<Plan>>;
  findPlan(id: string, scope: StockScope): Promise<Plan | null>;
  planDispatchedQuantities(
    id: string,
  ): Promise<Array<{ inventoryItemId: string; quantity: string }>>;
  createPlan(input: PlanInput & { createdBy: string }): Promise<Plan>;
  updatePlan(id: string, lockVersion: number, status: string, approvedBy?: string): Promise<Plan>;
  approvePlanLine(id: string, quantity: string): Promise<void>;
  listFixedPlans(scope: StockScope, input: StockQuery): Promise<Page<FixedPlan>>;
  findFixedPlan(warehouseId: string, inventoryItemId: string): Promise<FixedPlan | null>;
  saveFixedPlan(input: z.infer<typeof fixedPlan>, actorId: string): Promise<FixedPlan>;
  listOverrides(scope: StockScope, input: WorkflowQuery): Promise<Page<PlanOverride>>;
  findOverride(id: string, scope: StockScope): Promise<PlanOverride | null>;
  createOverride(input: z.infer<typeof overrideCreate>, actorId: string): Promise<PlanOverride>;
  updateOverride(id: string, lockVersion: number, status: string): Promise<PlanOverride>;
  getSettings(): Promise<Settings>;
  receivingBranchesExist(ids: string[]): Promise<boolean>;
  saveSettings(input: z.infer<typeof settingsUpdate>): Promise<Settings>;
  listReconciliations(scope: StockScope, input: WorkflowQuery): Promise<Page<Reconciliation>>;
  findReconciliation(id: string, scope: StockScope): Promise<Reconciliation | null>;
  createReconciliation(
    input: Omit<Reconciliation, "id" | "approvedBy" | "status" | "lockVersion">,
  ): Promise<Reconciliation>;
  updateReconciliation(
    id: string,
    lockVersion: number,
    status: string,
    approvedBy?: string,
  ): Promise<Reconciliation>;
  replaceReconciliation(
    id: string,
    lockVersion: number,
    input: { openerId: string; note: string; handoverReason: string; countIds: string[] },
  ): Promise<Reconciliation>;
  deleteReconciliation(id: string, lockVersion: number): Promise<void>;
  deleteDraftCounts(ids: string[]): Promise<void>;
  countBelongsToReconciliation(id: string): Promise<boolean>;
  staffAssignedToWarehouse(userId: string, warehouseId: string): Promise<boolean>;
  transferHistory(scope: StockScope, input: WorkflowQuery): Promise<Page<Transfer>>;
  procurementReport(
    scope: StockScope,
    input: WorkflowQuery,
  ): Promise<{
    orderCount: number;
    total: string;
    paid: string;
    debt: string;
    suppliers: Array<{ supplierId: string; orderCount: number; total: string; debt: string }>;
  }>;
}
