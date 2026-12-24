import { describe, expect, it } from "vitest";
import {
  allocate,
  pricePromotions,
  type PricingInput,
} from "../../src/modules/promotion/domain/pricing.js";
import {
  appliesAtBranch,
  effectiveStatus,
  normalizeCodes,
  NO_USAGE,
  toggleBranch,
  vietnamClock,
  type PromotionRule,
} from "../../src/modules/promotion/domain/promotion.js";

// doc/modules/promotion/04 §2: the standard cart is TS01-M × 2 + TT01-M × 1.
const MILK_TEA = "cat-milk-tea";
const FRUIT_TEA = "cat-fruit-tea";
const cart = [
  { productId: "TS01", categoryId: MILK_TEA, quantity: 2, lineTotalVnd: 78000, valid: true },
  { productId: "TT01", categoryId: FRUIT_TEA, quantity: 1, lineTotalVnd: 35000, valid: true },
];
const now = { date: "2026-12-15", time: "12:00" };

const rule = (overrides: Partial<PromotionRule>): PromotionRule => ({
  id: overrides.code ?? "id",
  code: "CODE",
  name: "Promotion",
  status: "ACTIVE",
  discountType: "PERCENT",
  discountValue: 10,
  buyQuantity: null,
  giftQuantity: null,
  productId: null,
  categoryId: null,
  minQuantity: 1,
  channels: ["COUNTER", "TAKEAWAY", "ONLINE"],
  branchMode: "ALL",
  branchIds: [],
  startsOn: "2026-12-01",
  endsOn: "2027-12-31",
  hourFrom: "00:00",
  hourTo: "23:59",
  budgetVnd: 5_000_000,
  usageLimit: 1000,
  usageScope: "CHAIN",
  oncePerMember: false,
  stackWithMemberTier: true,
  stacking: "STACKABLE",
  priority: 1,
  lockVersion: 0,
  ...overrides,
});

const TRASUA20 = rule({
  id: "p-trasua",
  code: "TRASUA20",
  discountValue: 20,
  categoryId: MILK_TEA,
  priority: 3,
});
const MUA2TANG1 = rule({
  id: "p-mua2",
  code: "MUA2TANG1",
  discountType: "BUY_X_GET_Y",
  discountValue: 0,
  buyQuantity: 2,
  giftQuantity: 1,
  channels: ["COUNTER", "TAKEAWAY"],
  branchMode: "INCLUDE",
  branchIds: ["CN01", "CN02"],
  usageScope: "BRANCH",
  usageLimit: 100,
  stacking: "EXCLUSIVE",
  stackWithMemberTier: false,
  priority: 5,
});

const input = (overrides: Partial<PricingInput>): PricingInput => ({
  codes: [],
  promotions: new Map([TRASUA20, MUA2TANG1].map((p) => [p.code, p])),
  usage: new Map(),
  activeBranchIds: ["CN01", "CN02", "CN03"],
  branchId: "CN01",
  channel: "COUNTER",
  now,
  hasMember: false,
  lines: cart,
  memberDiscountVnd: 0,
  ...overrides,
});

