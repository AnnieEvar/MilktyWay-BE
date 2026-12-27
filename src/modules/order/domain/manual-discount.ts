import { z } from "zod";
import { orError } from "./order.js";
import { allocateProportionally } from "./totals.js";

export const manualDiscountInput = z
  .object({
    amountVnd: z.number().int().positive().max(1_000_000_000),
    reason: z.string().trim().min(1).max(300),
  })
  .strict();
export type ManualDiscountInput = z.infer<typeof manualDiscountInput>;
export interface ManualDiscountPolicy {
  enabled: boolean;
  maxPercent: number;
  maxAmountVnd: number;
}

/** Apply after member/promotional discounts, never to delivery fees. */
export function manualDiscountAllocation(
  amountVnd: number,
  remainingLines: number[],
  policy: ManualDiscountPolicy,
) {
  if (!policy.enabled)
    throw orError(
      409,
      "OR_MANUAL_DISCOUNT_DISABLED",
      "Manual discounts are disabled in Sales settings.",
    );
  const remaining = remainingLines.reduce((sum, value) => sum + value, 0);
  const maxAllowedVnd = Math.min(
    policy.maxAmountVnd,
    Math.floor((remaining * policy.maxPercent) / 100),
  );
  if (amountVnd > maxAllowedVnd)
    throw orError(
      422,
      "OR_MANUAL_DISCOUNT_LIMIT",
      "The manual discount exceeds the configured limit.",
      { maxAllowedVnd },
    );
  return allocateProportionally(amountVnd, remainingLines);
}
