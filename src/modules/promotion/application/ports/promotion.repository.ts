/** Data access of the promotion use cases. Implemented with Prisma in infrastructure/. */
import type {
  BranchMode,
  DiscountType,
  PromotionRule,
  PromotionStatus,
  SalesChannel,
  Stacking,
  Usage,
  UsageScope,
} from "../../domain/promotion.js";

export interface Ref {
  id: string;
  code: string;
  name: string;
}

export interface PromotionRecord extends PromotionRule {
  description: string;
  benefit: string;
  naturalRuleText: string;
  product: Ref | null;
  category: Ref | null;
  branches: Ref[];
  createdById: string;
  updatedById: string | null;
  activatedAt: Date | null;
  endedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

/** Writable fields of a promotion (dates `YYYY-MM-DD`, hours `HH:mm`). */
export interface PromotionFields {
  code: string;
  name: string;
  description: string;
  /** M07: display text only; never read by pricing. */
  benefit: string;
  naturalRuleText: string;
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
}

export interface PromotionPatch extends Partial<PromotionFields> {
  status?: PromotionStatus;
  updatedById?: string;
  activatedAt?: Date;
  endedAt?: Date;
}

/** Usage plus the busiest day, for BR-P07. */
export interface UsageSummary extends Usage {
  maxDayCount: number;
  /** Any redemption, RELEASED included. */
  everUsed: boolean;
}

export interface RedemptionRecord {
  id: string;
  status: "APPLIED" | "RELEASED";
  discountVnd: number;
  eligibleSubtotalVnd: number;
  promotionVersion: number;
  order: { id: string; code: string; channel: SalesChannel; status: string; totalVnd: number };
  branch: Ref;
  customer: { id: string; name: string | null } | null;
  businessDate: string;
  createdAt: Date;
  releasedAt: Date | null;
}

/** Reads the promotion pricing needs; usable inside OR's transaction. */
export interface PromotionPricingRepository {
  findRulesByCodes(codes: string[]): Promise<PromotionRule[]>;
  activeBranchIds(): Promise<string[]>;
  /** APPLIED usage seen from one order: its branch, business day and member. */
  usageFor(
    promotionIds: string[],
    view: { businessDate: string; customerId: string | null },
  ): Promise<Map<string, Usage>>;
  /** BR-P18. */
  releaseForOrder(orderId: string, at: Date): Promise<void>;
}

export interface PromotionRepository extends PromotionPricingRepository {
  list(filter: {
    channel?: SalesChannel | undefined;
    q?: string | undefined;
  }): Promise<PromotionRecord[]>;
  find(id: string): Promise<PromotionRecord | null>;
  codeTaken(code: string, exceptId?: string): Promise<boolean>;
  /** The ids among the given that do not exist. */
  missingBranches(ids: string[]): Promise<string[]>;
  productStatus(id: string): Promise<"DRAFT" | "ACTIVE" | "INACTIVE" | null>;
  categoryExists(id: string): Promise<boolean>;
  create(
    fields: PromotionFields & {
      status: PromotionStatus;
      createdById: string;
      activatedAt: Date | null;
    },
  ): Promise<string>;
  /** Conditional on lock_version; false when it moved. Bumps lock_version. */
  update(id: string, lockVersion: number, patch: PromotionPatch): Promise<boolean>;
  /** Only while DRAFT at that lock_version. */
  remove(id: string, lockVersion: number): Promise<boolean>;
  usageSummary(promotionIds: string[], businessDate: string): Promise<Map<string, UsageSummary>>;
  redemptions(
    promotionId: string,
    filter: {
      status?: "APPLIED" | "RELEASED" | undefined;
      branchId?: string | undefined;
      from?: string | undefined;
      to?: string | undefined;
      page: number;
      pageSize: number;
    },
  ): Promise<{ items: RedemptionRecord[]; total: number }>;
  findBranch(id: string): Promise<{ id: string; isActive: boolean } | null>;
  audit(entry: {
    actorId: string;
    targetId: string;
    action: string;
    reason: string;
    details: Record<string, unknown>;
  }): Promise<void>;
}

export interface PromotionUnitOfWork {
  run<T>(work: (repository: PromotionRepository) => Promise<T>): Promise<T>;
}
