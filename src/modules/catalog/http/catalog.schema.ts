import { z } from "zod";

export const idSchema = z.uuid();

export const menuQuerySchema = z.object({ branchId: z.uuid() }).strict();

const quoteLine = z
  .object({
    variantId: z.uuid(),
    quantity: z.number().int().min(1).max(999),
    options: z
      .array(
        z
          .object({ optionValueId: z.uuid(), quantity: z.number().int().min(1).max(10).optional() })
          .strict(),
      )
      .max(20)
      .default([]),
    clientUnitPriceVnd: z.number().int().min(0).max(100_000_000).optional(),
  })
  .strict();

export const priceQuoteSchema = z
  .object({ branchId: z.uuid(), lines: z.array(quoteLine).min(1).max(50) })
  .strict();
