/** Member report figures (doc/modules/report/01-requirements.md §2.4). Pure. */
import { percentOf, round1 } from "./metrics.js";
import { bucketKey, buckets, dayCount, mondayOf, type DateRange } from "./period.js";

export type Tier = "BRONZE" | "SILVER" | "GOLD" | "VIP";
export const tiers: readonly Tier[] = ["VIP", "GOLD", "SILVER", "BRONZE"];

/** Completed orders of one member inside the period. */
export interface MemberActivity {
  customerId: string;
  name: string | null;
  phone: string;
  tier: Tier;
  points: number;
  orderCount: number;
  netSales: number;
  lastOrderAt: Date;
  favoriteBranchId: string;
  /** Business date of the member's first completed order ever. */
  firstOrderDate: string;
  /** Business dates of the member's orders inside the period. */
  orderDates: string[];
}

export interface MemberInput {
  range: DateRange;
  /** Every member (joined by the end of the period) with their current tier. */
  memberTiers: readonly Tier[];
  newMembers: number;
  activity: readonly MemberActivity[];
  guest: { orderCount: number; netSales: number };
  limit: number;
}

export function memberReport(input: MemberInput) {
  const { activity, guest, range } = input;
  const memberOrders = activity.reduce((sum, m) => sum + m.orderCount, 0);
  const memberNet = activity.reduce((sum, m) => sum + m.netSales, 0);
  const totalNet = memberNet + guest.netSales;
  const months = dayCount(range) / 30;
  const perMonth = (members: readonly MemberActivity[]) => {
    const orders = members.reduce((sum, m) => sum + m.orderCount, 0);
    return members.length === 0 ? 0 : round1(orders / members.length / months);
  };
  const returningOrders = activity
    .filter((m) => m.firstOrderDate < range.from)
    .reduce((sum, m) => sum + m.orderCount, 0);
  const totalMembers = input.memberTiers.length;

  const byTier = tiers.map((tier) => {
    const active = activity.filter((m) => m.tier === tier);
    const members = input.memberTiers.filter((t) => t === tier).length;
    const net = active.reduce((sum, m) => sum + m.netSales, 0);
    return {
      tier,
      members,
      memberPercent: percentOf(members, totalMembers),
      orderCount: active.reduce((sum, m) => sum + m.orderCount, 0),
      netSalesVnd: net,
      revenueSharePercent: percentOf(net, totalNet),
    };
  });
  const vipGoldRows = byTier.filter((row) => row.tier === "VIP" || row.tier === "GOLD");
  const vipGoldMembers = vipGoldRows.reduce((sum, row) => sum + row.members, 0);
  const vipGoldNet = vipGoldRows.reduce((sum, row) => sum + row.netSalesVnd, 0);

  const retentionByWeek = buckets("week", range).map((week) => {
    const monday = week.from as string;
    const active = activity.filter((m) =>
      m.orderDates.some((d) => bucketKey("week", mondayOf(d)) === week.key),
    );
    const returning = active.filter((m) => m.firstOrderDate < monday).length;
    return {
      week: week.key,
      label: week.label.replace(/ \(.*\)$/, ""),
      activeMembers: active.length,
      returningMembers: returning,
      ratePercent: percentOf(returning, active.length),
    };
  });

  return {
    summary: {
      totalMembers,
      newMembers: input.newMembers,
      activeMembers: activity.length,
      memberOrders,
      memberNetSalesVnd: memberNet,
      guestOrders: guest.orderCount,
      guestNetSalesVnd: guest.netSales,
      visitsPerMonth: perMonth(activity),
      vipGoldVisitsPerMonth: perMonth(
        activity.filter((m) => m.tier === "VIP" || m.tier === "GOLD"),
      ),
      returningMemberOrders: returningOrders,
      newOrGuestOrders: memberOrders + guest.orderCount - returningOrders,
    },
    vipGold: {
      members: vipGoldMembers,
      memberPercent: percentOf(vipGoldMembers, totalMembers),
      netSalesVnd: vipGoldNet,
      revenueSharePercent: percentOf(vipGoldNet, totalNet),
    },
    byTier,
    retentionByWeek,
    top: [...activity]
      .sort((a, b) => b.netSales - a.netSales || a.customerId.localeCompare(b.customerId))
      .slice(0, input.limit),
  };
}
