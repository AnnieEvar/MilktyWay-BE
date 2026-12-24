import { describe, expect, it } from "vitest";
import { campaignFigures, scopeLabel } from "../../src/modules/report/domain/campaigns.js";
import { csvCell, csvDocument, csvFileName } from "../../src/modules/report/domain/csv.js";
import { assertExpenseAction, assertExpenseDate } from "../../src/modules/report/domain/expense.js";
import { memberReport, type MemberActivity } from "../../src/modules/report/domain/members.js";
import { addSales, salesTotals, ZERO_SALES } from "../../src/modules/report/domain/metrics.js";
import {
  bucketKey,
  buckets,
  isoWeek,
  presetRange,
  previousRange,
  resolveMonths,
  resolveRange,
} from "../../src/modules/report/domain/period.js";
import {
  branchFlags,
  plFigures,
  type PlCell,
} from "../../src/modules/report/domain/profit-loss.js";

const estimates = { cogsSource: "ACTUAL_OR_ESTIMATED" as const, cogsPercent: 40, taxPercent: 20 };
const code = (fn: () => unknown) => {
  try {
    fn();
    return null;
  } catch (error) {
    return (error as { code: string }).code;
  }
};

describe("report periods (BR-R02, R03, R05)", () => {
  it("resolves ranges and the previous period", () => {
    expect(resolveRange({}, "2026-12-19")).toEqual({ from: "2026-11-20", to: "2026-12-19" });
    expect(previousRange({ from: "2026-12-14", to: "2026-12-15" })).toEqual({
      from: "2026-12-12",
      to: "2026-12-13",
    });
    expect(code(() => resolveRange({ from: "2025-01-01", to: "2026-12-31" }, "2026-12-19"))).toBe(
      "RP_RANGE_TOO_LONG",
    );
    expect(code(() => resolveRange({ from: "2026-12-15", to: "2026-12-14" }, "2026-12-19"))).toBe(
      "VALIDATION_ERROR",
    );
  });

  it("AT-RP-30 compares a month preset with the same first days of the previous month", () => {
    expect(presetRange("month", "2026-03-31")).toEqual({
      current: { from: "2026-03-01", to: "2026-03-31" },
      previous: { from: "2026-02-01", to: "2026-02-28" },
    });
    expect(presetRange("week", "2026-12-16")).toEqual({
      current: { from: "2026-12-14", to: "2026-12-16" },
      previous: { from: "2026-12-07", to: "2026-12-09" },
    });
    expect(presetRange("today", "2026-12-15").previous).toEqual({
      from: "2026-12-14",
      to: "2026-12-14",
    });
  });

  it("builds every bucket with ISO weeks and quarters", () => {
    expect(isoWeek("2026-12-14")).toEqual({ year: 2026, week: 51 });
    expect(bucketKey("week", "2026-12-07")).toBe("2026-W50");
    const weeks = buckets("week", { from: "2026-12-07", to: "2026-12-15" });
    expect(weeks.map((w) => w.key)).toEqual(["2026-W50", "2026-W51"]);
    expect(weeks[0]?.label).toBe("Tuần 50 (07/12–13/12)");
    expect(buckets("hour", { from: "2026-12-14", to: "2026-12-15" })).toHaveLength(24);
    expect(buckets("quarter", { from: "2026-08-15", to: "2026-12-15" }).map((q) => q.key)).toEqual([
      "2026-Q3",
      "2026-Q4",
    ]);
    expect(resolveMonths({ fromMonth: "2026-10", toMonth: "2026-12" }, "2026-12-19")).toEqual([
      "2026-10",
      "2026-11",
      "2026-12",
    ]);
    expect(
      code(() => resolveMonths({ fromMonth: "2025-01", toMonth: "2026-12" }, "2026-12-19")),
    ).toBe("RP_RANGE_TOO_LONG");
  });
});

