/** Order quote shared by Q1, S1 and C1: catalog line prices + member discount + delivery fee. */
import {
  buildCatalogContext,
  priceLines,
  type QuoteLineInput,
} from "../../catalog/domain/pricing.js";
import { orError, type MemberTier, type SalesChannel } from "../domain/order.js";
import {
  computeTotals,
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
): Promise<Member | null> {
  if (!customer?.joinedAt) return null;
  const points = await repo.pointsBalance(customer.id);
  return {
    customerId: customer.id,
    name: customer.fullName,
    phone: customer.phone,
    tier: tierForPoints(points),
    points,
  };
}

export interface PricedOrder {
  branchId: string;
  channel: SalesChannel;
  pricedAt: Date;
  priced: ReturnType<typeof priceLines>;
  member: Member | null;
  totals: OrderTotals;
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
  },
): Promise<PricedOrder> {
  const ctx = buildCatalogContext(await repo.loadCatalog(input.branchId, input.at), input.at);
  const priced = priceLines(
    ctx,
    input.lines.map(({ note: _note, ...line }) => line),
  );
  const totals = computeTotals({
    channel: input.channel,
    lineTotalsVnd: priced.lines.map((line) =>
      line.status === "OK" ? (line.lineTotalVnd ?? 0) : 0,
    ),
    tier: input.member?.tier ?? null,
    shipping: input.shipping,
  });
  return {
    branchId: input.branchId,
    channel: input.channel,
    pricedAt: input.at,
    priced,
    member: input.member,
    totals,
  };
}

/** Response body of Q1 (03 §4); also the `details.quote` of OR_TOTAL_CHANGED. */
export function quoteView(quote: PricedOrder) {
  return {
    branchId: quote.branchId,
    channel: quote.channel,
    pricedAt: quote.pricedAt,
    isValid: quote.priced.isValid,
    lines: quote.priced.lines,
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
    shippingFeeVnd: quote.totals.shippingFeeVnd,
    totalVnd: quote.totals.totalVnd,
  };
}

/** BR-04 and BR-10 before an order is written. */
export function assertOrderable(quote: PricedOrder, expectedTotalVnd: number) {
  if (!quote.priced.isValid)
    throw orError(422, "OR_LINES_INVALID", "Một số món trong đơn không hợp lệ.", {
      lines: quote.priced.lines,
    });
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
