import { z } from "zod";
import { lines } from "../../order/domain/order-line.schema.js";

export const returnLine = z.strictObject({
  orderItemId: z.uuid(),
  quantity: z.int().positive(),
  disposition: z.enum(["DISCARD", "NO_RESTOCK", "RESTOCK"]),
});
export const replacementLines = lines(99);
export const createReturn = z
  .strictObject({
    orderId: z.uuid(),
    reason: z.string().trim().min(1).max(300),
    mode: z.enum(["REFUND", "EXCHANGE"]),
    lines: z
      .array(returnLine)
      .min(1)
      .max(100)
      .refine((rows) => new Set(rows.map((r) => r.orderItemId)).size === rows.length),
    replacementLines: replacementLines.optional(),
  })
  .refine((input) => (input.mode === "EXCHANGE") === Boolean(input.replacementLines));
export const decision = z.strictObject({
  decision: z.enum(["APPROVE", "REJECT"]),
  lockVersion: z.int().nonnegative(),
  reason: z.string().trim().min(1).max(300),
});
export const complete = z.strictObject({
  lockVersion: z.int().nonnegative(),
  shiftId: z.uuid().optional(),
  replacementPayment: z
    .strictObject({
      method: z.enum(["CASH", "CARD", "BANK_TRANSFER"]),
      tenderedVnd: z.int().nonnegative().optional(),
    })
    .optional(),
  stockItems: z
    .array(
      z.strictObject({ lotId: z.uuid(), quantity: z.string().regex(/^\d{1,9}(?:\.\d{1,3})?$/) }),
    )
    .max(100)
    .default([]),
});
export const returnList = z
  .strictObject({
    code: z.templateLiteral(["RT-", z.uuid()]).optional(),
    orderCode: z.string().trim().min(1).max(100).optional(),
    branchId: z.uuid().optional(),
    orderId: z.uuid().optional(),
    id: z.uuid().optional(),
    status: z.enum(["PENDING", "APPROVED", "REJECTED", "COMPLETED"]).optional(),
    from: z.iso.datetime().optional(),
    to: z.iso.datetime().optional(),
    page: z.coerce.number().int().positive().default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(20),
  })
  .refine(
    (value) => !value.from || !value.to || Date.parse(value.from) <= Date.parse(value.to),
    "from must not be after to.",
  );
