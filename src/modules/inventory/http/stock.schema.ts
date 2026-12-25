import { z } from "zod";
import { idSchema, quantitySchema } from "./inventory.schema.js";

const text = (max: number) => z.string().trim().normalize("NFC").min(1).max(max);
const note = z.string().trim().max(2000).default("");
export const version = z.number().int().min(0).max(2_000_000_000);
export const positiveQuantity = quantitySchema.refine(
  (value) => !/^0(?:\.0+)?$/.test(value),
  "Quantity must be positive.",
);
export const factor = z
  .string()
  .regex(/^(?:0|[1-9]\d{0,11})(?:\.\d{1,6})?$/)
  .refine((value) => !/^0(?:\.0+)?$/.test(value), "Factor must be positive.");
export const unitCost = z.string().regex(/^(?:0|[1-9]\d{0,11})(?:\.\d{1,6})?$/);
export const stockQuery = z
  .object({
    page: z.coerce.number().int().min(1).max(100_000).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(20),
    warehouseId: idSchema.optional(),
    inventoryItemId: idSchema.optional(),
    q: z.string().trim().max(160).optional(),
  })
  .strict();
export const lotQuery = stockQuery.extend({
  status: z.enum(["AVAILABLE", "EXPIRING", "EXPIRED", "QUARANTINE", "LOCKED"]).optional(),
});
export const summaryQuery = z.object({ warehouseId: idSchema.optional() }).strict();
export const createWarehouse = z
  .object({
    code: z
      .string()
      .trim()
      .toUpperCase()
      .min(1)
      .max(40)
      .regex(/^[A-Z0-9_-]+$/),
    name: text(160),
    kind: z.enum(["CENTRAL", "KITCHEN", "COUNTER"]),
    branchId: idSchema.nullable().default(null),
  })
  .strict();
export const createConversion = z
  .object({
    name: text(80),
    baseUnitId: idSchema,
    inventoryItemId: idSchema.nullable().default(null),
    factor,
    example: note,
  })
  .strict();
export const updateConversion = z
  .object({
    lockVersion: version,
    factor: factor.optional(),
    example: z.string().trim().max(2000).optional(),
    isActive: z.boolean().optional(),
  })
  .strict()
  .refine(
    ({ lockVersion: _version, ...patch }) =>
      Object.values(patch).some((value) => value !== undefined),
    "Supply a conversion field.",
  );
export const convert = z
  .object({ conversionId: idSchema, inventoryItemId: idSchema, quantity: quantitySchema })
  .strict();
export const quality = z
  .object({
    lockVersion: version,
    quality: z.enum(["PASS", "QUARANTINE"]),
    certificateFileId: z.uuid().nullable().optional(),
    isLocked: z.boolean(),
    reason: text(1000),
  })
  .strict();
export const receiptLine = z
  .object({
    inventoryItemId: idSchema,
    lotCode: text(80),
    quantity: positiveQuantity,
    unitCost,
    manufactureDate: z.iso.date().nullable().default(null),
    expiryDate: z.iso.date().nullable().default(null),
    quality: z.enum(["PASS", "QUARANTINE"]),
    note,
  })
  .strict();
export const receipt = z
  .object({
    code: text(80).transform((value) => value.toUpperCase()),
    warehouseId: idSchema,
    attachmentFileId: z.uuid().nullable().optional(),
    document: text(160),
    note,
    lines: z.array(receiptLine).min(1).max(100),
  })
  .strict()
  .refine(
    (input) =>
      new Set(input.lines.map((line) => `${line.inventoryItemId}/${line.lotCode}`)).size ===
      input.lines.length,
    "Duplicate ingredient/lot in one receipt.",
  );
export const count = z
  .object({
    code: text(80).transform((value) => value.toUpperCase()),
    lotId: idSchema,
    date: z.iso.date(),
    shift: z.string().trim().min(1).max(80).nullable().default(null),
    counted: quantitySchema,
    lotVersion: version,
    reason: text(1000),
    note,
  })
  .strict();
export const countQuery = stockQuery.extend({ status: z.enum(["PENDING", "APPROVED"]).optional() });
export const movementsQuery = stockQuery
  .extend({
    lotId: idSchema.optional(),
    dateFrom: z.iso.date().optional(),
    dateTo: z.iso.date().optional(),
  })
  .refine((input) => !input.dateFrom || !input.dateTo || input.dateFrom <= input.dateTo);
export const consume = z
  .object({
    lotId: idSchema,
    quantity: positiveQuantity,
    lockVersion: version,
    kind: z.enum(["USE", "WASTE"]),
    reason: text(1000),
  })
  .strict();
