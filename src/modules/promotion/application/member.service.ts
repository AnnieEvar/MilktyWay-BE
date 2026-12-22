/** Members and loyalty points, PM-2 (doc/modules/promotion/07-members.md §3). */
import { forbidden } from "../../../shared/application/errors.js";
import type { AuthContext } from "../../../shared/application/auth-context.js";
import { hasPermission, type Permission, type Principal } from "../../auth-users/index.js";
import { loyaltyStatus, tierRange, tierTable, type MemberTier } from "../domain/loyalty.js";
import { pmError, vietnamClock } from "../domain/promotion.js";
import type { MemberQuery, MemberRepository, MemberRow } from "./ports/member.repository.js";

export interface MemberDeps {
  members: MemberRepository;
  identity: { me(context: AuthContext): Promise<Principal> };
  clock: () => Date;
}

export interface MemberListQuery extends Omit<MemberQuery, "minPoints" | "maxPoints"> {
  tier?: MemberTier | undefined;
}

const notFound = () => pmError(404, "PM_MEMBER_NOT_FOUND", "Không tìm thấy hội viên.");
const notMember = () => pmError(403, "PM_NOT_MEMBER", "Tài khoản chưa đăng ký hội viên.");
const alreadyMember = () => pmError(409, "PM_ALREADY_MEMBER", "Số điện thoại này đã là hội viên.");

/** First business date of the 12-month spending window (365 days ending today, Vietnam). */
function spendingSince(now: Date) {
  const today = new Date(`${vietnamClock(now).date}T00:00:00.000Z`);
  return new Date(today.getTime() - 364 * 86_400_000).toISOString().slice(0, 10);
}

/** BR-M02: the admin list and detail view of a member. */
export function memberView(row: MemberRow) {
  const status = loyaltyStatus(row.points);
  return {
    id: row.id,
    phone: row.phone,
    fullName: row.fullName,
    email: row.email,
    isMember: row.joinedAt !== null,
    joinedAt: row.joinedAt,
    tier: row.joinedAt ? status.tier : null,
    points: status.points,
    completedOrders: row.completedOrders,
    spending12MonthsVnd: row.spending12MonthsVnd,
    lastOrderAt: row.lastOrderAt,
  };
}

export function createMemberService(deps: MemberDeps) {
  const { members, clock } = deps;

  async function staff(context: AuthContext, permission: Permission) {
    const principal = await deps.identity.me(context);
    if (principal.kind !== "STAFF" || !hasPermission(principal, permission)) throw forbidden();
    return principal;
  }
  async function member(context: AuthContext) {
    const principal = await deps.identity.me(context);
    if (principal.kind !== "CUSTOMER") throw forbidden();
    if (!principal.customer.joinedAt) throw notMember();
    return principal.customer;
  }
  async function loyaltyOf(customerId: string, now: Date) {
    const row = await members.findCustomer({ id: customerId }, now, spendingSince(now));
    if (!row) throw notFound();
    return row;
  }

  return {
    // --- M1 ------------------------------------------------------------------
    async listMembers(context: AuthContext, query: MemberListQuery) {
      await staff(context, "members.read");
      const now = clock();
      const { tier, ...rest } = query;
      const range = tier ? tierRange(tier) : {};
      const result = await members.listMembers({ ...rest, ...range }, now, spendingSince(now));
      return { items: result.items.map(memberView), total: result.total };
    },

    // --- M2 ------------------------------------------------------------------
    async lookupByPhone(context: AuthContext, phone: string) {
      await staff(context, "members.lookup");
      const now = clock();
      const row = await members.findCustomer({ phone }, now, spendingSince(now));
      if (!row?.joinedAt) throw notFound();
      const status = loyaltyStatus(row.points);
      return {
        id: row.id,
        phone: row.phone,
        fullName: row.fullName,
        tier: status.tier,
        points: status.points,
        benefit: status.benefit,
      };
    },

    // --- M3 ------------------------------------------------------------------
    async getMember(context: AuthContext, customerId: string) {
      await staff(context, "members.read");
      const row = await loyaltyOf(customerId, clock());
      if (!row.joinedAt) throw notFound();
      return { ...memberView(row), loyalty: loyaltyStatus(row.points) };
    },

    // --- M4 ------------------------------------------------------------------
    async memberTransactions(
      context: AuthContext,
      customerId: string,
      page: { page: number; pageSize: number },
    ) {
      await staff(context, "members.read");
      const row = await loyaltyOf(customerId, clock());
      if (!row.joinedAt) throw notFound();
      return members.transactions(customerId, page);
    },

    // --- M5 ------------------------------------------------------------------
    async enrollMember(
      context: AuthContext,
      input: { phone: string; fullName: string; email: string | null },
    ) {
      const principal = await staff(context, "members.enroll");
      const now = clock();
      const result = await members.enroll(input, principal.user.id, now);
      if (!result) throw alreadyMember();
      const row = await loyaltyOf(result.id, now);
      return { member: memberView(row), created: result.created };
    },

    // --- M6 ------------------------------------------------------------------
    async myLoyalty(context: AuthContext) {
      const customer = await member(context);
      const now = clock();
      const row = await loyaltyOf(customer.id, now);
      return { ...loyaltyStatus(row.points), tiers: tierTable(), asOf: now };
    },

    // --- M7 ------------------------------------------------------------------
    async myTransactions(context: AuthContext, page: { page: number; pageSize: number }) {
      const customer = await member(context);
      return members.transactions(customer.id, page);
    },
  };
}

export type MemberService = ReturnType<typeof createMemberService>;
