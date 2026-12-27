import { Prisma, type PrismaClient } from "../../../generated/prisma/client.js";
import { AppError, notFound } from "../../../shared/application/errors.js";
import type { PromotionRule } from "../domain/promotion.js";
import type {
  PromotionPatch,
  PromotionRecord,
  PromotionRepository,
  PromotionUnitOfWork,
  RedemptionRecord,
  UsageSummary,
} from "../application/ports/promotion.repository.js";

type Database = PrismaClient | Prisma.TransactionClient;

const ref = { select: { id: true, code: true, name: true } } as const;
const recordInclude = {
  product: ref,
  category: ref,
  branches: { include: { branch: ref } },
} as const;
type RecordRow = Prisma.PromotionGetPayload<{ include: typeof recordInclude }>;
type RuleRow = Prisma.PromotionGetPayload<{ include: { branches: true } }>;

/** `@db.Date` ↔ `YYYY-MM-DD`. */
const toDate = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const fromDate = (date: Date) => date.toISOString().slice(0, 10);

function toRule(row: RuleRow): PromotionRule {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    status: row.status,
    discountType: row.discountType,
    discountValue: row.discountValue,
    buyQuantity: row.buyQuantity,
    giftQuantity: row.giftQuantity,
    productId: row.productId,
    categoryId: row.categoryId,
    minQuantity: row.minQuantity,
    channels: row.channels,
    branchMode: row.branchMode,
    branchIds: row.branches.map((b) => b.branchId).sort(),
    startsOn: fromDate(row.startsOn),
    endsOn: fromDate(row.endsOn),
    hourFrom: row.hourFrom,
    hourTo: row.hourTo,
    budgetVnd: row.budgetVnd,
    usageLimit: row.usageLimit,
    usageScope: row.usageScope,
    oncePerMember: row.oncePerMember,
    stackWithMemberTier: row.stackWithMemberTier,
    stacking: row.stacking,
    priority: row.priority,
    lockVersion: row.lockVersion,
  };
}