export const policyQuery = z.object({ warehouseId: idSchema, inventoryItemId: idSchema }).strict();
export const policy = policyQuery.extend({
  minimum: quantitySchema,
  lockVersion: version.nullable(),
});
export const empty = z.object({}).strict();
export const thresholdMute = z
  .object({
    inventoryItemId: idSchema,
    warehouseId: idSchema.nullable(),
    reason: text(1000),
    isActive: z.boolean(),
    lockVersion: version.nullable(),
  })
  .strict();
export const thresholdMuteView = thresholdMute.extend({
  id: idSchema,
  updatedBy: idSchema,
  updatedAt: z.iso.datetime(),
  lockVersion: version,
});

const timestamp = z.iso.datetime();
export const warehouseView = z.object({
  id: idSchema,
  code: z.string(),
  name: z.string(),
  branchId: idSchema.nullable(),
  kind: z.enum(["CENTRAL", "KITCHEN", "COUNTER"]),
  isActive: z.boolean(),
});
export const conversionView = z.object({
  id: idSchema,
  name: z.string(),
  baseUnitId: idSchema,
  baseUnit: z.string(),
  dimension: z.enum(["MASS", "VOLUME", "COUNT"]),
  inventoryItemId: idSchema.nullable(),
  factor: z.string(),
  example: z.string(),
  isActive: z.boolean(),
  lockVersion: version,
});
export const lotView = z.object({
  certificateFileId: z.uuid().nullable(),
  id: idSchema,
  code: z.string(),
  inventoryItemId: idSchema,
  warehouseId: idSchema,
  manufactureDate: z.iso.date().nullable(),
  expiryDate: z.iso.date().nullable(),
  quantity: z.string(),
  reservedQuantity: z.string(),
  unitCost: z.string(),
  quality: z.enum(["PASS", "QUARANTINE"]),
  isLocked: z.boolean(),
  lockVersion: version,
  createdAt: timestamp,
  baseUnit: z.string(),
  itemName: z.string(),
  warehouseName: z.string(),
});
export const receiptView = z.object({
  attachmentFileId: z.uuid().nullable(),
  id: idSchema,
  code: z.string(),
  warehouseId: idSchema,
  document: z.string(),
  note: z.string(),
  receivedBy: idSchema,
  receivedAt: timestamp,
  lines: z.array(
    z.object({
      quantity: z.string(),
      note: z.string(),
      purchaseLineId: idSchema.nullable(),
      id: idSchema,
      qualityAtReceipt: z.enum(["PASS", "QUARANTINE"]).nullable(),
      lot: lotView.nullable(),
    }),
  ),
});
export const countView = z.object({
  id: idSchema,
  code: z.string(),
  lotId: idSchema,
  date: z.iso.date(),
  shift: z.string().nullable(),
  theoretical: z.string(),
  counted: z.string(),
  variance: z.string(),
  unitCost: z.string(),
  lotVersion: version,
  reason: z.string(),
  note: z.string(),
  countedBy: idSchema,
  countedByName: z.string().nullable(),
  approvedByName: z.string().nullable(),
  approvedBy: idSchema.nullable(),
  approvedAt: timestamp.nullable(),
  status: z.enum(["PENDING", "APPROVED"]),
  createdAt: timestamp,
});
export const balanceView = z.object({
  inventoryItemId: idSchema,
  code: z.string(),
  name: z.string(),
  baseUnit: z.string(),
  warehouseId: idSchema,
  minimum: z.string(),
  onHand: z.string(),
  available: z.string(),
  low: z.boolean(),
  lotCount: z.number().int(),
  expiringLots: z.number().int(),
  quarantineLots: z.number().int(),
  alertMuted: z.boolean(),
  reserved: z.string(),
  locked: z.string(),
  nearestExpiry: z.iso.date().nullable(),
  inventoryValueVnd: z.string(),
});
export const policyView = z.object({
  id: idSchema.nullable(),
  warehouseId: idSchema,
  inventoryItemId: idSchema,
  minimum: z.string(),
  lockVersion: version.nullable(),
});
export const movementView = z.object({
  id: idSchema,
  lotId: idSchema,
  kind: z.string(),
  quantity: z.string(),
  balanceAfter: z.string(),
  referenceId: idSchema,
  actorId: idSchema,
  reason: z.string(),
  createdAt: timestamp,
});
export const summaryView = z.object({
  itemCount: z.number().int(),
  lowStockItems: z.number().int(),
  expiringLots: z.number().int(),
  quarantineLots: z.number().int(),
  expiredLots: z.number().int(),
  pendingCounts: z.number().int(),
});
