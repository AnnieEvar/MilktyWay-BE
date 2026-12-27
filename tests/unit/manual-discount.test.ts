import { describe, expect, it } from "vitest";
import { manualDiscountAllocation } from "../../src/modules/order/domain/manual-discount.js";

describe("manual discount limits and allocation", () => {
  const policy = { enabled: true, maxPercent: 10, maxAmountVnd: 50_000 };
  it("stays disabled until configured and enforces both caps on remaining value", () => {
    expect(() => manualDiscountAllocation(1, [100_000], { ...policy, enabled: false })).toThrow(
      expect.objectContaining({ code: "OR_MANUAL_DISCOUNT_DISABLED" }),
    );
    expect(() => manualDiscountAllocation(50_001, [1_000_000], policy)).toThrow(
      expect.objectContaining({ code: "OR_MANUAL_DISCOUNT_LIMIT" }),
    );
    expect(() => manualDiscountAllocation(3334, [33333], policy)).toThrow(
      expect.objectContaining({ code: "OR_MANUAL_DISCOUNT_LIMIT" }),
    );
    expect(manualDiscountAllocation(3333, [33333], policy)).toEqual([3333]);
  });
  it("allocates integer VND without losing rounding or discounting a free line", () => {
    const shares = manualDiscountAllocation(2, [1, 2, 0], { ...policy, maxPercent: 100 });
    expect(shares).toEqual([1, 1, 0]);
    expect(shares.reduce((sum, value) => sum + value, 0)).toBe(2);
    expect(() => manualDiscountAllocation(1, [0, 0], policy)).toThrow(
      expect.objectContaining({ code: "OR_MANUAL_DISCOUNT_LIMIT" }),
    );
  });
});
