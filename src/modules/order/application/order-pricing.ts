/**
 * Order quote shared by Q1, S1 and C1: catalog line prices + member discount + promotion codes
 * (module PM) + delivery fee.
 */
import {
  buildCatalogContext,
  priceLines,
  type QuoteLineInput,
} from "../../catalog/domain/pricing.js";
import {
  quotePromotions,
  type PromotionQuote,
} from "../../promotion/application/promotion-pricing.js";
import { pmError } from "../../promotion/domain/promotion.js";
import { businessDate } from "../domain/identity.js";
import { orError, type MemberTier, type SalesChannel } from "../domain/order.js";
import {
  allocateProportionally,
  computeTotals,
  manualDiscountVnd,
  tierForPoints,
  type OrderTotals,
  type ShippingPolicy,
} from "../domain/totals.js";
import type { CustomerRef, OrderRepository } from "./ports/order.repository.js";

export interface OrderLineInput extends QuoteLineInput {
  note?: string | undefined;
}

export interface Member {
  customerId: string;
  name: string | null;
  phone: string;
  tier: MemberTier;
  points: number;
}

/** A customer counts as a member once enrolled (`joinedAt`); the tier follows the balance. */
export async function memberOf(
  repo: OrderRepository,
  customer: CustomerRef | null,
  now?: Date,
): Promise<Member | null> {
  if (!customer?.joinedAt) return null;
  const points = await repo.pointsBalance(customer.id, now);
  return {
    customerId: customer.id,
    name: customer.fullName,
    phone: customer.phone,
    tier: tierForPoints(points),
    points,
  };
}

export interface PricedTotals extends OrderTotals {
  promotionDiscountVnd: number;
  /** M01: manual POS discount, after member and promotion discounts. */
  manualDiscountVnd: number;
  memberDiscountSuppressed: boolean;
}

export interface PricedOrder {
  branchId: string;
  channel: SalesChannel;
  pricedAt: Date;
  priced: ReturnType<typeof priceLines>;
  member: Member | null;
  promotion: PromotionQuote;
  /** `lineDiscountsVnd` = member share + promotion share of each line (BR-P14). */
  totals: PricedTotals;
}

export async function priceOrder(
  repo: OrderRepository,
  input: {
    branchId: string;
    channel: SalesChannel;
    lines: readonly OrderLineInput[];
    member: Member | null;
    at: Date;
    shipping: ShippingPolicy;
    promotionCodes?: readonly string[] | undefined;
    /** M01: percent already checked against the caller's limit. */
    manualDiscountPercent?: number | undefined;
  },
): Promise<PricedOrder> {
  const ctx = buildCatalogContext(await repo.loadCatalog(input.branchId, input.at), input.at);
  const priced = priceLines(
    ctx,
    input.lines.map(({ note: _note, ...line }) => line),
  );
  const lineTotals = priced.lines.map((line) =>
    line.status === "OK" ? (line.lineTotalVnd ?? 0) : 0,
  );
  const base = computeTotals({
    channel: input.channel,
    lineTotalsVnd: lineTotals,
    tier: input.member?.tier ?? null,
    shipping: input.shipping,
  });
  // PM (BR-P13): codes run after the member discount and may switch it off.
  const promotion = await quotePromotions(repo, {
    codes: input.promotionCodes ?? [],
    branchId: input.branchId,
    channel: input.channel,
    at: input.at,
    businessDate: businessDate(input.at),
    member: input.member ? { customerId: input.member.customerId } : null,
    lines: priced.lines.map((line, index) => {
      const productId = line.snapshot?.productId ?? null;
      return {
        productId,
        categoryId: productId ? (ctx.products.get(productId)?.categoryId ?? null) : null,
        quantity: line.quantity,
        lineTotalVnd: lineTotals[index] ?? 0,
        valid: line.status === "OK",
      };
    }),
    memberDiscountVnd: base.memberDiscountVnd,
  });
  const memberDiscountVnd = promotion.memberDiscountVnd;
  // M01: a percent of what is left after member and promotion discounts, spread over the lines.
  const lineNets = lineTotals.map(
    (total, index) =>
      total -
      (promotion.memberLineDiscountsVnd[index] ?? 0) -
      (promotion.promotionLineDiscountsVnd[index] ?? 0),
  );
  const manual = manualDiscountVnd(
    base.subtotalVnd - memberDiscountVnd - promotion.promotionDiscountVnd,
    input.manualDiscountPercent ?? 0,
  );
  const manualLines = allocateProportionally(manual, lineNets);
  return {
    branchId: input.branchId,
    channel: input.channel,
    pricedAt: input.at,
    priced,
    member: input.member,
    promotion,
    totals: {
      ...base,
      memberDiscountVnd,
      memberDiscountSuppressed: promotion.memberDiscountSuppressed,
      promotionDiscountVnd: promotion.promotionDiscountVnd,
      manualDiscountVnd: manual,
      totalVnd: Math.max(
        0,
        base.subtotalVnd -
          memberDiscountVnd -
          promotion.promotionDiscountVnd -
          manual +
          base.shippingFeeVnd,
      ),
      lineDiscountsVnd: lineTotals.map(
        (_total, index) =>
          (promotion.memberLineDiscountsVnd[index] ?? 0) +
          (promotion.promotionLineDiscountsVnd[index] ?? 0) +
          (manualLines[index] ?? 0),
      ),
    },
  };
}

/** Response body of Q1 (03 §4, PM 03 §5.2); also the `details.quote` of OR_TOTAL_CHANGED. */
export function quoteView(quote: PricedOrder) {
  return {
    branchId: quote.branchId,
    channel: quote.channel,
    pricedAt: quote.pricedAt,
    isValid: quote.priced.isValid,
    lines: quote.priced.lines.map((line, index) => ({
      ...line,
      discountVnd: quote.totals.lineDiscountsVnd[index] ?? 0,
    })),
    member: quote.member
      ? {
          customerId: quote.member.customerId,
          name: quote.member.name,
          tier: quote.member.tier,
          points: quote.member.points,
        }
      : null,
    subtotalVnd: quote.totals.subtotalVnd,
    memberDiscountVnd: quote.totals.memberDiscountVnd,
    memberDiscountSuppressed: quote.totals.memberDiscountSuppressed,
    promotionDiscountVnd: quote.totals.promotionDiscountVnd,
    promotions: quote.promotion.promotions,
    manualDiscountVnd: quote.totals.manualDiscountVnd,
    shippingFeeVnd: quote.totals.shippingFeeVnd,
    totalVnd: quote.totals.totalVnd,
  };
}

/** BR-04, BR-P17 and BR-10 before an order is written. */
export function assertOrderable(quote: PricedOrder, expectedTotalVnd: number) {
  if (!quote.priced.isValid)
    throw orError(422, "OR_LINES_INVALID", "Một số món trong đơn không hợp lệ.", {
      lines: quote.priced.lines,
    });
  if (quote.promotion.promotions.some((result) => result.result === "REJECTED"))
    throw pmError(
      422,
      "PM_PROMOTION_REJECTED",
      "Có mã khuyến mãi không áp dụng được cho đơn này.",
      {
        promotions: quote.promotion.promotions,
      },
    );
  if (
    quote.totals.totalVnd !== expectedTotalVnd ||
    quote.priced.lines.some((line) => line.priceChanged)
  )
    throw orError(
      409,
      "OR_TOTAL_CHANGED",
      "Giá đơn hàng đã thay đổi. Vui lòng xem lại trước khi đặt.",
      {
        quote: quoteView(quote),
      },
    );
}