function toRecord(row: RecordRow): PromotionRecord {
  const branches = row.branches.map((b) => b.branch).sort((a, b) => a.code.localeCompare(b.code));
  return {
    ...toRule({ ...row, branches: row.branches }),
    description: row.description,
    benefit: row.benefit,
    naturalRuleText: row.naturalRuleText,
    product: row.product,
    category: row.category,
    branches,
    createdById: row.createdById,
    updatedById: row.updatedById,
    activatedAt: row.activatedAt,
    endedAt: row.endedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

/** Writes scalar fields; branch rows are replaced when `branchIds` is given. */
function scalarData(patch: PromotionPatch) {
  const { startsOn, endsOn, ...rest } = patch;
  return Object.fromEntries(
    Object.entries({
      ...rest,
      ...(startsOn !== undefined ? { startsOn: toDate(startsOn) } : {}),
      ...(endsOn !== undefined ? { endsOn: toDate(endsOn) } : {}),
    }).filter(([key, value]) => value !== undefined && key !== "branchIds"),
  );
}

export function createPrismaPromotionRepository(db: Database): PromotionRepository {
  async function grouped(
    promotionIds: string[],
    where: Prisma.OrderPromotionWhereInput,
  ): Promise<Map<string, number>> {
    if (promotionIds.length === 0) return new Map();
    const rows = await db.orderPromotion.groupBy({
      by: ["promotionId"],
      where: { status: "APPLIED", promotionId: { in: promotionIds }, ...where },
      _count: { _all: true },
    });
    return new Map(rows.map((row) => [row.promotionId, row._count._all]));
  }

  async function byBranch(promotionIds: string[]) {
    const totals = new Map<
      string,
      { count: number; budgetUsedVnd: number; byBranch: Record<string, number> }
    >();
    if (promotionIds.length === 0) return totals;
    const rows = await db.orderPromotion.groupBy({
      by: ["promotionId", "branchId"],
      where: { status: "APPLIED", promotionId: { in: promotionIds } },
      _count: { _all: true },
      _sum: { discountVnd: true },
    });
    for (const row of rows) {
      const entry = totals.get(row.promotionId) ?? { count: 0, budgetUsedVnd: 0, byBranch: {} };
      entry.count += row._count._all;
      entry.budgetUsedVnd += row._sum.discountVnd ?? 0;
      entry.byBranch[row.branchId] = row._count._all;
      totals.set(row.promotionId, entry);
    }
    return totals;
  }

  return {
    async findRulesByCodes(codes) {
      if (codes.length === 0) return [];
      const rows = await db.promotion.findMany({
        where: { code: { in: codes } },
        include: { branches: true },
      });
      return rows.map(toRule);
    },
    async activeBranchIds() {
      const rows = await db.branch.findMany({ where: { isActive: true }, select: { id: true } });
      return rows.map((row) => row.id);
    },
    async usageFor(promotionIds, { businessDate, customerId }) {
      const [totals, day, member] = await Promise.all([
        byBranch(promotionIds),
        grouped(promotionIds, { businessDate: toDate(businessDate) }),
        customerId ? grouped(promotionIds, { customerId }) : Promise.resolve(new Map()),
      ]);
      return new Map(
        promotionIds.map((id) => {
          const total = totals.get(id) ?? { count: 0, budgetUsedVnd: 0, byBranch: {} };
          return [
            id,
            { ...total, dayCount: day.get(id) ?? 0, memberUsed: (member.get(id) ?? 0) > 0 },
          ];
        }),
      );
    },
    async releaseForOrder(orderId, at) {
      await db.orderPromotion.updateMany({
        where: { orderId, status: "APPLIED" },
        data: { status: "RELEASED", releasedAt: at },
      });
    },

    async list({ channel, q }) {
      const rows = await db.promotion.findMany({
        where: {
          ...(channel ? { channels: { has: channel } } : {}),
          ...(q
            ? {
                OR: [
                  { code: { contains: q, mode: "insensitive" } },
                  { name: { contains: q, mode: "insensitive" } },
                ],
              }
            : {}),
        },
        include: recordInclude,
        orderBy: [{ createdAt: "desc" }, { code: "asc" }],
      });
      return rows.map(toRecord);
    },
    async find(id) {
      const row = await db.promotion.findUnique({ where: { id }, include: recordInclude });
      return row ? toRecord(row) : null;
    },
    async codeTaken(code, exceptId) {
      const row = await db.promotion.findUnique({ where: { code }, select: { id: true } });
      return row !== null && row.id !== exceptId;
    },
    async missingBranches(ids) {
      const rows = await db.branch.findMany({ where: { id: { in: ids } }, select: { id: true } });
      const found = new Set(rows.map((row) => row.id));
      return ids.filter((id) => !found.has(id));
    },
    async productStatus(id) {
      const row = await db.product.findUnique({ where: { id }, select: { status: true } });
      return row?.status ?? null;
    },
    categoryExists: async (id) => (await db.category.count({ where: { id } })) > 0,
    async create({ branchIds, startsOn, endsOn, ...fields }) {
      const row = await db.promotion.create({
        data: {
          ...fields,
          startsOn: toDate(startsOn),
          endsOn: toDate(endsOn),
          branches: { create: branchIds.map((branchId) => ({ branchId })) },
        },
        select: { id: true },
      });
      return row.id;
    },
    async update(id, lockVersion, patch) {
      const result = await db.promotion.updateMany({
        where: { id, lockVersion },
        data: { ...scalarData(patch), lockVersion: { increment: 1 } },
      });
      if (result.count !== 1) return false;
      if (patch.branchIds !== undefined) {
        await db.promotionBranch.deleteMany({ where: { promotionId: id } });
        if (patch.branchIds.length > 0)
          await db.promotionBranch.createMany({
            data: patch.branchIds.map((branchId) => ({ promotionId: id, branchId })),
          });
      }
      return true;
    },
    async remove(id, lockVersion) {
      const result = await db.promotion.deleteMany({
        where: { id, lockVersion, status: "DRAFT" },
      });
      return result.count === 1;
    },
    async usageSummary(promotionIds, businessDate) {
      const [totals, day, ever, days] = await Promise.all([
        byBranch(promotionIds),
        grouped(promotionIds, { businessDate: toDate(businessDate) }),
        promotionIds.length
          ? db.orderPromotion.groupBy({
              by: ["promotionId"],
              where: { promotionId: { in: promotionIds } },
              _count: { _all: true },
            })
          : Promise.resolve([]),
        promotionIds.length
          ? db.orderPromotion.groupBy({
              by: ["promotionId", "businessDate"],
              where: { status: "APPLIED", promotionId: { in: promotionIds } },
              _count: { _all: true },
            })
          : Promise.resolve([]),
      ]);
      const everUsed = new Set(ever.map((row) => row.promotionId));
      const maxDay = new Map<string, number>();
      for (const row of days)
        maxDay.set(row.promotionId, Math.max(maxDay.get(row.promotionId) ?? 0, row._count._all));
      return new Map<string, UsageSummary>(
        promotionIds.map((id) => [
          id,
          {
            ...(totals.get(id) ?? { count: 0, budgetUsedVnd: 0, byBranch: {} }),
            dayCount: day.get(id) ?? 0,
            memberUsed: false,
            maxDayCount: maxDay.get(id) ?? 0,
            everUsed: everUsed.has(id),
          },
        ]),
      );
    },
    async redemptions(promotionId, { status, branchId, from, to, page, pageSize }) {
      const where: Prisma.OrderPromotionWhereInput = {
        promotionId,
        ...(status ? { status } : {}),
        ...(branchId ? { branchId } : {}),
        ...(from || to
          ? {
              businessDate: {
                ...(from ? { gte: toDate(from) } : {}),
                ...(to ? { lte: toDate(to) } : {}),
              },
            }
          : {}),
      };
      const [rows, total] = await Promise.all([
        db.orderPromotion.findMany({
          where,
          orderBy: [{ createdAt: "desc" }, { id: "asc" }],
          skip: (page - 1) * pageSize,
          take: pageSize,
          include: {
            order: {
              select: { id: true, code: true, channel: true, status: true, totalVnd: true },
            },
            branch: ref,
            customer: { select: { id: true, fullName: true } },
          },
        }),
        db.orderPromotion.count({ where }),
      ]);
      return {
        total,
        items: rows.map((row): RedemptionRecord => ({
          id: row.id,
          status: row.status,
          discountVnd: row.discountVnd,
          eligibleSubtotalVnd: row.eligibleSubtotalVnd,
          promotionVersion: row.promotionVersion,
          order: row.order,
          branch: row.branch,
          customer: row.customer ? { id: row.customer.id, name: row.customer.fullName } : null,
          businessDate: fromDate(row.businessDate),
          createdAt: row.createdAt,
          releasedAt: row.releasedAt,
        })),
      };
    },
    findBranch: (id) =>
      db.branch.findUnique({ where: { id }, select: { id: true, isActive: true } }),
    async audit(entry) {
      await db.auditLog.create({
        data: { ...entry, details: entry.details as Prisma.InputJsonValue },
      });
    },
  };
}

export function createPrismaPromotionUnitOfWork(prisma: PrismaClient): PromotionUnitOfWork {
  return {
    async run(work) {
      for (let attempt = 0; ; attempt += 1) {
        try {
          return await prisma.$transaction((tx) => work(createPrismaPromotionRepository(tx)), {
            isolationLevel: "Serializable",
            timeout: 15_000,
          });
        } catch (error) {
          if (error instanceof Prisma.PrismaClientKnownRequestError) {
            if (error.code === "P2034" && attempt < 3) continue;
            if (error.code === "P2034")
              throw new AppError(
                409,
                "PM_CONCURRENT_UPDATE",
                "Khuyến mãi đang được cập nhật đồng thời. Vui lòng thử lại.",
              );
            if (error.code === "P2002")
              throw new AppError(409, "PM_CODE_TAKEN", "Mã khuyến mãi đã tồn tại.");
            if (error.code === "P2025") throw notFound();
          }
          throw error;
        }
      }
    },
  };
}
