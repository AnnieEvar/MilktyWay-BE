/** Profit and loss by (branch, month) cell, branch flags (01 §2.2, BR-R09, BR-R13). Pure. */
import { costOfGoods, round1, type Estimates } from "./metrics.js";
import { dayCount, lastDayOfMonth, monthOf } from "./period.js";

export const expenseCategories = [
  "RENT",
  "PAYROLL",
  "UTILITIES",
  "MAINTENANCE",
  "WASTE",
  "SUPPLIES",
] as const;
export type ExpenseCategory = (typeof expenseCategories)[number];

/** Completed sales and approved expenses of one branch in one month. */
export interface PlCell {
  branchId: string;
  month: string;
  orderCount: number;
  gross: number;
  /** Member + promotion discounts. */
  discount: number;
  /** Refunds (PA) on the cell's completed orders. */
  refunded: number;
  /** OR-3 real cost of goods and the gross sales it covers (0 when none). */
  actualCogs?: number;
  costedGross?: number;
  expenses: Partial<Record<ExpenseCategory, number>>;
}

export const emptyCell = (branchId: string, month: string): PlCell => ({
  branchId,
  month,
  orderCount: 0,
  gross: 0,
  discount: 0,
  refunded: 0,
  expenses: {},
});

const expenseTotal = (cell: PlCell) =>
  Object.values(cell.expenses).reduce((sum, value) => sum + (value ?? 0), 0);

const cellCogs = (cell: PlCell, estimates: Estimates) =>
  costOfGoods(cell.gross, cell.actualCogs ?? 0, cell.costedGross ?? 0, estimates.cogsPercent);

/** Tax is estimated per cell, then summed, so every grouping adds up the same (01 §2.2). */
function cellTax(cell: PlCell, estimates: Estimates) {
  const preTax =
    cell.gross - cellCogs(cell, estimates) - expenseTotal(cell) - cell.discount - cell.refunded;
  return preTax > 0 ? Math.round((preTax * estimates.taxPercent) / 100) : 0;
}

/** BranchPlRow-shaped figures of one or more cells. */
export function plFigures(cells: readonly PlCell[], estimates: Estimates) {
  const sum = (pick: (cell: PlCell) => number) =>
    cells.reduce((total, cell) => total + pick(cell), 0);
  const category = (...names: ExpenseCategory[]) =>
    sum((cell) => names.reduce((total, name) => total + (cell.expenses[name] ?? 0), 0));
  const gross = sum((cell) => cell.gross);
  const cogs = sum((cell) => cellCogs(cell, estimates));
  const expenses = {
    rentVnd: category("RENT"),
    payrollVnd: category("PAYROLL"),
    utilitiesVnd: category("UTILITIES"),
    otherVnd: category("MAINTENANCE", "WASTE", "SUPPLIES"),
    totalVnd: sum(expenseTotal),
  };
  const promotionCost = sum((cell) => cell.discount);
  const refunded = sum((cell) => cell.refunded);
  const totalCost = cogs + expenses.totalVnd + promotionCost + refunded;
  const preTax = gross - totalCost;
  const tax = sum((cell) => cellTax(cell, estimates));
  const afterTax = preTax - tax;
  // Gross sales needed to cover operating expenses: expenses / (1 − COGS%), integer-safe.
  const breakEven =
    expenses.totalVnd > 0
      ? Math.ceil((expenses.totalVnd * 100) / (100 - estimates.cogsPercent))
      : null;
  return {
    orderCount: sum((cell) => cell.orderCount),
    grossSalesVnd: gross,
    estimatedCogsVnd: cogs,
    expenses,
    promotionCostVnd: promotionCost,
    refundedVnd: refunded,
    totalCostVnd: totalCost,
    preTaxProfitVnd: preTax,
    estimatedTaxVnd: tax,
    afterTaxProfitVnd: afterTax,
    netMarginPercent: gross === 0 ? null : round1((afterTax / gross) * 100),
    breakEvenSalesVnd: breakEven,
    breakEvenPercent: breakEven === null ? null : round1((gross / breakEven) * 100),
  };
}

export type PlFigures = ReturnType<typeof plFigures>;
export type BranchFlag = "LOSS" | "LOW_MARGIN" | "NO_EXPENSES" | "BELOW_BREAK_EVEN";

/**
 * BR-R13 for one branch. `cells` holds every month of the range plus the `lowMarginMonths` whole
 * months before the current month (missing months count as empty).
 */
export function branchFlags(input: {
  branchId: string;
  cells: ReadonlyMap<string, PlCell>;
  rangeMonths: readonly string[];
  today: string;
  lowMarginMonths: number;
  estimates: Estimates;
}): BranchFlag[] {
  const cell = (month: string) => input.cells.get(month) ?? emptyCell(input.branchId, month);
  const flags: BranchFlag[] = [];
  const range = plFigures(input.rangeMonths.map(cell), input.estimates);
  if (range.afterTaxProfitVnd < 0) flags.push("LOSS");

  const currentMonth = monthOf(input.today);
  const lookback: string[] = [];
  for (let i = input.lowMarginMonths; i >= 1; i -= 1) {
    const [y, m] = currentMonth.split("-").map(Number) as [number, number];
    lookback.push(new Date(Date.UTC(y, m - 1 - i, 1)).toISOString().slice(0, 7));
  }
  const losing = (month: string) => {
    const figures = plFigures([cell(month)], input.estimates);
    return figures.expenses.totalVnd > 0 && figures.afterTaxProfitVnd < 0;
  };
  if (lookback.every(losing)) flags.push("LOW_MARGIN");

  if (input.rangeMonths.some((month) => expenseTotal(cell(month)) === 0)) flags.push("NO_EXPENSES");

  if (input.rangeMonths.includes(currentMonth)) {
    const current = plFigures([cell(currentMonth)], input.estimates);
    const elapsed =
      (dayCount({ from: `${currentMonth}-01`, to: input.today }) /
        dayCount({ from: `${currentMonth}-01`, to: lastDayOfMonth(currentMonth) })) *
      100;
    if (current.breakEvenPercent !== null && current.breakEvenPercent < elapsed)
      flags.push("BELOW_BREAK_EVEN");
  }
  return flags;
}
