/** Report use cases R1–R6 (doc/modules/report/03-api-contract.md). */
import type { AuthContext } from "../../../shared/application/auth-context.js";
import { tierForPoints } from "../../order/domain/totals.js";
import { campaignFigures, scopeLabel } from "../domain/campaigns.js";
import { memberReport, type Tier } from "../domain/members.js";
import {
  addSales,
  changePercent,
  percentOf,
  salesChange,
  salesTotals,
  ZERO_SALES,
  type RawSales,
} from "../domain/metrics.js";
import {
  addMonths,
  bucketKey,
  buckets,
  dayCount,
  ddmmyyyy,
  monthOf,
  overlapDays,
  presetRange,
  previousRange,
  resolveMonths,
  resolveRange,
  rpError,
  timeGroups,
  type DateRange,
  type TimeGroup,
} from "../domain/period.js";
import { branchFlags, emptyCell, plFigures, type PlCell } from "../domain/profit-loss.js";
import type {
  Ref,
  ReportRepository,
  SalesChannel,
  SalesFilter,
  SalesRow,
} from "./ports/report.repository.js";
import {
  estimatesOf,
  requireStaff,
  scopeBranchIds,
  todayOf,
  type ReportDeps,
} from "./report.deps.js";

export type SalesGroupBy = TimeGroup | "branch" | "channel" | "shift";

export interface RangeQuery {
  from?: string | undefined;
  to?: string | undefined;
  branchId?: string | undefined;
}
export interface SalesQuery extends RangeQuery {
  channel?: SalesChannel | undefined;
  groupBy: SalesGroupBy;
  splitBy?: "branch" | undefined;
}
export interface ProductQuery extends RangeQuery {
  channel?: SalesChannel | undefined;
  groupBy: "variant" | "product" | "category";
  categoryId?: string | undefined;
  sort: "-quantity" | "-netSales";
  limit: number;
}
export interface ProfitLossQuery {
  fromMonth?: string | undefined;
  toMonth?: string | undefined;
  branchId?: string | undefined;
  groupBy: "branch" | "month";
}

const CHANNEL_LABELS: Record<SalesChannel, string> = {
  COUNTER: "Tại quầy",
  TAKEAWAY: "Mang đi",
  ONLINE: "Online",
};
const channels: SalesChannel[] = ["COUNTER", "TAKEAWAY", "ONLINE"];
const branchLabel = (branch: Ref) => `${branch.code} · ${branch.name}`;
const sumRows = (rows: readonly SalesRow[]) =>
  rows.reduce<RawSales>((sum, row) => addSales(sum, row), ZERO_SALES);
const vnTime = (at: Date) => new Date(at.getTime() + 7 * 3_600_000).toISOString().slice(11, 16);

