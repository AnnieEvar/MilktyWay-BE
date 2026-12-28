import { describe, expect, it } from "vitest";
import {
  allocateProportionally,
  computeTotals,
  memberDiscountVnd,
  pointsEarned,
  shippingFeeVnd,
  tierForPoints,
} from "../../src/modules/order/domain/totals.js";
import {
  assertCancelRequestApprovable,
  assertCustomerCanRequestCancel,
  assertExpectedStatus,
  assertStaffCanCancel,
  canRequestCancel,
  derivedViews,
  statusesForViews,
  progressTarget,
  statusesForTab,
} from "../../src/modules/order/domain/lifecycle.js";
import {
  businessDate,
  canonicalJson,
  isUuid,
  normalizePhone,
  orderCode,
  requestHash,
} from "../../src/modules/order/domain/identity.js";

const shipping = { feeVnd: 15000, freeFromVnd: 150000 };
const code = (fn: () => unknown) => {
  try {
    fn();
  } catch (error) {
    return (error as { code: string }).code;
  }
  return null;
};

describe("member tiers and discounts (BR-06)", () => {
  it("maps points balances to tiers on the 200/500/1000 thresholds", () => {
    expect([0, 199, 200, 499, 500, 999, 1000, 1250].map(tierForPoints)).toEqual([
      "BRONZE",
      "BRONZE",
      "SILVER",
      "SILVER",
      "GOLD",
      "GOLD",
      "VIP",
      "VIP",
    ]);
  });

  it("AT-OR-06 rounds percentages and never discounts more than the subtotal", () => {
    expect(memberDiscountVnd(33333, "GOLD")).toBe(1667);
    expect(memberDiscountVnd(1000, "BRONZE")).toBe(1000);
    expect(memberDiscountVnd(78000, "SILVER")).toBe(5000);
    expect(memberDiscountVnd(114000, "VIP")).toBe(11400);
    expect(memberDiscountVnd(114000, null)).toBe(0);
    expect(memberDiscountVnd(0, "VIP")).toBe(0);
  });
});

describe("delivery fee (BR-08)", () => {
  it("charges online orders below the threshold only", () => {
    expect(shippingFeeVnd("ONLINE", 149999, shipping)).toBe(15000);
    expect(shippingFeeVnd("ONLINE", 150000, shipping)).toBe(0);
    expect(shippingFeeVnd("COUNTER", 50000, shipping)).toBe(0);
    expect(shippingFeeVnd("TAKEAWAY", 50000, shipping)).toBe(0);
  });
});

describe("discount allocation (BR-07)", () => {
  it("splits proportionally and always adds up to the amount", () => {
    expect(allocateProportionally(5000, [100000, 0])).toEqual([5000, 0]);
    expect(allocateProportionally(1000, [1, 1, 1])).toEqual([333, 334, 333]);
    expect(allocateProportionally(0, [10, 20])).toEqual([0, 0]);
    for (const [amount, lines] of [
      [11400, [114000]],
      [7777, [39000, 45000, 12000, 1]],
      [3, [5, 5, 5, 5, 5, 5, 5]],
    ] as const) {
      const parts = allocateProportionally(amount, lines);
      expect(parts.reduce((sum, part) => sum + part, 0)).toBe(amount);
      parts.forEach((part, index) => {
        expect(part).toBeGreaterThanOrEqual(0);
        expect(part).toBeLessThanOrEqual(lines[index] as number);
      });
    }
  });
});

describe("order totals (BR-05..09)", () => {
  it("AT-OR-01/02 online without and with a VIP member", () => {
    const base = { channel: "ONLINE" as const, lineTotalsVnd: [114000], shipping };
    expect(computeTotals({ ...base, tier: null })).toMatchObject({
      subtotalVnd: 114000,
      memberDiscountVnd: 0,
      shippingFeeVnd: 15000,
      totalVnd: 129000,
    });
    expect(computeTotals({ ...base, tier: "VIP" })).toMatchObject({
      memberDiscountVnd: 11400,
      totalVnd: 117600,
      lineDiscountsVnd: [11400],
    });
  });

  it("AT-OR-05 counter order with a SILVER member has no delivery fee", () => {
    expect(
      computeTotals({
        channel: "COUNTER",
        lineTotalsVnd: [39000, 39000],
        tier: "SILVER",
        shipping,
      }),
    ).toEqual({
      subtotalVnd: 78000,
      memberDiscountVnd: 5000,
      shippingFeeVnd: 0,
      totalVnd: 73000,
      lineDiscountsVnd: [2500, 2500],
    });
  });

  it("earns one point per 10.000 VND (BR-20)", () => {
    expect([0, 9999, 10000, 117600].map((total) => pointsEarned(total))).toEqual([0, 0, 1, 11]);
    // Settings may choose 20.000 VND per point; the order keeps its rate for later refunds.
    expect([100000, 80000, 19999].map((total) => pointsEarned(total, 20000))).toEqual([5, 4, 0]);
  });
});

