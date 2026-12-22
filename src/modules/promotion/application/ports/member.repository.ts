/** Data access of the member and loyalty use cases (PM-2). Implemented with Prisma. */

export interface MemberRow {
  id: string;
  phone: string;
  fullName: string | null;
  email: string | null;
  joinedAt: Date | null;
  createdAt: Date;
  /** Balance without expired points at `now`. */
  points: number;
  completedOrders: number;
  /** Σ total_vnd of COMPLETED orders in the last 365 business days. */
  spending12MonthsVnd: number;
  lastOrderAt: Date | null;
}

export interface MemberQuery {
  q?: string | undefined;
  minPoints?: number | undefined;
  maxPoints?: number | null | undefined;
  sort: "-lastOrderAt" | "-points" | "-joinedAt" | "name";
  page: number;
  pageSize: number;
}

export interface LoyaltyEntry {
  id: string;
  type: "EARN" | "REVOKE" | "REDEEM" | "ADJUST";
  points: number;
  /** Running sum of every transaction up to this one (expiry not applied). */
  balanceAfter: number;
  note: string;
  expiresAt: Date | null;
  createdAt: Date;
  order: { id: string; code: string; totalVnd: number } | null;
}

export interface EnrollInput {
  phone: string;
  fullName: string;
  email: string | null;
}

export interface MemberRepository {
  listMembers(
    query: MemberQuery,
    now: Date,
    since: string,
  ): Promise<{ items: MemberRow[]; total: number }>;
  /** Any customer (member or not) by id or phone. */
  findCustomer(
    by: { id: string } | { phone: string },
    now: Date,
    since: string,
  ): Promise<MemberRow | null>;
  transactions(
    customerId: string,
    page: { page: number; pageSize: number },
  ): Promise<{ items: LoyaltyEntry[]; total: number }>;
  /**
   * Creates the customer or turns an existing one into a member, atomically.
   * Returns null when the phone already belongs to a member.
   */
  enroll(
    input: EnrollInput,
    actorId: string,
    now: Date,
  ): Promise<{ id: string; created: boolean } | null>;
}
