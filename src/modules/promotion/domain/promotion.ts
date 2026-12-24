/** Promotion domain model and rules (doc/modules/promotion/01-requirements.md). Pure. */
import { AppError } from "../../../shared/application/errors.js";

export type SalesChannel = "COUNTER" | "TAKEAWAY" | "ONLINE";
export type PromotionStatus = "DRAFT" | "ACTIVE" | "ENDED";
export type EffectiveStatus = "DRAFT" | "SCHEDULED" | "ACTIVE" | "ENDED";
export type DiscountType = "PERCENT" | "FIXED" | "BUY_X_GET_Y";
export type BranchMode = "ALL" | "INCLUDE" | "EXCLUDE";
export type UsageScope = "CHAIN" | "BRANCH" | "DAILY";
export type Stacking = "EXCLUSIVE" | "STACKABLE";

export const salesChannels = ["COUNTER", "TAKEAWAY", "ONLINE"] as const;

export const pmError = (status: number, code: string, message: string, details?: unknown) =>
  new AppError(status, code, message, details);

/** The rule-relevant part of a promotion (dates `YYYY-MM-DD`, hours `HH:mm`, Vietnam time). */
export interface PromotionRule {
  id: string;
  code: string;
  name: string;
  status: PromotionStatus;
  discountType: DiscountType;
  discountValue: number;
  buyQuantity: number | null;
  giftQuantity: number | null;
  productId: string | null;
  categoryId: string | null;
  minQuantity: number;
  channels: SalesChannel[];
  branchMode: BranchMode;
  branchIds: string[];
  startsOn: string;
  endsOn: string;
  hourFrom: string;
  hourTo: string;
  budgetVnd: number;
  usageLimit: number;
  usageScope: UsageScope;
  oncePerMember: boolean;
  stackWithMemberTier: boolean;
  stacking: Stacking;
  priority: number;
  lockVersion: number;
}

/** APPLIED redemptions of one promotion. */
export interface Usage {
  count: number;
  budgetUsedVnd: number;
  byBranch: Record<string, number>;
  /** Redemptions on one business day (the day of the order/read). */
  dayCount: number;
  /** Whether the order's member already has an APPLIED redemption. */
  memberUsed: boolean;
}

export const NO_USAGE: Usage = {
  count: 0,
  budgetUsedVnd: 0,
  byBranch: {},
  dayCount: 0,
  memberUsed: false,
};

/** Vietnam calendar date and clock time of a moment. */
export interface VietnamClock {
  date: string;
  time: string;
}

const clockFormat = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Ho_Chi_Minh",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

export function vietnamClock(at: Date): VietnamClock {
  const parts = Object.fromEntries(clockFormat.formatToParts(at).map((p) => [p.type, p.value]));
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    time: `${parts.hour}:${parts.minute}`,
  };
}

/** BR-P04: whether the promotion applies at a branch. */
export function appliesAtBranch(
  rule: Pick<PromotionRule, "branchMode" | "branchIds">,
  branchId: string,
): boolean {
  if (rule.branchMode === "ALL") return true;
  const listed = rule.branchIds.includes(branchId);
  return rule.branchMode === "INCLUDE" ? listed : !listed;
}

/**
 * BR-P05: the time window is [hourFrom, hourTo). Times have minute precision, so "23:59" is the
 * last value a day can be given and stands for the end of the day: it includes 23:59:00–23:59:59.
 */
const LAST_MINUTE = "23:59";
export const beforeHourTo = (time: string, hourTo: string) =>
  hourTo === LAST_MINUTE ? time <= hourTo : time < hourTo;

/**
 * 01 §4: DRAFT/ENDED as stored; an ACTIVE promotion reads ENDED once past its last day's
 * `hourTo`, out of budget or out of usage capacity, SCHEDULED before its first day.
 * `activeBranchIds` decides when a BRANCH-scoped promotion has no branch left.
 */
export function effectiveStatus(
  rule: PromotionRule,
  usage: Usage,
  now: VietnamClock,
  activeBranchIds: readonly string[],
): EffectiveStatus {
  if (rule.status !== "ACTIVE") return rule.status;
  const pastEnd =
    now.date > rule.endsOn || (now.date === rule.endsOn && !beforeHourTo(now.time, rule.hourTo));
  if (pastEnd || usage.budgetUsedVnd >= rule.budgetVnd) return "ENDED";
  if (rule.usageScope === "CHAIN" && usage.count >= rule.usageLimit) return "ENDED";
  if (rule.usageScope === "BRANCH") {
    const scoped = activeBranchIds.filter((id) => appliesAtBranch(rule, id));
    if (scoped.length > 0 && scoped.every((id) => (usage.byBranch[id] ?? 0) >= rule.usageLimit))
      return "ENDED";
  }
  return now.date < rule.startsOn ? "SCHEDULED" : "ACTIVE";
}