export function createReportService(deps: ReportDeps) {
  const { repository } = deps;
  const estimates = estimatesOf(deps.settings);

  async function scope(context: AuthContext, branchId?: string) {
    const principal = await requireStaff(deps, context, "reports.read");
    return { principal, branchIds: scopeBranchIds(principal, branchId) };
  }

  /** Completed-order totals of a whole range. */
  async function totalsOf(repo: ReportRepository, filter: SalesFilter) {
    return salesTotals(
      sumRows(await repo.sales(filter, "none", false)),
      dayCount(filter),
      estimates,
    );
  }

  async function branchRefs(ids: string[]) {
    const refs = await repository.branches([...new Set(ids)]);
    return new Map(refs.map((b) => [b.id, { id: b.id, code: b.code, name: b.name }]));
  }

  /** Branch rows with prior period and growth (R1 branches, R2 groupBy=branch). */
  async function branchComparison(filter: SalesFilter, prior: SalesFilter) {
    const [current, previous] = await Promise.all([
      repository.sales(filter, "branch", false),
      repository.sales(prior, "branch", false),
    ]);
    const ids = [...new Set([...current, ...previous].map((row) => row.key))];
    const refs = await branchRefs(ids);
    return ids
      .filter((id) => refs.has(id))
      .map((id) => {
        const now = salesTotals(
          sumRows(current.filter((r) => r.key === id)),
          dayCount(filter),
          estimates,
        );
        const before = salesTotals(
          sumRows(previous.filter((r) => r.key === id)),
          dayCount(prior),
          estimates,
        );
        return { branch: refs.get(id) as Ref, now, before };
      })
      .sort(
        (a, b) =>
          b.now.netSalesVnd - a.now.netSalesVnd || a.branch.code.localeCompare(b.branch.code),
      );
  }

  /** PL cells for the months asked plus the low-margin lookback, keyed by branch then month. */
  async function plCellsByBranch(
    months: readonly string[],
    branchIds: string[] | null,
    today: string,
  ) {
    const lookback = Array.from({ length: deps.settings.lowMarginMonths }, (_, i) =>
      addMonths(monthOf(today), -(i + 1)),
    );
    const all = [...new Set([...months, ...lookback])].sort();
    const cells = await repository.plCells(all, branchIds);
    const byBranch = new Map<string, Map<string, PlCell>>();
    for (const cell of cells) {
      const map = byBranch.get(cell.branchId) ?? new Map<string, PlCell>();
      map.set(cell.month, cell);
      byBranch.set(cell.branchId, map);
    }
    return byBranch;
  }

  async function memberData(filter: SalesFilter, limit: number) {
    const [activity, guest, points, newMembers] = await Promise.all([
      repository.memberActivity(filter),
      repository.guestSales(filter),
      repository.memberPoints(filter.to),
      repository.newMembers(filter),
    ]);
    return memberReport({
      range: filter,
      memberTiers: points.map((p) => tierForPoints(p) as Tier),
      newMembers,
      activity: activity.map((row) => ({ ...row, tier: tierForPoints(row.points) as Tier })),
      guest,
      limit,
    });
  }

  const service = {
    estimates,

    // Internal projection for the notification worker; never registered as a public route.
    async breakEvenAlerts() {
      const today = todayOf(deps);
      const month = monthOf(today);
      const byBranch = await plCellsByBranch([month], null, today);
      const branches = await repository.branches(null);
      return branches
        .filter(
          (branch) =>
            branch.isActive &&
            branchFlags({
              branchId: branch.id,
              cells: byBranch.get(branch.id) ?? new Map(),
              rangeMonths: [month],
              today,
              lowMarginMonths: deps.settings.lowMarginMonths,
              estimates,
            }).includes("LOW_MARGIN"),
        )
        .map((branch) => ({
          branchId: branch.id,
          code: branch.code,
          month,
          months: deps.settings.lowMarginMonths,
        }));
    },

    // --- R1 ---------------------------------------------------------------
    async dashboard(
      context: AuthContext,
      query: RangeQuery & { range: "today" | "week" | "month" },
    ) {
      const { branchIds } = await scope(context, query.branchId);
      const today = todayOf(deps);
      let current: DateRange;
      let previous: DateRange;
      if (query.from || query.to) {
        current = resolveRange(query, today);
        previous = previousRange(current);
      } else ({ current, previous } = presetRange(query.range, today));
      const filter = { ...current, branchIds };
      const prior = { ...previous, branchIds };
      const [now, before, byChannel, members, comparison, openCount, cells, scoped] =
        await Promise.all([
          totalsOf(repository, filter),
          totalsOf(repository, prior),
          repository.sales(filter, "channel", false),
          repository.memberActivity(filter),
          branchComparison(filter, prior),
          repository.openCount(filter),
          plCellsByBranch([monthOf(today)], branchIds, today),
          repository.branches(branchIds),
        ]);
      const returning = members
        .filter((m) => m.firstOrderDate < current.from)
        .reduce((sum, m) => sum + m.orderCount, 0);
      const attention = scoped
        .filter((b) => b.isActive)
        .map((b) => ({
          branch: { id: b.id, code: b.code, name: b.name },
          flags: branchFlags({
            branchId: b.id,
            cells: cells.get(b.id) ?? new Map(),
            rangeMonths: [monthOf(today)],
            today,
            lowMarginMonths: deps.settings.lowMarginMonths,
            estimates,
          }),
        }))
        .filter((row) => row.flags.length > 0);
      return {
        data: {
          from: current.from,
          to: current.to,
          previous,
          current: now,
          prior: before,
          changePercent: salesChange(now, before),
          openCount,
          byChannel: channels.map((channel) => {
            const t = salesTotals(
              sumRows(byChannel.filter((r) => r.key === channel)),
              dayCount(current),
              estimates,
            );
            return {
              channel,
              orderCount: t.orderCount,
              netSalesVnd: t.netSalesVnd,
              sharePercent: percentOf(t.netSalesVnd, now.netSalesVnd),
            };
          }),
          customers: {
            orderCount: now.orderCount,
            returningMemberOrders: returning,
            newOrGuestOrders: now.orderCount - returning,
          },
          branches: comparison.map((row) => ({
            branch: row.branch,
            netSalesVnd: row.now.netSalesVnd,
            orderCount: row.now.orderCount,
            priorNetSalesVnd: row.before.netSalesVnd,
            growthPercent: changePercent(row.now.netSalesVnd, row.before.netSalesVnd),
          })),
          attention,
          estimates,
        },
        filters: { from: current.from, to: current.to, branchIds },
      };
    },

    // --- R2 ---------------------------------------------------------------
    async sales(context: AuthContext, query: SalesQuery) {
      const { branchIds } = await scope(context, query.branchId);
      const range = resolveRange(query, todayOf(deps));
      const time = (timeGroups as readonly string[]).includes(query.groupBy);
      if (query.splitBy && !time)
        throw rpError(422, "VALIDATION_ERROR", "Request validation failed.", [
          {
            path: "splitBy",
            code: "custom",
            message: "Chỉ tách chi nhánh khi nhóm theo thời gian.",
          },
        ]);
      const filter = { ...range, branchIds, channel: query.channel };
      const prior = { ...previousRange(range), branchIds, channel: query.channel };
      const [totals, before, cancelReasons] = await Promise.all([
        totalsOf(repository, filter),
        totalsOf(repository, prior),
        repository.cancelReasons(filter),
      ]);

      let rows: Record<string, unknown>[];
      if (time) {
        const group = query.groupBy as TimeGroup;
        const raw = await repository.sales(filter, group, query.splitBy === "branch");
        rows = buckets(group, range).map((bucket) => {
          const inBucket = raw.filter((r) => bucketKey(group, r.key) === bucket.key);
          const row: Record<string, unknown> = {
            key: bucket.key,
            label: bucket.label,
            ...(group === "week" ? { from: bucket.from, to: bucket.to } : {}),
            ...salesTotals(sumRows(inBucket), overlapDays(bucket, range), estimates),
          };
          if (query.splitBy === "branch")
            row.branches = inBucket
              .filter((r) => r.orderCount > 0)
              .map((r) => ({
                branchId: r.branchId,
                orderCount: r.orderCount,
                netSalesVnd:
                  r.gross - r.memberDiscount - r.promotionDiscount - r.manualDiscount - r.refunded,
                drinkCount: r.drinks,
              }));
          return row;
        });
      } else if (query.groupBy === "branch") {
        rows = (await branchComparison(filter, prior)).map((row) => ({
          key: row.branch.id,
          label: branchLabel(row.branch),
          branch: row.branch,
          ...row.now,
          prior: row.before,
          growthPercent: changePercent(row.now.netSalesVnd, row.before.netSalesVnd),
        }));
      } else if (query.groupBy === "channel") {
        const [current, previous] = await Promise.all([
          repository.sales(filter, "channel", false),
          repository.sales(prior, "channel", false),
        ]);
        rows = channels.map((channel) => {
          const now = salesTotals(
            sumRows(current.filter((r) => r.key === channel)),
            dayCount(range),
            estimates,
          );
          const then = salesTotals(
            sumRows(previous.filter((r) => r.key === channel)),
            dayCount(range),
            estimates,
          );
          return {
            key: channel,
            label: CHANNEL_LABELS[channel],
            ...now,
            sharePercent: percentOf(now.netSalesVnd, totals.netSalesVnd),
            prior: then,
            growthPercent: changePercent(now.netSalesVnd, then.netSalesVnd),
          };
        });
      } else {
        const raw = await repository.sales(filter, "shift", false);
        const shifts = new Map(
          (await repository.shifts(raw.map((r) => r.key))).map((s) => [s.id, s]),
        );
        rows = raw
          .map((r) => {
            const shift = shifts.get(r.key);
            const closed = shift?.closedAt ? vnTime(shift.closedAt) : "…";
            return {
              key: r.key,
              label: shift
                ? `${shift.branchCode}-${shift.terminalCode} · ${ddmmyyyy(new Date(shift.openedAt.getTime() + 7 * 3_600_000).toISOString().slice(0, 10)).slice(0, 5)} ${vnTime(shift.openedAt)}–${closed}`
                : r.key,
              shift: shift
                ? {
                    terminalCode: shift.terminalCode,
                    openedAt: shift.openedAt,
                    closedAt: shift.closedAt,
                  }
                : null,
              ...salesTotals(r, dayCount(range), estimates),
            };
          })
          .sort((a, b) =>
            String(a.shift?.openedAt ?? "").localeCompare(String(b.shift?.openedAt ?? "")),
          );
      }
      return {
        data: {
          totals,
          previous: { from: prior.from, to: prior.to, totals: before },
          changePercent: salesChange(totals, before),
          groupBy: query.groupBy,
          rows,
          cancelReasons,
          estimates,
        },
        filters: { from: range.from, to: range.to, branchIds, channel: query.channel ?? null },
      };
    },

    // --- R3 ---------------------------------------------------------------
    async products(context: AuthContext, query: ProductQuery) {
      const { branchIds } = await scope(context, query.branchId);
      const range = resolveRange(query, todayOf(deps));
      const filter = { ...range, branchIds, channel: query.channel };
      const prior = { ...previousRange(range), branchIds, channel: query.channel };
      const [current, previous] = await Promise.all([
        repository.products(filter, query.groupBy, query.categoryId),
        repository.products(prior, query.groupBy, query.categoryId),
      ]);
      const categories = new Map(
        (await repository.categories([...new Set(current.map((r) => r.categoryId))])).map((c) => [
          c.id,
          c,
        ]),
      );
      const priorOf = new Map(previous.map((r) => [r.key, r]));
      // Net sales leave out refunds, as in the sales report and the P&L.
      const netOf = (r: { gross: number; discount: number; refunded: number }) =>
        r.gross - r.discount - r.refunded;
      const totalNet = current.reduce((sum, r) => sum + netOf(r), 0);
      const totalQuantity = current.reduce((sum, r) => sum + r.quantity, 0);
      const rows = current
        .map((r) => {
          const net = netOf(r);
          const before = priorOf.get(r.key);
          const beforeNet = before ? netOf(before) : 0;
          const category = categories.get(r.categoryId) ?? null;
          const base = {
            category,
            quantity: r.quantity,
            orderCount: r.orderCount,
            grossSalesVnd: r.gross,
            discountVnd: r.discount,
            refundedVnd: r.refunded,
            netSalesVnd: net,
            sharePercent: percentOf(net, totalNet),
            prior: { quantity: before?.quantity ?? 0, netSalesVnd: beforeNet },
            trend: before
              ? {
                  quantityPercent: changePercent(r.quantity, before.quantity),
                  netSalesPercent: changePercent(net, beforeNet),
                }
              : null,
          };
          if (query.groupBy === "category") return { label: category?.name ?? "", ...base };
          const product = { productId: r.productId, code: r.productCode, name: r.productName };
          if (query.groupBy === "product") return { ...product, label: r.productName, ...base };
          return {
            ...product,
            variantId: r.variantId,
            sku: r.sku,
            sizeCode: r.sizeCode,
            label: r.sizeCode === "ONE" ? r.productName : `${r.productName} (Size ${r.sizeCode})`,
            ...base,
          };
        })
        .sort((a, b) =>
          query.sort === "-netSales"
            ? b.netSalesVnd - a.netSalesVnd || b.quantity - a.quantity
            : b.quantity - a.quantity || b.netSalesVnd - a.netSalesVnd,
        )
        .slice(0, query.limit)
        .map((row, index) => ({ rank: index + 1, ...row }));
      return {
        data: { totals: { quantity: totalQuantity, netSalesVnd: totalNet }, rows },
        filters: { from: range.from, to: range.to, branchIds, channel: query.channel ?? null },
      };
    },

    // --- R4 ---------------------------------------------------------------
    async promotions(context: AuthContext, query: RangeQuery) {
      const { branchIds } = await scope(context, query.branchId);
      const range = resolveRange(query, todayOf(deps));
      const filter = { ...range, branchIds };
      const [usage, pending, activeCount] = await Promise.all([
        repository.promotionUsage(filter),
        repository.pendingPromotionUses(filter),
        repository.activeBranchCount(),
      ]);
      const infos = new Map(
        (await repository.promotions(usage.map((u) => u.promotionId))).map((p) => [p.id, p]),
      );
      const rows = usage
        .flatMap((u) => {
          const found = infos.get(u.promotionId);
          return found ? [{ u, info: found }] : [];
        })
        .map(({ u, info }) => {
          return {
            promotion: {
              id: info.id,
              code: info.code,
              name: info.name,
              discountType: info.discountType,
              startsOn: info.startsOn,
              endsOn: info.endsOn,
              branchMode: info.branchMode,
              branches: info.branchMode === "ALL" ? [] : info.branches,
              scopeLabel: scopeLabel(
                info.branchMode,
                info.branches.map((b) => b.code),
                activeCount,
              ),
            },
            pendingUses: pending.get(u.promotionId) ?? 0,
            budgetVnd: info.budgetVnd,
            budgetUsedVnd: info.budgetUsedVnd,
            ...campaignFigures(u, estimates),
          };
        })
        .sort(
          (a, b) =>
            b.afterTaxProfitVnd - a.afterTaxProfitVnd ||
            a.promotion.code.localeCompare(b.promotion.code),
        );
      return {
        data: {
          totals: {
            uses: rows.reduce((s, r) => s + r.uses, 0),
            ordersGrossSalesVnd: rows.reduce((s, r) => s + r.ordersGrossSalesVnd, 0),
            discountVnd: rows.reduce((s, r) => s + r.discountVnd, 0),
            refundedVnd: rows.reduce((s, r) => s + r.refundedVnd, 0),
            afterTaxProfitVnd: rows.reduce((s, r) => s + r.afterTaxProfitVnd, 0),
          },
          rows,
          estimates,
        },
        filters: { from: range.from, to: range.to, branchIds },
      };
    },

    // --- R5 ---------------------------------------------------------------
    async customers(context: AuthContext, query: RangeQuery & { limit: number }) {
      const { branchIds } = await scope(context, query.branchId);
      const range = resolveRange(query, todayOf(deps));
      const report = await memberData({ ...range, branchIds }, query.limit);
      const refs = await branchRefs(report.top.map((m) => m.favoriteBranchId));
      return {
        data: {
          summary: report.summary,
          vipGold: report.vipGold,
          byTier: report.byTier,
          retentionByWeek: report.retentionByWeek,
          topCustomers: report.top.map((m) => ({
            customerId: m.customerId,
            name: m.name,
            phone: m.phone,
            tier: m.tier,
            points: m.points,
            orderCount: m.orderCount,
            netSalesVnd: m.netSales,
            lastOrderAt: m.lastOrderAt,
            favoriteBranch: refs.get(m.favoriteBranchId) ?? null,
          })),
        },
        filters: { from: range.from, to: range.to, branchIds },
      };
    },

    // --- R6 ---------------------------------------------------------------
    async profitLoss(context: AuthContext, query: ProfitLossQuery) {
      const { branchIds } = await scope(context, query.branchId);
      const today = todayOf(deps);
      const months = resolveMonths(query, today);
      const [byBranch, scoped] = await Promise.all([
        plCellsByBranch(months, branchIds, today),
        repository.branches(branchIds),
      ]);
      const branches = scoped.filter((b) => b.isActive || byBranch.has(b.id));
      const cellOf = (branchId: string, month: string) =>
        byBranch.get(branchId)?.get(month) ?? emptyCell(branchId, month);
      const rangeCells = branches.flatMap((b) => months.map((m) => cellOf(b.id, m)));
      const currentMonth = monthOf(today);
      const rows =
        query.groupBy === "month"
          ? months.map((month) => ({
              month,
              partial: month === currentMonth,
              ...plFigures(
                branches.map((b) => cellOf(b.id, month)),
                estimates,
              ),
            }))
          : branches.map((b) => ({
              branch: { id: b.id, code: b.code, name: b.name },
              ...plFigures(
                months.map((m) => cellOf(b.id, m)),
                estimates,
              ),
              flags: branchFlags({
                branchId: b.id,
                cells: byBranch.get(b.id) ?? new Map(),
                rangeMonths: months,
                today,
                lowMarginMonths: deps.settings.lowMarginMonths,
                estimates,
              }),
            }));
      return {
        data: {
          fromMonth: months[0],
          toMonth: months[months.length - 1],
          partial: months.includes(currentMonth),
          totals: plFigures(rangeCells, estimates),
          rows,
          estimates,
        },
        filters: { fromMonth: months[0], toMonth: months[months.length - 1], branchIds },
      };
    },
  };
  return service;
}

export type ReportService = ReturnType<typeof createReportService>;
