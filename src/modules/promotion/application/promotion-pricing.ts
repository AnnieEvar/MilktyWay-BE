/** Promotion pricing for OR quotes and orders (03 §6). Runs on OR's repository/transaction. */
import { pricePromotions, type PricingLine, type PricingResult } from "../domain/pricing.js";
import { vietnamClock, type PromotionRule, type SalesChannel } from "../domain/promotion.js";
import type { PromotionPricingRepository } from "./ports/promotion.repository.js";

export interface PromotionQuoteInput {
  /** Normalised codes (normalizeCodes). */
  codes: readonly string[];
  branchId: string;
  channel: SalesChannel;
  at: Date;
  businessDate: string;
  member: { customerId: string } | null;
  lines: readonly PricingLine[];
  memberDiscountVnd: number;
}

export interface PromotionQuote extends PricingResult {
  /** The promotions found for the codes, by code (snapshot for redemptions). */
  rules: ReadonlyMap<string, PromotionRule>;
}

/** One row of `order_promotions` to write with an order (BR-P17). */
export interface RedemptionDraft {
  promotionId: string;
  code: string;
  name: string;
  discountType: PromotionRule["discountType"];
  promotionVersion: number;
  discountVnd: number;
  eligibleSubtotalVnd: number;
}

export async function quotePromotions(
  repository: PromotionPricingRepository,
  input: PromotionQuoteInput,
): Promise<PromotionQuote> {
  const rules = new Map(
    (await repository.findRulesByCodes([...input.codes])).map((rule) => [rule.code, rule]),
  );
  const ids = [...rules.values()].map((rule) => rule.id);
  const [usage, activeBranchIds] = await Promise.all([
    input.codes.length
      ? repository.usageFor(ids, {
          businessDate: input.businessDate,
          customerId: input.member?.customerId ?? null,
        })
      : Promise.resolve(new Map()),
    input.codes.length ? repository.activeBranchIds() : Promise.resolve([]),
  ]);
  const result = pricePromotions({
    codes: input.codes,
    promotions: rules,
    usage,
    activeBranchIds,
    branchId: input.branchId,
    channel: input.channel,
    now: vietnamClock(input.at),
    hasMember: input.member !== null,
    lines: input.lines,
    memberDiscountVnd: input.memberDiscountVnd,
  });
  return { ...result, rules };
}

export function redemptionDrafts(quote: PromotionQuote): RedemptionDraft[] {
  return quote.promotions.flatMap((result) => {
    const rule = quote.rules.get(result.code);
    if (result.result !== "APPLIED" || !rule) return [];
    return [
      {
        promotionId: rule.id,
        code: rule.code,
        name: rule.name,
        discountType: rule.discountType,
        promotionVersion: rule.lockVersion,
        discountVnd: result.discountVnd,
        eligibleSubtotalVnd: result.eligibleSubtotalVnd,
      },
    ];
  });
}
