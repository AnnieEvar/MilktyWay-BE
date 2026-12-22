import { describe, expect, it } from "vitest";
import { loyaltyStatus, tierRange, tierTable } from "../../src/modules/promotion/domain/loyalty.js";

describe("PM-2 loyalty status", () => {
  it("lists the tiers from the lowest with contiguous point ranges", () => {
    expect(tierTable().map((t) => [t.tier, t.minPoints, t.maxPoints])).toEqual([
      ["BRONZE", 0, 199],
      ["SILVER", 200, 499],
      ["GOLD", 500, 999],
      ["VIP", 1000, null],
    ]);
    expect(tierRange("GOLD")).toEqual({ minPoints: 500, maxPoints: 999 });
  });

  it("computes the next tier and the progress through the current one", () => {
    expect(loyaltyStatus(0)).toMatchObject({
      tier: "BRONZE",
      nextTier: { tier: "SILVER", pointsNeeded: 200 },
      progressPercent: 0,
      benefit: { flatDiscountVnd: 2000, discountPercent: 0 },
    });
    expect(loyaltyStatus(499)).toMatchObject({
      tier: "SILVER",
      nextTier: { tier: "GOLD", pointsNeeded: 1 },
      progressPercent: 99,
    });
    expect(loyaltyStatus(750)).toMatchObject({ tier: "GOLD", progressPercent: 50 });
    expect(loyaltyStatus(1500)).toMatchObject({
      tier: "VIP",
      nextTier: null,
      progressPercent: 100,
      benefit: { discountPercent: 10 },
    });
    // A negative running balance (revoked after expiry) reads as 0.
    expect(loyaltyStatus(-20)).toMatchObject({ points: 0, tier: "BRONZE" });
  });
});
