/** Sales figures (doc/modules/report/01-requirements.md §2.1). Pure. */

/** One decimal place, half away from zero. */
export const round1 = (value: number) => (Math.sign(value) * Math.round(Math.abs(value) * 10)) / 10;

/** `part / whole × 100` (1 decimal), 0 when the whole is 0. */
export const percentOf = (part: number, whole: number) =>
  whole === 0 ? 0 : round1((part / whole) * 100);

/** BR-R03: change against the previous period, null when it was 0. */
export const changePercent = (current: number, prior: number) =>
  prior === 0 ? null : round1(((current - prior) / prior) * 100);

/** Sums read from the database for one group of orders. */
export interface RawSales {
  orderCount: number;
  gross: number;
  memberDiscount: number;
  promotionDiscount: number;
  /** M01: manual POS discounts. */
  manualDiscount: number;
  /** Refunds (PA) on the group's completed orders, attributed to the order's business date. */
  refunded: number;
  /** Σ real cost of goods (OR-3) of the orders that have one. */
  actualCogs: number;
  /** Gross sales of those orders; the rest of the gross is costed at COGS%. */
  costedGross: number;
  shipping: number;
  collected: number;
  items: number;
  drinks: number;
  cancelledCount: number;
  cancelledValue: number;
}

export const ZERO_SALES: RawSales = {
  orderCount: 0,
  gross: 0,
  memberDiscount: 0,
  promotionDiscount: 0,
  manualDiscount: 0,
  refunded: 0,
  actualCogs: 0,
  costedGross: 0,
  shipping: 0,
  collected: 0,
  items: 0,
  drinks: 0,
  cancelledCount: 0,
  cancelledValue: 0,
};

export function addSales(a: RawSales, b: Partial<RawSales>): RawSales {
  const sum = { ...a };
  for (const key of Object.keys(ZERO_SALES) as (keyof RawSales)[]) sum[key] += b[key] ?? 0;
  return sum;
}

export interface Estimates {
  /** Real cost where the order has one (stock issued at completion), COGS% otherwise. */
  cogsSource: "ACTUAL_OR_ESTIMATED";
  cogsPercent: number;
  taxPercent: number;
}

/** D-R4: estimated cost of goods on gross sales. */
export const estimatedCogs = (gross: number, cogsPercent: number) =>
  Math.round((gross * cogsPercent) / 100);

/** D-R4 with OR-3: real cost of the costed orders + COGS% of the remaining gross. */
export const costOfGoods = (
  gross: number,
  actualCogs: number,
  costedGross: number,
  cogsPercent: number,
) => actualCogs + estimatedCogs(gross - costedGross, cogsPercent);

export function salesTotals(raw: RawSales, days: number, estimates: Estimates) {
  const discount = raw.memberDiscount + raw.promotionDiscount + raw.manualDiscount;
  const net = raw.gross - discount - raw.refunded;
  const cogs = costOfGoods(raw.gross, raw.actualCogs, raw.costedGross, estimates.cogsPercent);
  return {
    orderCount: raw.orderCount,
    itemCount: raw.items,
    drinkCount: raw.drinks,
    drinksPerDay: days > 0 ? round1(raw.drinks / days) : 0,
    drinksPerOrder: raw.orderCount > 0 ? round1(raw.drinks / raw.orderCount) : 0,
    grossSalesVnd: raw.gross,
    memberDiscountVnd: raw.memberDiscount,
    promotionDiscountVnd: raw.promotionDiscount,
    manualDiscountVnd: raw.manualDiscount,
    discountVnd: discount,
    discountRatePercent: percentOf(discount, raw.gross),
    netSalesVnd: net,
    refundedVnd: raw.refunded,
    shippingFeeVnd: raw.shipping,
    collectedVnd: raw.collected,
    averageOrderVnd: raw.orderCount > 0 ? Math.round(net / raw.orderCount) : 0,
    estimatedCogsVnd: cogs,
    actualCogsVnd: raw.actualCogs,
    grossProfitVnd: net - cogs,
    cancelledCount: raw.cancelledCount,
    cancelledValueVnd: raw.cancelledValue,
    cancelRatePercent: percentOf(raw.cancelledCount, raw.orderCount + raw.cancelledCount),
  };
}

export type SalesTotals = ReturnType<typeof salesTotals>;

/** The `changePercent` block of R1/R2. */
export const salesChange = (current: SalesTotals, prior: SalesTotals) => ({
  netSalesVnd: changePercent(current.netSalesVnd, prior.netSalesVnd),
  orderCount: changePercent(current.orderCount, prior.orderCount),
  averageOrderVnd: changePercent(current.averageOrderVnd, prior.averageOrderVnd),
  drinkCount: changePercent(current.drinkCount, prior.drinkCount),
  grossProfitVnd: changePercent(current.grossProfitVnd, prior.grossProfitVnd),
  cancelRatePercent:
    prior.orderCount + prior.cancelledCount === 0
      ? null
      : round1(current.cancelRatePercent - prior.cancelRatePercent),
});