describe("state machine (01 §4)", () => {
  it("moves counter orders through the kitchen to completion", () => {
    expect(progressTarget("START", "CONFIRMED", "COUNTER")).toBe("PREPARING");
    expect(progressTarget("READY", "PREPARING", "TAKEAWAY")).toBe("READY");
    expect(progressTarget("COMPLETE", "READY", "COUNTER")).toBe("COMPLETED");
    expect(progressTarget("DISPATCH", "READY", "COUNTER")).toBeNull();
  });

  it("routes online orders through delivery", () => {
    expect(progressTarget("COMPLETE", "READY", "ONLINE")).toBeNull();
    expect(progressTarget("DISPATCH", "READY", "ONLINE")).toBe("DELIVERING");
    expect(progressTarget("COMPLETE", "DELIVERING", "ONLINE")).toBe("COMPLETED");
    expect(progressTarget("START", "PENDING_CONFIRMATION", "ONLINE")).toBeNull();
  });

  it("AT-OR-23 rejects a stale expected status", () => {
    expect(code(() => assertExpectedStatus("PREPARING", "CONFIRMED"))).toBe("OR_STATUS_CHANGED");
    expect(code(() => assertExpectedStatus("CONFIRMED", "CONFIRMED"))).toBeNull();
  });

  it("derives the two QLY axes from the status", () => {
    expect(derivedViews("CONFIRMED", "COUNTER")).toEqual({
      preparation: "WAITING",
      delivery: "PICKUP",
    });
    expect(derivedViews("READY", "ONLINE")).toEqual({ preparation: "READY", delivery: "WAITING" });
    expect(derivedViews("DELIVERING", "ONLINE")).toEqual({
      preparation: null,
      delivery: "DELIVERING",
    });
    expect(derivedViews("COMPLETED", "TAKEAWAY")).toEqual({
      preparation: null,
      delivery: "DELIVERED",
    });
    expect(derivedViews("PENDING_CONFIRMATION", "ONLINE")).toEqual({
      preparation: null,
      delivery: null,
    });
  });

  it("inverts the QLY axes into statuses per channel kind for list filters", () => {
    expect(statusesForViews("WAITING", undefined)).toEqual({
      online: ["CONFIRMED"],
      inStore: ["CONFIRMED"],
    });
    expect(statusesForViews(undefined, "PICKUP")).toEqual({
      online: [],
      inStore: ["CONFIRMED", "PREPARING", "READY"],
    });
    expect(statusesForViews(undefined, "DELIVERING")).toEqual({
      online: ["DELIVERING"],
      inStore: ["DELIVERING"],
    });
    expect(statusesForViews("READY", "WAITING")).toEqual({ online: ["READY"], inStore: [] });
    expect(statusesForViews("PREPARING", "DELIVERED")).toEqual({ online: [], inStore: [] });
  });

  it("groups statuses into customer tabs", () => {
    expect(statusesForTab("ACTIVE")).not.toContain("COMPLETED");
    expect(statusesForTab("ACTIVE")).toContain("DELIVERING");
    expect(statusesForTab("CANCELLED")).toEqual(["CANCELLED"]);
  });
});

