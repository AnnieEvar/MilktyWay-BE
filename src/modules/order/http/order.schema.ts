import { z } from "zod";
import { normalizePhone } from "../domain/identity.js";
import { normalizeCodes } from "../../promotion/domain/promotion.js";
import { MAX_LINES, orderStatuses, staffCancelReasons } from "../domain/order.js";
import { complaintCategories } from "../application/ports/complaint.repository.js";

export const idSchema = z.uuid();

/** Vietnamese mobile number, normalised to `0xxxxxxxxx` (BR-03). */
const phone = z
  .string()
  .trim()
  .max(20)
  .transform((value, ctx) => {
    const normalized = normalizePhone(value);
    if (!normalized) {
      ctx.addIssue({ code: "custom", message: "Số điện thoại không hợp lệ." });
      return z.NEVER;
    }
    return normalized;
  });
const money = z.number().int().min(0).max(100_000_000);
const status = z.enum(orderStatuses);
const channel = z.enum(["COUNTER", "TAKEAWAY", "ONLINE"]);
const page = {
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
};

/** One order line: a catalog quote line plus a preparation note (03 §3.1). */
const line = (maxQuantity: number) =>
  z
    .object({
      variantId: z.uuid(),
      quantity: z.number().int().min(1).max(maxQuantity),
      options: z
        .array(
          z
            .object({
              optionValueId: z.uuid(),
              quantity: z.number().int().min(1).max(10).optional(),
            })
            .strict(),
        )
        .max(20)
        .default([]),
      note: z.string().trim().max(200).default(""),
      clientUnitPriceVnd: money.optional(),
    })
    .strict();
const lines = (maxQuantity: number) => z.array(line(maxQuantity)).min(1).max(MAX_LINES);
/** PM BR-P09: up to 5 codes, normalised and de-duplicated; none = undefined. */
const promotionCodes = z
  .array(z.string().trim().min(1).max(30))
  .max(5)
  .optional()
  .transform((codes) => {
    const normalized = normalizeCodes(codes);
    return normalized.length ? normalized : undefined;
  });

// --- Q1 ---------------------------------------------------------------------
/** M01: percent of the amount after member and promotion discounts; a reason is required. */
const manualDiscount = z
  .object({
    percent: z.number().int().min(1).max(100),
    reason: z.string().trim().min(3).max(200),
  })
  .strict()
  .optional();

export const quoteSchema = z
  .object({
    branchId: z.uuid(),
    channel,
    lines: lines(99),
    customerPhone: phone.optional(),
    promotionCodes,
    manualDiscount,
  })
  .strict()
  .superRefine((input, ctx) => {
    // BR-04: online orders allow at most 20 per line.
    if (input.channel !== "ONLINE") return;
    input.lines.forEach((item, index) => {
      if (item.quantity > 20)
        ctx.addIssue({ code: "custom", path: ["lines", index, "quantity"], message: "Tối đa 20." });
    });
  });

// --- S1 ---------------------------------------------------------------------
export const posOrderSchema = z
  .object({
    /** M01: sell a held cart (POS-05); the lines in this body are what is sold. */
    draft: z
      .object({ id: z.uuid(), lockVersion: z.number().int().min(0) })
      .strict()
      .optional(),
    terminalId: z.uuid(),
    channel: z.enum(["COUNTER", "TAKEAWAY"]),
    lines: lines(99),
    customerPhone: phone.optional(),
    customerName: z.string().trim().max(80).default(""),
    note: z.string().trim().max(300).default(""),
    payment: z
      .object({
        method: z.enum(["CASH", "CARD", "BANK_TRANSFER"]),
        tenderedVnd: money.optional(),
        defer: z.boolean().optional(),
      })
      .strict()
      .refine(
        (payment) =>
          payment.defer || payment.method !== "CASH" || payment.tenderedVnd !== undefined,
        {
          path: ["tenderedVnd"],
          message: "Nhập tiền khách đưa.",
        },
      )
      .transform((payment) =>
        payment.method === "CASH"
          ? payment
          : {
              method: payment.method,
              ...(payment.defer === undefined ? {} : { defer: payment.defer }),
            },
      ),
    expectedTotalVnd: money,
    promotionCodes,
    /** POS-TERM-04: the open shift the cashier confirmed. */
    expectedShiftId: z.uuid().optional(),
    manualDiscount,
  })
  .strict();

