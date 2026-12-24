/** Promotion codes on an order: checks, stacking and amounts (01 §5.2, BR-P10..P13). Pure. */
import {
  appliesAtBranch,
  beforeHourTo,
  effectiveStatus,
  NO_USAGE,
  type PromotionRule,
  type SalesChannel,
  type Usage,
  type VietnamClock,
} from "./promotion.js";

export type CodeOutcome = "APPLIED" | "NOT_SELECTED" | "REJECTED";

export interface CodeResult {
  code: string;
  promotionId: string | null;
  name: string | null;
  result: CodeOutcome;
  discountVnd: number;
  eligibleSubtotalVnd: number;
  reason: { code: string; message: string } | null;
}

export interface PricingLine {
  productId: string | null;
  categoryId: string | null;
  quantity: number;
  /** 0 for invalid lines. */
  lineTotalVnd: number;
  valid: boolean;
}

export interface PricingInput {
  /** Normalised codes, request order. */
  codes: readonly string[];
  /** Promotions found for the codes, by code. */
  promotions: ReadonlyMap<string, PromotionRule>;
  /** APPLIED usage of each promotion, by id, seen from this order's branch/day/member. */
  usage: ReadonlyMap<string, Usage>;
  activeBranchIds: readonly string[];
  branchId: string;
  channel: SalesChannel;
  now: VietnamClock;
  hasMember: boolean;
  lines: readonly PricingLine[];
  /** Member tier discount computed by OR (BR-06) before promotions. */
  memberDiscountVnd: number;
}

export interface PricingResult {
  memberDiscountSuppressed: boolean;
  memberDiscountVnd: number;
  memberLineDiscountsVnd: number[];
  promotionDiscountVnd: number;
  promotionLineDiscountsVnd: number[];
  /** One per input code, same order. */
  promotions: CodeResult[];
}

type Reason = { code: string; message: string };
const reason = (code: string, message: string): Reason => ({ code, message });

/**
 * BR-07 style cumulative rounding: the parts always add up to `amount`. Weights of 0 get 0.
 */
export function allocate(amount: number, weights: readonly number[]): number[] {
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  if (amount <= 0 || total <= 0) return weights.map(() => 0);
  let cumulative = 0;
  let previous = 0;
  return weights.map((weight) => {
    cumulative += weight;
    const target = Math.round((amount * cumulative) / total);
    const part = target - previous;
    previous = target;
    return part;
  });
}

const matches = (rule: PromotionRule, line: PricingLine) =>
  line.valid &&
  (rule.productId === null || line.productId === rule.productId) &&
  (rule.categoryId === null || line.categoryId === rule.categoryId);

const eligibleQuantity = (rule: PromotionRule, lines: readonly PricingLine[]) =>
  lines.reduce((sum, line) => sum + (matches(rule, line) ? line.quantity : 0), 0);

/** BR-P10: the first failing check of a code that does not depend on amounts, if any. */
function precheck(rule: PromotionRule, usage: Usage, input: PricingInput): Reason | null {
  if (effectiveStatus(rule, usage, input.now, input.activeBranchIds) !== "ACTIVE")
    return reason("PM_NOT_ACTIVE", "Chương trình chưa bắt đầu hoặc đã kết thúc.");
  if (!appliesAtBranch(rule, input.branchId) || !rule.channels.includes(input.channel))
    return reason("PM_OUT_OF_SCOPE", "Mã không áp dụng tại chi nhánh hoặc kênh bán này.");
  if (input.now.time < rule.hourFrom || !beforeHourTo(input.now.time, rule.hourTo))
    return reason("PM_OUTSIDE_HOURS", `Mã chỉ áp dụng từ ${rule.hourFrom} đến ${rule.hourTo}.`);
  const needed =
    rule.discountType === "BUY_X_GET_Y"
      ? Math.max(rule.minQuantity, (rule.buyQuantity ?? 0) + (rule.giftQuantity ?? 0))
      : rule.minQuantity;
  if (eligibleQuantity(rule, input.lines) < needed)
    return reason("PM_MIN_QUANTITY", `Cần ít nhất ${needed} ly thuộc chương trình.`);
  if (rule.usageScope === "BRANCH" && (usage.byBranch[input.branchId] ?? 0) >= rule.usageLimit)
    return reason("PM_USAGE_EXHAUSTED", "Chương trình đã hết lượt tại chi nhánh này.");
  if (rule.usageScope === "DAILY" && usage.dayCount >= rule.usageLimit)
    return reason("PM_USAGE_EXHAUSTED", "Chương trình đã hết lượt hôm nay.");
  if (rule.oncePerMember && !input.hasMember)
    return reason("PM_MEMBER_REQUIRED", "Mã chỉ dành cho hội viên.");
  if (rule.oncePerMember && usage.memberUsed)
    return reason("PM_ALREADY_USED", "Hội viên đã dùng mã này.");
  return null;
}