describe("cancellation rules (BR-12, BR-15)", () => {
  it("AT-OR-25 lets POS staff cancel only before preparation", () => {
    expect(code(() => assertStaffCanCancel("POS_STAFF", "CONFIRMED", "OUT_OF_STOCK"))).toBeNull();
    expect(code(() => assertStaffCanCancel("POS_STAFF", "PREPARING", "STORE_CANCELLED"))).toBe(
      "OR_CANCEL_FORBIDDEN",
    );
    expect(
      code(() => assertStaffCanCancel("POS_STAFF", "PENDING_CONFIRMATION", "STORE_CANCELLED")),
    ).toBe("OR_CANCEL_FORBIDDEN");
    expect(
      code(() => assertStaffCanCancel("BRANCH_MANAGER", "PREPARING", "STORE_CANCELLED")),
    ).toBeNull();
    expect(
      code(() => assertStaffCanCancel("BRANCH_MANAGER", "PENDING_CONFIRMATION", "OUT_OF_STOCK")),
    ).toBeNull();
  });

  it("AT-OR-27 allows DELIVERY_FAILED only while delivering", () => {
    expect(
      code(() => assertStaffCanCancel("POS_STAFF", "DELIVERING", "DELIVERY_FAILED")),
    ).toBeNull();
    expect(code(() => assertStaffCanCancel("POS_STAFF", "DELIVERING", "STORE_CANCELLED"))).toBe(
      "OR_CANCEL_FORBIDDEN",
    );
    expect(code(() => assertStaffCanCancel("BRANCH_MANAGER", "READY", "DELIVERY_FAILED"))).toBe(
      "OR_CANCEL_FORBIDDEN",
    );
  });

  it("never cancels finished or unpaid-prepay orders", () => {
    for (const status of ["COMPLETED", "CANCELLED", "AWAITING_PAYMENT"] as const)
      expect(code(() => assertStaffCanCancel("BRANCH_MANAGER", status, "STORE_CANCELLED"))).toBe(
        "OR_INVALID_TRANSITION",
      );
  });

  it("AT-OR-28/29 customer requests only before preparation, one at a time", () => {
    expect(canRequestCancel("CONFIRMED", false)).toBe(true);
    expect(canRequestCancel("CONFIRMED", true)).toBe(false);
    expect(canRequestCancel("PREPARING", false)).toBe(false);
    expect(code(() => assertCustomerCanRequestCancel("CONFIRMED", true))).toBe(
      "OR_CANCEL_REQUEST_PENDING",
    );
    expect(code(() => assertCustomerCanRequestCancel("READY", false))).toBe(
      "OR_CANCEL_NOT_ALLOWED",
    );
    expect(code(() => assertCancelRequestApprovable("PREPARING"))).toBe("OR_CANCEL_NOT_ALLOWED");
    expect(code(() => assertCancelRequestApprovable("PENDING_CONFIRMATION"))).toBeNull();
  });
});

describe("codes, dates, phones and idempotency", () => {
  it("AT-OR-35 numbers orders per Vietnam calendar day", () => {
    // 2026-12-04 17:30 UTC is already 2026-12-05 00:30 in Vietnam.
    expect(businessDate(new Date("2026-12-04T16:59:59Z"))).toBe("2026-12-04");
    expect(businessDate(new Date("2026-12-04T17:30:00Z"))).toBe("2026-12-05");
    expect(orderCode("CN01", "2026-12-04", 12)).toBe("CN01-261204-0012");
    expect(orderCode("CN12", "2027-01-31", 1234)).toBe("CN12-270131-1234");
    expect(() => orderCode("CN01", "2026-12-04", 0)).toThrow();
  });

  it("normalises Vietnamese phone numbers", () => {
    expect(normalizePhone("0903 123 456")).toBe("0903123456");
    expect(normalizePhone("+84 903-123-456")).toBe("0903123456");
    expect(normalizePhone("84903123456")).toBe("0903123456");
    expect(normalizePhone("(090) 312.3456")).toBe("0903123456");
    expect(normalizePhone("123")).toBeNull();
    expect(normalizePhone("1903123456")).toBeNull();
  });

  it("hashes equal content equally whatever the key order, per caller", () => {
    expect(canonicalJson({ b: 1, a: [{ d: 2, c: undefined }] })).toBe('{"a":[{"d":2}],"b":1}');
    const body = { lines: [{ variantId: "v", quantity: 2 }], note: "" };
    const reordered = { note: "", lines: [{ quantity: 2, variantId: "v" }] };
    expect(requestHash("customer:1", body)).toBe(requestHash("customer:1", reordered));
    expect(requestHash("customer:1", body)).not.toBe(requestHash("customer:2", body));
    expect(requestHash("guest", body)).not.toBe(
      requestHash("guest", { ...body, lines: [{ variantId: "v", quantity: 3 }] }),
    );
  });

  it("accepts only UUID idempotency keys", () => {
    expect(isUuid("3f1c2b6e-8d4a-4c3b-9e2f-1a2b3c4d5e6f")).toBe(true);
    expect(isUuid("seed-order-0001")).toBe(false);
  });
});

describe("RET line return amounts", () => {
  it("shares what is really left, so a rejected return never strands a dong", async () => {
    const { lineReturnAmount, NO_USE } = await import("../../src/modules/order/domain/returns.js");
    // 3 cups, 102.000 − 2.000 = 100.000 net.
    const a = lineReturnAmount(100000, 3, NO_USE, 1);
    const b = lineReturnAmount(100000, 3, { ...NO_USE, held: 1, heldVnd: a }, 1);
    expect([a, b]).toEqual([33333, 33334]);
    // A is rejected, B completed: the last 2 cups refund exactly the rest.
    const rest = lineReturnAmount(100000, 3, { ...NO_USE, returned: 1, returnedVnd: b }, 2);
    expect(rest).toBe(66666);
    expect(b + rest).toBe(100000);
  });
});
