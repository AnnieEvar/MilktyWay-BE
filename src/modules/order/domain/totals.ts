/** Order totals: member tier discount, allocation, delivery fee (BR-05..BR-09). Pure. */
import type { MemberTier, SalesChannel } from "./order.js";

/** Tier thresholds on the points balance, highest first (BR-06, D-O5). */
export const TIER_THRESHOLDS: readonly { tier: MemberTier; minPoints: number }[] = [
  { tier: "VIP", minPoints: 1000 },
  { tier: "GOLD", minPoints: 500 },
  { tier: "SILVER", minPoints: 200 },
  { tier: "BRONZE", minPoints: 0 },
];

/** Discount of each tier: a flat amount plus a percentage of the subtotal (D-O5). */
export const TIER_DISCOUNTS: Readonly<Record<MemberTier, { flatVnd: number; percent: number }>> = {
  BRONZE: { flatVnd: 2000, percent: 0 },
  SILVER: { flatVnd: 5000, percent: 0 },
  GOLD: { flatVnd: 0, percent: 5 },
  VIP: { flatVnd: 0, percent: 10 },
};

export function tierForPoints(points: number): MemberTier {
  return (TIER_THRESHOLDS.find((entry) => points >= entry.minPoints) ?? { tier: "BRONZE" }).tier;
}

/** BR-06: min(subtotal, flat + round(subtotal × percent / 100)); 0 without a member. */
export function memberDiscountVnd(subtotalVnd: number, tier: MemberTier | null): number {
  if (!tier || subtotalVnd <= 0) return 0;
  const { flatVnd, percent } = TIER_DISCOUNTS[tier];
  return Math.min(subtotalVnd, flatVnd + Math.round((subtotalVnd * percent) / 100));
}

export interface ShippingPolicy {
  feeVnd: number;
  freeFromVnd: number;
}

/** BR-08: online only; free from a subtotal threshold, computed before the member discount. */
export function shippingFeeVnd(
  channel: SalesChannel,
  subtotalVnd: number,
  policy: ShippingPolicy,
): number {
  if (channel !== "ONLINE" || subtotalVnd <= 0) return 0;
  return subtotalVnd >= policy.freeFromVnd ? 0 : policy.feeVnd;
}

/**
 * BR-07: splits `amountVnd` over lines in proportion to their totals, rounding cumulatively so
 * the parts always add up to the amount (the last lines absorb the rounding).
 */
export function allocateProportionally(amountVnd: number, lineTotals: readonly number[]): number[] {
  const sum = lineTotals.reduce((total, value) => total + value, 0);
  if (amountVnd <= 0 || sum <= 0) return lineTotals.map(() => 0);
  let cumulativeLines = 0;
  let previousTarget = 0;
  return lineTotals.map((lineTotal) => {
    cumulativeLines += lineTotal;
    const target = Math.round((amountVnd * cumulativeLines) / sum);
    const part = target - previousTarget;
    previousTarget = target;
    return part;
  });
}

export interface OrderTotals {
  subtotalVnd: number;
  memberDiscountVnd: number;
  shippingFeeVnd: number;
  totalVnd: number;
  /** Member discount per line, in line order (BR-07). */
  lineDiscountsVnd: number[];
}

/** BR-05..BR-09 from priced line totals. Prices include VAT; there is no tax line (D-O4). */
export function computeTotals(input: {
  channel: SalesChannel;
  lineTotalsVnd: readonly number[];
  tier: MemberTier | null;
  shipping: ShippingPolicy;
}): OrderTotals {
  const subtotalVnd = input.lineTotalsVnd.reduce((total, value) => total + value, 0);
  const discount = memberDiscountVnd(subtotalVnd, input.tier);
  const shipping = shippingFeeVnd(input.channel, subtotalVnd, input.shipping);
  return {
    subtotalVnd,
    memberDiscountVnd: discount,
    shippingFeeVnd: shipping,
    totalVnd: Math.max(0, subtotalVnd - discount + shipping),
    lineDiscountsVnd: allocateProportionally(discount, input.lineTotalsVnd),
  };
}

/** Default VND spent per loyalty point (settings may choose 20.000). */
export const DEFAULT_SPEND_PER_POINT_VND = 10000;

/** BR-20: points earned by a completed, paid order at the order's earn rate. */
export const pointsEarned = (totalVnd: number, spendPerPointVnd = DEFAULT_SPEND_PER_POINT_VND) =>
  Math.floor(totalVnd / spendPerPointVnd);

/** M01: the largest manual discount (percent of the amount after member and promotion
 * discounts) each role may give at the POS; other roles may not give one. */
export const MANUAL_DISCOUNT_MAX_PERCENT: Readonly<Record<string, number>> = {
  POS_STAFF: 10,
  BRANCH_MANAGER: 100,
  ADMIN: 100,
};

/** M01: round(base × percent / 100), never more than the base. */
export function manualDiscountVnd(baseVnd: number, percent: number): number {
  if (baseVnd <= 0 || percent <= 0) return 0;
  return Math.min(baseVnd, Math.round((baseVnd * percent) / 100));
}