/** BR-P13 (b): discount per line of one promotion on what is left of each line. */
function lineDiscounts(rule: PromotionRule, lines: readonly PricingLine[], given: number[]) {
  const remaining = lines.map((line, i) =>
    matches(rule, line) ? Math.max(0, line.lineTotalVnd - (given[i] ?? 0)) : 0,
  );
  const eligibleSubtotal = remaining.reduce((sum, value) => sum + value, 0);
  if (rule.discountType === "PERCENT")
    return {
      eligibleSubtotal,
      parts: allocate(Math.round((eligibleSubtotal * rule.discountValue) / 100), remaining),
    };
  if (rule.discountType === "FIXED")
    return {
      eligibleSubtotal,
      parts: allocate(Math.min(rule.discountValue, eligibleSubtotal), remaining),
    };
  const bundle = (rule.buyQuantity ?? 0) + (rule.giftQuantity ?? 0);
  let free =
    bundle > 0 ? Math.floor(eligibleQuantity(rule, lines) / bundle) * (rule.giftQuantity ?? 0) : 0;
  const parts = lines.map(() => 0);
  const cheapestFirst = lines
    .map((line, index) => ({ line, index }))
    .filter(({ line }) => matches(rule, line))
    .sort(
      (a, b) =>
        (remaining[a.index] ?? 0) / a.line.quantity - (remaining[b.index] ?? 0) / b.line.quantity ||
        a.index - b.index,
    );
  for (const { line, index } of cheapestFirst) {
    if (free === 0) break;
    const cups = Math.min(free, line.quantity);
    const left = remaining[index] ?? 0;
    parts[index] = Math.min(left, Math.round((left * cups) / line.quantity));
    free -= cups;
  }
  return { eligibleSubtotal, parts };
}

/**
 * BR-P12 on codes sorted by priority. An EXCLUSIVE leader is used alone; a STACKABLE leader
 * is combined with every other STACKABLE code, and the EXCLUSIVE codes are left out. The
 * reason always names the EXCLUSIVE code that cannot be combined.
 */
function selectCodes(pool: readonly PromotionRule[]) {
  const [leader] = pool;
  if (!leader) return { selected: [], notSelected: [] };
  if (leader.stacking === "EXCLUSIVE")
    return {
      selected: [leader],
      notSelected: pool.slice(1).map((rule) => ({
        rule,
        why: `Mã ${leader.code} không dùng chung được với mã khác.`,
      })),
    };
  return {
    selected: pool.filter((rule) => rule.stacking === "STACKABLE"),
    notSelected: pool
      .filter((rule) => rule.stacking === "EXCLUSIVE")
      .map((rule) => ({ rule, why: `Mã ${rule.code} không dùng chung được với mã khác.` })),
  };
}

