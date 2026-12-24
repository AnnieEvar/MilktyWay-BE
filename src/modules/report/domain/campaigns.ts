/** Promotion campaign results (doc/modules/report/01-requirements.md §2.3). Pure. */
import { estimatedCogs, round1, type Estimates } from "./metrics.js";

export function campaignFigures(
  input: { uses: number; ordersGross: number; discount: number; refunded?: number },
  estimates: Estimates,
) {
  const refunded = input.refunded ?? 0;
  const cogs = estimatedCogs(input.ordersGross, estimates.cogsPercent);
  // Refunded money is revenue given back, as in the P&L; the goods were still used.
  const preTax = input.ordersGross - input.discount - refunded - cogs;
  const tax = preTax > 0 ? Math.round((preTax * estimates.taxPercent) / 100) : 0;
  const afterTax = preTax - tax;
  return {
    uses: input.uses,
    ordersGrossSalesVnd: input.ordersGross,
    discountVnd: input.discount,
    refundedVnd: refunded,
    estimatedCogsVnd: cogs,
    estimatedTaxVnd: tax,
    afterTaxProfitVnd: afterTax,
    returnOnDiscountPercent:
      input.discount === 0 ? null : round1((afterTax / input.discount) * 100),
  };
}

/** "Toàn chuỗi (12 CN)", "CN01, CN02", "Trừ CN03". */
export function scopeLabel(
  branchMode: "ALL" | "INCLUDE" | "EXCLUDE",
  branchCodes: readonly string[],
  activeBranchCount: number,
) {
  if (branchMode === "ALL") return `Toàn chuỗi (${activeBranchCount} CN)`;
  if (branchCodes.length === 0)
    return branchMode === "INCLUDE" ? "Chưa áp dụng" : `Toàn chuỗi (${activeBranchCount} CN)`;
  return branchMode === "INCLUDE" ? branchCodes.join(", ") : `Trừ ${branchCodes.join(", ")}`;
}
