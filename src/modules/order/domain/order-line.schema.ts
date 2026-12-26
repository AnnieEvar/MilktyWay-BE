import { z } from "zod";
import { MAX_LINES } from "./order.js";
export const orderMoney = z.number().int().min(0).max(100_000_000);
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
      clientUnitPriceVnd: orderMoney.optional(),
    })
    .strict();
export const lines = (maxQuantity: number) => z.array(line(maxQuantity)).min(1).max(MAX_LINES);
