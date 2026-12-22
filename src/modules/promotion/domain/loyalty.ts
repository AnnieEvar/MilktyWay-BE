/** Member tier and progress from a points balance (doc/modules/promotion/07-members.md §2). Pure. */
import { TIER_DISCOUNTS, TIER_THRESHOLDS, tierForPoints } from "../../order/domain/totals.js";
import type { MemberTier } from "../../order/domain/order.js";

export type { MemberTier };
export const memberTiers = ["BRONZE", "SILVER", "GOLD", "VIP"] as const;

/** Tiers from the lowest, with their point range and discount (BR-06, D-O5). */
export function tierTable() {
  const ascending = [...TIER_THRESHOLDS].sort((a, b) => a.minPoints - b.minPoints);
  return ascending.map((entry, index) => ({
    tier: entry.tier,
    minPoints: entry.minPoints,
    maxPoints: index + 1 < ascending.length ? (ascending[index + 1]?.minPoints ?? 0) - 1 : null,
    flatDiscountVnd: TIER_DISCOUNTS[entry.tier].flatVnd,
    discountPercent: TIER_DISCOUNTS[entry.tier].percent,
  }));
}

/** BR-M03: tier, the next tier and how far the balance is through the current one. */
export function loyaltyStatus(points: number) {
  const balance = Math.max(0, points);
  const tiers = tierTable();
  const tier = tierForPoints(balance);
  const index = tiers.findIndex((entry) => entry.tier === tier);
  const current = tiers[index] ?? tiers[0];
  const next = tiers[index + 1] ?? null;
  const progressPercent = next
    ? Math.min(
        100,
        Math.floor(
          ((balance - (current?.minPoints ?? 0)) * 100) /
            (next.minPoints - (current?.minPoints ?? 0)),
        ),
      )
    : 100;
  return {
    points: balance,
    tier,
    nextTier: next
      ? { tier: next.tier, minPoints: next.minPoints, pointsNeeded: next.minPoints - balance }
      : null,
    progressPercent,
    benefit: {
      flatDiscountVnd: current?.flatDiscountVnd ?? 0,
      discountPercent: current?.discountPercent ?? 0,
    },
  };
}

/** The point range of a tier, to filter members by tier in SQL. */
export function tierRange(tier: MemberTier) {
  const entry = tierTable().find((row) => row.tier === tier);
  return { minPoints: entry?.minPoints ?? 0, maxPoints: entry?.maxPoints ?? null };
}