describe("promotion pricing (BR-P10..P13)", () => {
  it("AT-PM-01 discounts only the milk tea lines", () => {
    const result = pricePromotions(input({ codes: ["TRASUA20"] }));
    expect(result.promotions[0]).toMatchObject({ result: "APPLIED", discountVnd: 15600 });
    expect(result.promotionLineDiscountsVnd).toEqual([15600, 0]);
  });

  it("AT-PM-02 applies the member discount first, then the code on what is left", () => {
    const result = pricePromotions(
      input({ codes: ["TRASUA20"], hasMember: true, memberDiscountVnd: 5000 }),
    );
    expect(result.memberLineDiscountsVnd).toEqual([3451, 1549]);
    expect(result.promotionDiscountVnd).toBe(14910);
    expect(113000 - result.memberDiscountVnd - result.promotionDiscountVnd).toBe(93090);
  });

  it("AT-PM-03 gives the cheapest cup away", () => {
    const result = pricePromotions(input({ codes: ["MUA2TANG1"] }));
    expect(result.promotionLineDiscountsVnd).toEqual([0, 35000]);
  });

  it("AT-PM-04 keeps only the first code when one is exclusive", () => {
    const result = pricePromotions(input({ codes: ["TRASUA20", "MUA2TANG1"] }));
    expect(result.promotions.map((p) => p.result)).toEqual(["NOT_SELECTED", "APPLIED"]);
    expect(result.promotions[0]?.reason?.code).toBe("PM_NOT_STACKABLE");
    expect(result.promotionDiscountVnd).toBe(35000);
  });

  describe("BR-P12 stacking (bug 10)", () => {
    const HI = rule({ id: "p-hi", code: "STACK_HI", priority: 5, discountValue: 10 });
    const MID = rule({
      id: "p-mid",
      code: "STACK_MID",
      priority: 3,
      discountType: "FIXED",
      discountValue: 5000,
    });
    const LOW = rule({
      id: "p-low",
      code: "EXCL_LOW",
      priority: 1,
      stacking: "EXCLUSIVE",
      discountValue: 5,
    });
    const promotions = new Map([HI, MID, LOW].map((p) => [p.code, p]));

    it("keeps the stackable codes when the exclusive one has a lower priority", () => {
      const result = pricePromotions(
        input({ codes: ["STACK_HI", "STACK_MID", "EXCL_LOW"], promotions }),
      );
      expect(result.promotions.map((p) => p.result)).toEqual([
        "APPLIED",
        "APPLIED",
        "NOT_SELECTED",
      ]);
      expect(result.promotions[2]?.reason).toMatchObject({
        code: "PM_NOT_STACKABLE",
        message: "Mã EXCL_LOW không dùng chung được với mã khác.",
      });
      // 10% of 113.000, then 5.000 on what is left.
      expect(result.promotionDiscountVnd).toBe(11300 + 5000);
    });

    it("uses an exclusive leader alone and names it", () => {
      const TOP = { ...LOW, id: "p-top", code: "EXCL_TOP", priority: 9 };
      const result = pricePromotions(
        input({
          codes: ["STACK_HI", "EXCL_TOP"],
          promotions: new Map([HI, TOP].map((p) => [p.code, p])),
        }),
      );
      expect(result.promotions.map((p) => p.result)).toEqual(["NOT_SELECTED", "APPLIED"]);
      expect(result.promotions[0]?.reason?.message).toBe(
        "Mã EXCL_TOP không dùng chung được với mã khác.",
      );
    });

    it("falls back to the next code when the leader fails", () => {
      const BROKE = { ...HI, id: "p-broke", code: "BROKE", priority: 9 };
      const usage = new Map([["p-broke", { ...NO_USAGE, budgetUsedVnd: BROKE.budgetVnd - 1 }]]);
      const result = pricePromotions(
        input({
          codes: ["BROKE", "EXCL_LOW"],
          promotions: new Map([BROKE, LOW].map((p) => [p.code, p])),
          usage,
        }),
      );
      expect(result.promotions[0]).toMatchObject({
        result: "REJECTED",
        reason: { code: "PM_BUDGET_EXHAUSTED" },
      });
      expect(result.promotions[1]).toMatchObject({ result: "APPLIED", discountVnd: 5650 });
      expect(result.promotionDiscountVnd).toBe(5650);
    });

    it("falls back from a failing exclusive leader to the stackable codes", () => {
      const EMPTY = {
        ...LOW,
        id: "p-empty",
        code: "EXCL_EMPTY",
        priority: 9,
        categoryId: "cat-none",
        minQuantity: 0,
      };
      const result = pricePromotions(
        input({
          codes: ["EXCL_EMPTY", "STACK_HI", "STACK_MID"],
          promotions: new Map([EMPTY, HI, MID].map((p) => [p.code, p])),
        }),
      );
      expect(result.promotions.map((p) => [p.result, p.reason?.code ?? null])).toEqual([
        ["REJECTED", "PM_NO_DISCOUNT"],
        ["APPLIED", null],
        ["APPLIED", null],
      ]);
    });
  });

  it("BR-P05 treats 23:59 as the end of the day (bug 11)", () => {
    const allDay = new Map([["TRASUA20", TRASUA20]]);
    const last = { date: TRASUA20.endsOn, time: "23:59" };
    const result = pricePromotions(input({ codes: ["TRASUA20"], promotions: allDay, now: last }));
    expect(result.promotions[0]?.result).toBe("APPLIED");
    expect(effectiveStatus(TRASUA20, NO_USAGE, last, ["CN01"])).toBe("ACTIVE");
    expect(
      effectiveStatus(
        { ...TRASUA20, hourTo: "22:00" },
        NO_USAGE,
        {
          date: TRASUA20.endsOn,
          time: "22:00",
        },
        ["CN01"],
      ),
    ).toBe("ENDED");
  });

  it("AT-PM-05 switches the member discount off", () => {
    const result = pricePromotions(
      input({ codes: ["MUA2TANG1"], hasMember: true, memberDiscountVnd: 5000 }),
    );
    expect(result).toMatchObject({ memberDiscountSuppressed: true, memberDiscountVnd: 0 });
    expect(result.promotionDiscountVnd).toBe(35000);
  });

  it("rejects codes with the reason of the first failing check", () => {
    const at = (overrides: Partial<PricingInput>, code: string) =>
      pricePromotions(input({ codes: [code], ...overrides })).promotions[0]?.reason?.code;
    expect(at({}, "NOPE")).toBe("PM_CODE_NOT_FOUND");
    expect(at({ branchId: "CN03" }, "MUA2TANG1")).toBe("PM_OUT_OF_SCOPE");
    expect(at({ channel: "ONLINE" }, "MUA2TANG1")).toBe("PM_OUT_OF_SCOPE");
    expect(at({ lines: cart.slice(0, 1) }, "MUA2TANG1")).toBe("PM_MIN_QUANTITY");
    const evening = rule({ id: "p-eve", code: "EVENING", hourFrom: "18:00", hourTo: "22:00" });
    const eveningOnly = { promotions: new Map([["EVENING", evening]]) };
    expect(at({ ...eveningOnly, now: { date: "2026-12-15", time: "22:00" } }, "EVENING")).toBe(
      "PM_OUTSIDE_HOURS",
    );
    expect(
      at({ ...eveningOnly, now: { date: "2026-12-15", time: "21:59" } }, "EVENING"),
    ).toBeUndefined();
    const draft = rule({ code: "DRAFT", status: "DRAFT" });
    expect(at({ promotions: new Map([["DRAFT", draft]]) }, "DRAFT")).toBe("PM_NOT_ACTIVE");
    const branchFull = new Map([["p-mua2", { ...NO_USAGE, byBranch: { CN01: 100 } }]]);
    expect(at({ usage: branchFull }, "MUA2TANG1")).toBe("PM_USAGE_EXHAUSTED");
    expect(at({ usage: branchFull, branchId: "CN02" }, "MUA2TANG1")).toBeUndefined();
  });

  it("requires a member once per member", () => {
    const once = rule({ id: "p-once", code: "ONCE", oncePerMember: true });
    const promotions = new Map([["ONCE", once]]);
    const reasonOf = (overrides: Partial<PricingInput>) =>
      pricePromotions(input({ codes: ["ONCE"], promotions, ...overrides })).promotions[0]?.reason
        ?.code;
    expect(reasonOf({})).toBe("PM_MEMBER_REQUIRED");
    expect(reasonOf({ hasMember: true })).toBeUndefined();
    expect(
      reasonOf({
        hasMember: true,
        usage: new Map([["p-once", { ...NO_USAGE, memberUsed: true }]]),
      }),
    ).toBe("PM_ALREADY_USED");
  });

  it("AT-PM-12 frees one of three cups on a single line", () => {
    const result = pricePromotions(
      input({
        codes: ["MUA2TANG1"],
        lines: [
          {
            productId: "TT01",
            categoryId: FRUIT_TEA,
            quantity: 3,
            lineTotalVnd: 105000,
            valid: true,
          },
        ],
      }),
    );
    expect(result.promotionDiscountVnd).toBe(35000);
  });

  it("AT-PM-13 stacks codes by priority on what is left, never above a line", () => {
    const fixed = rule({
      id: "p-fixed",
      code: "FIXED",
      discountType: "FIXED",
      discountValue: 50000,
      priority: 2,
    });
    const percent = rule({ id: "p-pct", code: "PCT", discountValue: 50, priority: 4 });
    const result = pricePromotions(
      input({
        codes: ["FIXED", "PCT"],
        promotions: new Map([
          ["FIXED", fixed],
          ["PCT", percent],
        ]),
      }),
    );
    // PCT first: 50% of 113 000 = 56 500; FIXED then 50 000 on the 56 500 left.
    expect(result.promotions.map((p) => p.discountVnd)).toEqual([50000, 56500]);
    expect(result.promotionLineDiscountsVnd.reduce((a, b) => a + b, 0)).toBe(106500);
    result.promotionLineDiscountsVnd.forEach((value, i) =>
      expect(value).toBeLessThanOrEqual(cart[i]?.lineTotalVnd ?? 0),
    );
  });

  it("AT-PM-14 drops a code that adds nothing and prices again", () => {
    const all = rule({ id: "p-all", code: "ALL", discountValue: 100, priority: 5 });
    const fixed = rule({
      id: "p-fixed",
      code: "FIXED",
      discountType: "FIXED",
      discountValue: 50000,
    });
    const result = pricePromotions(
      input({
        codes: ["ALL", "FIXED"],
        promotions: new Map([
          ["ALL", all],
          ["FIXED", fixed],
        ]),
      }),
    );
    expect(result.promotions.map((p) => [p.result, p.reason?.code ?? null])).toEqual([
      ["APPLIED", null],
      ["REJECTED", "PM_NO_DISCOUNT"],
    ]);
    expect(result.promotionDiscountVnd).toBe(113000);
  });

  it("rejects a code whose amount exceeds the budget left", () => {
    const usage = new Map([["p-trasua", { ...NO_USAGE, budgetUsedVnd: 4_990_000 }]]);
    const result = pricePromotions(input({ codes: ["TRASUA20"], usage }));
    expect(result.promotions[0]?.reason?.code).toBe("PM_BUDGET_EXHAUSTED");
    expect(result.promotionDiscountVnd).toBe(0);
  });
});