/** BR-P10..P13 for the codes of one order. */
export function pricePromotions(input: PricingInput): PricingResult {
  const results = new Map<string, CodeResult>();
  const candidates: PromotionRule[] = [];
  const blank = (code: string, rule: PromotionRule | undefined): CodeResult => ({
    code,
    promotionId: rule?.id ?? null,
    name: rule?.name ?? null,
    result: "REJECTED",
    discountVnd: 0,
    eligibleSubtotalVnd: 0,
    reason: null,
  });
  const usageOf = (rule: PromotionRule) => input.usage.get(rule.id) ?? NO_USAGE;

  for (const code of input.codes) {
    const rule = input.promotions.get(code);
    if (!rule) {
      results.set(code, {
        ...blank(code, undefined),
        reason: reason("PM_CODE_NOT_FOUND", "Mã khuyến mãi không tồn tại."),
      });
      continue;
    }
    const failed = precheck(rule, usageOf(rule), input);
    if (failed) results.set(code, { ...blank(code, rule), reason: failed });
    else candidates.push(rule);
  }

  // BR-P12: highest priority first; the leading code decides how the codes combine.
  candidates.sort((a, b) => b.priority - a.priority || (a.code < b.code ? -1 : 1));
  // Codes still in the running: a code dropped in BR-P13 (c) leaves it, so the next one in
  // priority order can take its place (an EXCLUSIVE code that failed no longer blocks others).
  let pool = candidates;

  const lineTotals = input.lines.map((line) => (line.valid ? line.lineTotalVnd : 0));
  for (;;) {
    const { selected, notSelected } = selectCodes(pool);
    // BR-P13 (a): member discount, unless an applied code switches it off.
    const suppressed = input.hasMember && selected.some((rule) => !rule.stackWithMemberTier);
    const memberDiscount = suppressed ? 0 : input.memberDiscountVnd;
    const memberLines = allocate(memberDiscount, lineTotals);
    const given = [...memberLines];
    const promotionLines = lineTotals.map(() => 0);
    const failures: { rule: PromotionRule; reason: Reason }[] = [];
    const applied: CodeResult[] = [];

    for (const rule of selected) {
      const { eligibleSubtotal, parts } = lineDiscounts(rule, input.lines, given);
      const amount = parts.reduce((sum, value) => sum + value, 0);
      const usage = usageOf(rule);
      if (amount === 0) {
        failures.push({
          rule,
          reason: reason("PM_NO_DISCOUNT", "Mã không tạo thêm ưu đãi cho giỏ hàng này."),
        });
        continue;
      }
      if (amount > rule.budgetVnd - usage.budgetUsedVnd) {
        failures.push({
          rule,
          reason: reason("PM_BUDGET_EXHAUSTED", "Chương trình không đủ ngân sách cho đơn này."),
        });
        continue;
      }
      parts.forEach((part, i) => {
        given[i] = (given[i] ?? 0) + part;
        promotionLines[i] = (promotionLines[i] ?? 0) + part;
      });
      applied.push({
        ...blank(rule.code, rule),
        result: "APPLIED",
        discountVnd: amount,
        eligibleSubtotalVnd: eligibleSubtotal,
      });
    }

    if (failures.length > 0) {
      // BR-P13 (c): drop the failing codes and price again from (a).
      for (const { rule, reason: why } of failures)
        results.set(rule.code, { ...blank(rule.code, rule), reason: why });
      pool = pool.filter((rule) => !failures.some((f) => f.rule === rule));
      continue;
    }

    for (const { rule, why } of notSelected)
      results.set(rule.code, {
        ...blank(rule.code, rule),
        result: "NOT_SELECTED",
        reason: reason("PM_NOT_STACKABLE", why),
      });
    for (const result of applied) results.set(result.code, result);
    return {
      memberDiscountSuppressed: suppressed,
      memberDiscountVnd: memberDiscount,
      memberLineDiscountsVnd: memberLines,
      promotionDiscountVnd: promotionLines.reduce((sum, value) => sum + value, 0),
      promotionLineDiscountsVnd: promotionLines,
      promotions: input.codes.map((code) => results.get(code) ?? blank(code, undefined)),
    };
  }
}