describe("report figures", () => {
  it("AT-RP-01 computes the sales totals of the fixture", () => {
    const raw = addSales(ZERO_SALES, {
      orderCount: 4,
      gross: 265000,
      memberDiscount: 8900,
      promotionDiscount: 15600,
      shipping: 15000,
      collected: 255500,
      items: 7,
      drinks: 7,
      cancelledCount: 1,
      cancelledValue: 35000,
    });
    expect(salesTotals(raw, 2, estimates)).toMatchObject({
      discountVnd: 24500,
      discountRatePercent: 9.2,
      netSalesVnd: 240500,
      averageOrderVnd: 60125,
      estimatedCogsVnd: 106000,
      grossProfitVnd: 134500,
      drinksPerDay: 3.5,
      drinksPerOrder: 1.8,
      cancelRatePercent: 20,
      refundedVnd: 0,
    });
    // A refund on a completed order lowers net sales, the average order and gross profit.
    expect(salesTotals({ ...raw, refunded: 20500 }, 2, estimates)).toMatchObject({
      refundedVnd: 20500,
      netSalesVnd: 220000,
      averageOrderVnd: 55000,
      grossProfitVnd: 114000,
    });
  });

  it("AT-RP-11 computes a campaign result", () => {
    expect(campaignFigures({ uses: 1, ordersGross: 113000, discount: 15600 }, estimates)).toEqual({
      uses: 1,
      ordersGrossSalesVnd: 113000,
      discountVnd: 15600,
      refundedVnd: 0,
      estimatedCogsVnd: 45200,
      estimatedTaxVnd: 10440,
      afterTaxProfitVnd: 41760,
      returnOnDiscountPercent: 267.7,
    });
    // Bug 13: refunds of the orders are revenue given back.
    expect(
      campaignFigures(
        { uses: 1, ordersGross: 113000, discount: 15600, refunded: 97400 },
        estimates,
      ),
    ).toMatchObject({ refundedVnd: 97400, estimatedTaxVnd: 0, afterTaxProfitVnd: -45200 });
    expect(scopeLabel("ALL", [], 12)).toBe("Toàn chuỗi (12 CN)");
    expect(scopeLabel("EXCLUDE", ["CN03"], 12)).toBe("Trừ CN03");
  });

  it("AT-RP-22/23 estimates tax per (branch, month) cell", () => {
    const rpa: PlCell = {
      branchId: "A",
      month: "2026-12",
      orderCount: 3,
      gross: 226000,
      discount: 20600,
      refunded: 0,
      expenses: { RENT: 1_000_000, PAYROLL: 400_000, UTILITIES: 100_000 },
    };
    const rpb: PlCell = {
      branchId: "B",
      month: "2026-12",
      orderCount: 2,
      gross: 74000,
      discount: 7400,
      refunded: 0,
      expenses: {},
    };
    expect(plFigures([rpa], estimates)).toMatchObject({
      estimatedCogsVnd: 90400,
      expenses: {
        rentVnd: 1_000_000,
        payrollVnd: 400_000,
        utilitiesVnd: 100_000,
        otherVnd: 0,
        totalVnd: 1_500_000,
      },
      promotionCostVnd: 20600,
      totalCostVnd: 1_611_000,
      preTaxProfitVnd: -1_385_000,
      estimatedTaxVnd: 0,
      afterTaxProfitVnd: -1_385_000,
      netMarginPercent: -612.8,
      breakEvenSalesVnd: 2_500_000,
      breakEvenPercent: 9,
    });
    expect(plFigures([rpb], estimates)).toMatchObject({
      preTaxProfitVnd: 37000,
      estimatedTaxVnd: 7400,
      afterTaxProfitVnd: 29600,
      netMarginPercent: 40,
      breakEvenSalesVnd: null,
    });
    expect(plFigures([rpa, rpb], estimates)).toMatchObject({
      grossSalesVnd: 300000,
      preTaxProfitVnd: -1_348_000,
      estimatedTaxVnd: 7400,
      afterTaxProfitVnd: -1_355_400,
    });
    // Refunds on completed orders are a cost of the cell and lower its estimated tax.
    expect(plFigures([{ ...rpb, refunded: 12000 }], estimates)).toMatchObject({
      refundedVnd: 12000,
      totalCostVnd: 29600 + 7400 + 12000,
      preTaxProfitVnd: 25000,
      estimatedTaxVnd: 5000,
      afterTaxProfitVnd: 20000,
    });
  });

  it("AT-RP-28 flags branches", () => {
    const losing = (month: string): PlCell => ({
      branchId: "A",
      month,
      orderCount: 10,
      gross: 100_000,
      discount: 0,
      refunded: 0,
      expenses: { RENT: 1_000_000 },
    });
    const flagsOf = (cells: PlCell[], rangeMonths: string[], today = "2026-12-19") =>
      branchFlags({
        branchId: "A",
        cells: new Map(cells.map((c) => [c.month, c])),
        rangeMonths,
        today,
        lowMarginMonths: 3,
        estimates,
      });
    expect(flagsOf([losing("2026-09"), losing("2026-10"), losing("2026-11")], ["2026-11"])).toEqual(
      ["LOSS", "LOW_MARGIN"],
    );
    const gap = flagsOf([losing("2026-09"), losing("2026-11")], ["2026-10"]);
    expect(gap).toContain("NO_EXPENSES");
    expect(gap).not.toContain("LOW_MARGIN");
    expect(flagsOf([losing("2026-12")], ["2026-12"])).toEqual(["LOSS", "BELOW_BREAK_EVEN"]);
  });

  it("AT-RP-12 counts members, returning orders and weekly retention", () => {
    const member = (
      id: string,
      tier: MemberActivity["tier"],
      net: number,
      first: string,
    ): MemberActivity => ({
      customerId: id,
      name: id,
      phone: "0900000000",
      tier,
      points: 0,
      orderCount: 1,
      netSales: net,
      lastOrderAt: new Date(),
      favoriteBranchId: "B",
      firstOrderDate: first,
      orderDates: ["2026-12-14"],
    });
    const report = memberReport({
      range: { from: "2026-12-14", to: "2026-12-15" },
      memberTiers: ["VIP", "SILVER", "BRONZE"],
      newMembers: 0,
      activity: [
        member("M1", "SILVER", 30000, "2026-12-14"),
        member("M2", "VIP", 35100, "2026-12-01"),
      ],
      guest: { orderCount: 2, netSales: 175400 },
      limit: 20,
    });
    expect(report.summary).toMatchObject({
      activeMembers: 2,
      memberOrders: 2,
      memberNetSalesVnd: 65100,
      returningMemberOrders: 1,
      newOrGuestOrders: 3,
      visitsPerMonth: 15,
    });
    expect(report.retentionByWeek).toEqual([
      {
        week: "2026-W51",
        label: "Tuần 51",
        activeMembers: 2,
        returningMembers: 1,
        ratePercent: 50,
      },
    ]);
    expect(report.byTier.find((t) => t.tier === "VIP")).toMatchObject({
      members: 1,
      netSalesVnd: 35100,
    });
    expect(report.top[0]?.customerId).toBe("M2");
  });
});