// --- C1 ---------------------------------------------------------------------
export const onlineOrderSchema = z
  .object({
    branchId: z.uuid(),
    lines: lines(20),
    recipient: z
      .object({
        name: z.string().trim().min(1).max(80),
        phone,
        address: z.string().trim().min(10).max(300),
      })
      .strict(),
    note: z.string().trim().max(300).default(""),
    paymentMethod: z.enum(["COD", "MOMO", "BANK_TRANSFER"]),
    expectedTotalVnd: money,
    promotionCodes,
  })
  .strict();

// --- C2 ---------------------------------------------------------------------
export const customerOrdersQuerySchema = z
  .object({ tab: z.enum(["ACTIVE", "COMPLETED", "CANCELLED"]).default("ACTIVE"), ...page })
  .strict();

// --- S2, S8, S9 --------------------------------------------------------------
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const orderListQuerySchema = z
  .object({
    branchId: z.uuid().optional(),
    status: z
      .string()
      .transform((value) =>
        value
          .split(",")
          .map((part) => part.trim())
          .filter(Boolean),
      )
      .pipe(z.array(status).min(1).max(orderStatuses.length))
      .optional(),
    channel: channel.optional(),
    preparation: z.enum(["WAITING", "PREPARING", "READY"]).optional(),
    delivery: z.enum(["PICKUP", "WAITING", "DELIVERING", "DELIVERED"]).optional(),
    shiftId: z.uuid().optional(),
    paymentStatus: z
      .enum(["UNPAID", "PAID", "VOIDED", "PARTIALLY_REFUNDED", "REFUNDED"])
      .optional(),
    from: isoDate.optional(),
    to: isoDate.optional(),
    q: z.string().trim().min(1).max(100).optional(),
    sort: z.enum(["-createdAt", "createdAt", "-totalVnd"]).default("-createdAt"),
    ...page,
  })
  .strict();
export const branchQuerySchema = z.object({ branchId: z.uuid().optional() }).strict();

// --- S4, S5, S6 --------------------------------------------------------------
export const acceptSchema = z.object({ expectedStatus: status }).strict();
export const rejectSchema = z
  .object({ expectedStatus: status, note: z.string().trim().min(3).max(500) })
  .strict();
// --- S7, C4, S10–S12 ---------------------------------------------------------
export const cancelSchema = z
  .object({
    expectedStatus: status,
    reason: z.enum(staffCancelReasons),
    note: z.string().trim().min(3).max(500),
  })
  .strict();
export const cancelRequestSchema = z
  .object({ reason: z.string().trim().min(10).max(500) })
  .strict();
export const cancelRequestListQuerySchema = z
  .object({
    branchId: z.uuid().optional(),
    status: z.enum(["PENDING", "APPROVED", "REJECTED"]).default("PENDING"),
    ...page,
  })
  .strict();
export const approveCancelRequestSchema = z
  .object({ note: z.string().trim().max(500).default("") })
  .strict();
export const rejectCancelRequestSchema = z
  .object({ note: z.string().trim().min(3).max(500) })
  .strict();

export const progressSchema = z
  .object({
    action: z.enum(["START", "READY", "COMPLETE", "DISPATCH"]),
    expectedStatus: status,
    /** Cash shift that receives a COD payment when several are open at the branch (BR-14). */
    shiftId: z.uuid().optional(),
  })
  .strict();

// --- OR-3 invoices (doc/modules/order/07-stock-and-invoices.md §4) ----------------------

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((value) => (value ? value : null));
export const issueInvoiceSchema = z
  .object({
    buyer: z
      .object({
        name: optionalText(200),
        taxCode: z
          .string()
          .trim()
          .regex(/^[0-9]{10}([0-9]{3})?$/)
          .nullish()
          .transform((value) => value ?? null),
        address: optionalText(300),
        email: z
          .string()
          .trim()
          .max(254)
          .pipe(z.email())
          .nullish()
          .transform((value) => value ?? null),
      })
      .strict()
      .optional(),
  })
  .strict();
export const invoiceListQuerySchema = z
  .object({
    branchId: z.uuid().optional(),
    from: isoDate.optional(),
    to: isoDate.optional(),
    q: z.string().trim().max(60).optional(),
    ...page,
  })
  .strict();

// --- B05 complaints (doc/modules/order/08-complaints.md) --------------------------------

export const createComplaintSchema = z
  .object({
    orderId: z.uuid(),
    category: z.enum(complaintCategories),
    content: z.string().trim().min(10).max(2000),
  })
  .strict();
export const complaintPageSchema = z.object(page).strict();
export const complaintListQuerySchema = z
  .object({
    branchId: z.uuid().optional(),
    status: z.enum(["OPEN", "RESOLVED", "REJECTED"]).optional(),
    orderId: z.uuid().optional(),
    ...page,
  })
  .strict();