/**
 * BR-P08: turns a promotion on/off at one branch keeping the include/exclude meaning.
 * Returns null when nothing changes.
 */
export function toggleBranch(
  rule: Pick<PromotionRule, "branchMode" | "branchIds">,
  branchId: string,
  enabled: boolean,
): { branchMode: BranchMode; branchIds: string[] } | null {
  if (appliesAtBranch(rule, branchId) === enabled) return null;
  if (rule.branchMode === "ALL") return { branchMode: "EXCLUDE", branchIds: [branchId] };
  const ids = new Set(rule.branchIds);
  const listed = rule.branchMode === "INCLUDE" ? enabled : !enabled;
  if (listed) ids.add(branchId);
  else ids.delete(branchId);
  return { branchMode: rule.branchMode, branchIds: [...ids] };
}

/** BR-P01/BR-P09: trimmed, upper-cased. */
export const normalizeCode = (code: string) => code.trim().toUpperCase();

/** BR-P09: normalised, de-duplicated, request order kept. */
export function normalizeCodes(codes: readonly string[] | undefined): string[] {
  return [...new Set((codes ?? []).map(normalizeCode).filter(Boolean))];
}

/**
 * BR-P07: the highest use of the promotion in its usage scope, to compare with a new limit.
 * `maxDayCount` is the busiest business day.
 */
export function usedInScope(
  rule: Pick<PromotionRule, "usageScope">,
  usage: { count: number; byBranch: Record<string, number>; maxDayCount: number },
): number {
  if (rule.usageScope === "CHAIN") return usage.count;
  if (rule.usageScope === "BRANCH") return Math.max(0, ...Object.values(usage.byBranch));
  return usage.maxDayCount;
}

/** The fields BR-P02..P05 check together; run on the merged promotion (create and update). */
export interface PromotionConfig {
  discountType: DiscountType;
  discountValue: number;
  buyQuantity: number | null;
  giftQuantity: number | null;
  productId: string | null;
  categoryId: string | null;
  branchMode: BranchMode;
  branchIds: readonly string[];
  startsOn: string;
  endsOn: string;
  hourFrom: string;
  hourTo: string;
}

/** Cross-field problems as `{ path, code, message }` (shape of VALIDATION_ERROR details). */
export function configProblems(config: PromotionConfig, options: { requireBranches: boolean }) {
  const problems: { path: string; code: string; message: string }[] = [];
  const add = (path: string, message: string) => problems.push({ path, code: "custom", message });
  const bxgy = config.discountType === "BUY_X_GET_Y";
  if (
    config.discountType === "PERCENT" &&
    !(config.discountValue >= 1 && config.discountValue <= 100)
  )
    add("discountValue", "Giảm phần trăm phải từ 1 đến 100.");
  if (
    config.discountType === "FIXED" &&
    !(config.discountValue >= 1000 && config.discountValue <= 10_000_000)
  )
    add("discountValue", "Giảm tiền phải từ 1.000 đến 10.000.000.");
  if (bxgy && config.discountValue !== 0) add("discountValue", "Mua X tặng Y không dùng mức giảm.");
  if (bxgy && config.buyQuantity === null) add("buyQuantity", "Nhập số ly mua.");
  if (bxgy && config.giftQuantity === null) add("giftQuantity", "Nhập số ly tặng.");
  if (!bxgy && config.buyQuantity !== null) add("buyQuantity", "Chỉ dùng cho mua X tặng Y.");
  if (!bxgy && config.giftQuantity !== null) add("giftQuantity", "Chỉ dùng cho mua X tặng Y.");
  if (config.productId !== null && config.categoryId !== null)
    add("categoryId", "Chỉ chọn một món hoặc một danh mục.");
  if (options.requireBranches && config.branchMode !== "ALL" && config.branchIds.length === 0)
    add("branchIds", "Chọn ít nhất một chi nhánh.");
  if (config.startsOn > config.endsOn) add("endsOn", "Ngày kết thúc phải sau ngày bắt đầu.");
  if (config.hourFrom >= config.hourTo) add("hourTo", "Giờ kết thúc phải sau giờ bắt đầu.");
  return problems;
}