describe("promotion rules", () => {
  it("derives the effective status", () => {
    const status = (overrides: Partial<PromotionRule>, usage = NO_USAGE, at = now) =>
      effectiveStatus(rule(overrides), usage, at, ["CN01", "CN02"]);
    expect(status({ status: "DRAFT" })).toBe("DRAFT");
    expect(status({ startsOn: "2026-12-20" })).toBe("SCHEDULED");
    expect(status({})).toBe("ACTIVE");
    expect(status({ endsOn: "2026-12-15", hourTo: "12:00" })).toBe("ENDED");
    expect(status({ budgetVnd: 1000 }, { ...NO_USAGE, budgetUsedVnd: 1000 })).toBe("ENDED");
    expect(status({ usageLimit: 2 }, { ...NO_USAGE, count: 2 })).toBe("ENDED");
    const branch = { usageScope: "BRANCH" as const, usageLimit: 1 };
    expect(status(branch, { ...NO_USAGE, byBranch: { CN01: 1 } })).toBe("ACTIVE");
    expect(status(branch, { ...NO_USAGE, byBranch: { CN01: 1, CN02: 1 } })).toBe("ENDED");
  });

  it("toggles a branch keeping include/exclude (BR-P08)", () => {
    expect(toggleBranch({ branchMode: "ALL", branchIds: [] }, "CN02", false)).toEqual({
      branchMode: "EXCLUDE",
      branchIds: ["CN02"],
    });
    expect(
      toggleBranch({ branchMode: "INCLUDE", branchIds: ["CN01", "CN02"] }, "CN02", false),
    ).toEqual({
      branchMode: "INCLUDE",
      branchIds: ["CN01"],
    });
    expect(toggleBranch({ branchMode: "EXCLUDE", branchIds: ["CN02"] }, "CN02", true)).toEqual({
      branchMode: "EXCLUDE",
      branchIds: [],
    });
    expect(toggleBranch({ branchMode: "INCLUDE", branchIds: ["CN01"] }, "CN01", true)).toBeNull();
    expect(appliesAtBranch({ branchMode: "EXCLUDE", branchIds: ["CN02"] }, "CN01")).toBe(true);
  });

  it("normalises codes and reads Vietnam time", () => {
    expect(normalizeCodes([" trasua20 ", "TRASUA20", "mua2tang1"])).toEqual([
      "TRASUA20",
      "MUA2TANG1",
    ]);
    expect(vietnamClock(new Date("2026-12-15T17:30:00.000Z"))).toEqual({
      date: "2026-12-16",
      time: "00:30",
    });
    expect(allocate(5000, [78000, 35000])).toEqual([3451, 1549]);
  });
});