export const respondComplaintSchema = z
  .object({
    status: z.enum(["RESOLVED", "REJECTED"]),
    response: z.string().trim().min(1).max(2000),
    lockVersion: z.number().int().min(0),
  })
  .strict();

// --- POS-01–06 held carts (doc/modules/order/09-pos-drafts.md) --------------------------

const draftBase = {
  channel: z.enum(["COUNTER", "TAKEAWAY"]),
  label: z.string().trim().max(60),
  note: z.string().trim().max(300),
  lines: lines(99),
};
export const createDraftSchema = z
  .object({
    terminalId: z.uuid(),
    channel: draftBase.channel.default("COUNTER"),
    label: draftBase.label.default(""),
    customerPhone: phone.optional(),
    promotionCodes,
    note: draftBase.note.default(""),
    lines: draftBase.lines,
  })
  .strict();
/** POS-04: omitted keeps the held codes; [] removes them all. */
const draftPromotionCodes = z
  .array(z.string().trim().min(1).max(30))
  .max(5)
  .optional()
  .transform((codes) => (codes === undefined ? undefined : normalizeCodes(codes)));
export const updateDraftSchema = z
  .object({
    lockVersion: z.number().int().min(0),
    channel: draftBase.channel.optional(),
    label: draftBase.label.optional(),
    customerPhone: phone.nullable().optional(),
    promotionCodes: draftPromotionCodes,
    note: draftBase.note.optional(),
    lines: draftBase.lines.optional(),
  })
  .strict();
export const draftListQuerySchema = z
  .object({
    branchId: z.uuid().optional(),
    terminalId: z.uuid().optional(),
    shiftId: z.uuid().optional(),
    status: z.enum(["ACTIVE", "HELD", "CLAIMED", "CONVERTED", "DISCARDED"]).default("ACTIVE"),
    q: z.string().trim().max(60).optional(),
    ...page,
  })
  .strict();
export const resumeDraftSchema = z
  .object({ lockVersion: z.number().int().min(0), terminalId: z.uuid() })
  .strict();
export const discardDraftSchema = z
  .object({ lockVersion: z.number().int().min(0), reason: z.string().trim().min(1).max(300) })
  .strict();

// --- RET-01..06 line returns --------------------------------------------------
const stockItem = z
  .object({
    lotId: z.uuid(),
    quantity: z
      .string()
      .regex(/^\d{1,9}(?:\.\d{1,3})?$/)
      .refine((value) => Number(value) > 0, "Số lượng phải lớn hơn 0."),
  })
  .strict();
export const createReturnSchema = z
  .object({
    orderId: z.uuid(),
    mode: z.enum(["REFUND", "EXCHANGE"]),
    reason: z.string().trim().min(3).max(300),
    lines: z
      .array(
        z
          .object({
            orderItemId: z.uuid(),
            quantity: z.number().int().min(1).max(99),
            disposition: z.enum(["DISCARD", "NO_RESTOCK", "RESTOCK"]),
            stockItems: z.array(stockItem).max(20).optional(),
          })
          .strict(),
      )
      .min(1)
      .max(MAX_LINES),
    /** EXCHANGE: the replacement items, priced at the counter to show the difference. */
    replacementLines: lines(99).optional(),
  })
  .strict();
export const returnListQuerySchema = z
  .object({
    branchId: z.uuid().optional(),
    orderId: z.uuid().optional(),
    status: z.enum(["PENDING", "APPROVED", "REJECTED", "COMPLETED"]).optional(),
    from: isoDate.optional(),
    to: isoDate.optional(),
    q: z.string().trim().min(1).max(100).optional(),
    ...page,
  })
  .strict();
export const decideReturnSchema = z
  .object({
    decision: z.enum(["APPROVE", "REJECT"]),
    note: z.string().trim().min(3).max(300).optional(),
    lockVersion: z.number().int().min(0),
  })
  .strict()
  .refine((input) => input.decision === "APPROVE" || input.note !== undefined, {
    path: ["note"],
    message: "Từ chối cần ghi lý do.",
  });
export const completeReturnSchema = z
  .object({
    lockVersion: z.number().int().min(0),
    /** Required when a refunded payment was cash (the refund leaves an open shift's drawer). */
    shiftId: z.uuid().optional(),
    /** EXCHANGE: the sale of the replacement items, made at the counter. */
    replacementOrderId: z.uuid().optional(),
  })
  .strict();
