/** Response shapes of the promotion API (doc/modules/promotion/03-api-contract.md §3). */
import type { EffectiveStatus } from "../domain/promotion.js";
import type { PromotionRecord, UsageSummary } from "./ports/promotion.repository.js";

const base = (record: PromotionRecord, effectiveStatus: EffectiveStatus) => ({
  id: record.id,
  code: record.code,
  name: record.name,
  description: record.description,
  benefit: record.benefit,
  naturalRuleText: record.naturalRuleText,
  status: record.status,
  effectiveStatus,
  discountType: record.discountType,
  discountValue: record.discountValue,
  buyQuantity: record.buyQuantity,
  giftQuantity: record.giftQuantity,
  product: record.product,
  category: record.category,
  minQuantity: record.minQuantity,
  channels: record.channels,
  branchMode: record.branchMode,
  branches: record.branchMode === "ALL" ? [] : record.branches,
  startsOn: record.startsOn,
  endsOn: record.endsOn,
  hourFrom: record.hourFrom,
  hourTo: record.hourTo,
  budgetVnd: record.budgetVnd,
  usageLimit: record.usageLimit,
  usageScope: record.usageScope,
  oncePerMember: record.oncePerMember,
  stackWithMemberTier: record.stackWithMemberTier,
  stacking: record.stacking,
  priority: record.priority,
  lockVersion: record.lockVersion,
  createdAt: record.createdAt,
  updatedAt: record.updatedAt,
});

/** ADMIN (`promotions.manage`): everything, usage of the whole chain. */
export function adminPromotionView(
  record: PromotionRecord,
  usage: UsageSummary,
  effectiveStatus: EffectiveStatus,
) {
  return {
    ...base(record, effectiveStatus),
    usage: {
      count: usage.count,
      budgetUsedVnd: usage.budgetUsedVnd,
      budgetRemainingVnd: Math.max(0, record.budgetVnd - usage.budgetUsedVnd),
      todayCount: usage.dayCount,
      byBranch: Object.entries(usage.byBranch)
        .map(([branchId, count]) => ({ branchId, count }))
        .sort((a, b) => b.count - a.count),
    },
    hasRedemptions: usage.everUsed,
    activatedAt: record.activatedAt,
    endedAt: record.endedAt,
  };
}

/** Branch staff (`promotions.read`): usage counted at their branches only. */
export function branchPromotionView(
  record: PromotionRecord,
  usage: UsageSummary,
  effectiveStatus: EffectiveStatus,
  branchIds: readonly string[],
) {
  return {
    ...base(record, effectiveStatus),
    usage: { count: branchIds.reduce((sum, id) => sum + (usage.byBranch[id] ?? 0), 0) },
  };
}

/** P10: what a cashier or customer may type now; no budget or usage. */
export function availablePromotionView(record: PromotionRecord) {
  return {
    code: record.code,
    name: record.name,
    description: record.description,
    benefit: record.benefit,
    naturalRuleText: record.naturalRuleText,
    discountType: record.discountType,
    discountValue: record.discountValue,
    buyQuantity: record.buyQuantity,
    giftQuantity: record.giftQuantity,
    minQuantity: record.minQuantity,
    product: record.product,
    category: record.category,
    hourTo: record.hourTo,
    endsOn: record.endsOn,
    oncePerMember: record.oncePerMember,
  };
}