describe("report CSV and expenses", () => {
  it("AT-RP-29 quotes cells and neutralises formulas", () => {
    expect(csvCell('Trà "đào", size L')).toBe('"Trà ""đào"", size L"');
    expect(csvCell("=SUM(A1)")).toBe("'=SUM(A1)");
    expect(csvCell(-5000)).toBe("-5000");
    expect(csvDocument(["A", "B"], [[1, "x\ny"]])).toBe('\uFEFFA,B\r\n1,"x\ny"\r\n');
    expect(
      csvFileName("orders", "2026-12-14", "2026-12-15", new Date("2026-12-19T03:05:00Z")),
    ).toBe("orders_2026-12-14_2026-12-15_202612191005.csv");
  });

  it("guards expense dates and transitions", () => {
    expect(code(() => assertExpenseDate("2026-12-20", "2026-12-19"))).toBe(
      "RP_EXPENSE_DATE_INVALID",
    );
    expect(code(() => assertExpenseDate("2025-12-31", "2026-12-19"))).toBe(
      "RP_EXPENSE_DATE_INVALID",
    );
    expect(code(() => assertExpenseAction("APPROVED", "approve"))).toBe("RP_INVALID_STATE");
    expect(code(() => assertExpenseAction("APPROVED", "void"))).toBeNull();
    expect(code(() => assertExpenseAction("PENDING", "void"))).toBe("RP_INVALID_STATE");
  });
});
