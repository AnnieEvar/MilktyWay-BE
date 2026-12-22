import { Prisma, type PrismaClient } from "../../../generated/prisma/client.js";
import type {
  EnrollInput,
  LoyaltyEntry,
  MemberQuery,
  MemberRepository,
  MemberRow,
} from "../application/ports/member.repository.js";

const num = (value: unknown) => Number(value ?? 0);

const ORDER: Record<MemberQuery["sort"], Prisma.Sql> = {
  "-lastOrderAt": Prisma.sql`last_order_at DESC NULLS LAST, joined_at DESC, customer_id`,
  "-points": Prisma.sql`points DESC, joined_at DESC, customer_id`,
  "-joinedAt": Prisma.sql`joined_at DESC NULLS LAST, customer_id`,
  name: Prisma.sql`full_name ASC NULLS LAST, phone`,
};

/**
 * One row per customer with the same balance rule as orders (expired points excluded, see
 * order pointsBalance) and completed-order statistics.
 */
function memberSelect(where: Prisma.Sql, now: Date, since: string) {
  return Prisma.sql`
    SELECT c.customer_id, c.phone, c.full_name, c.email, c.joined_at, c.created_at,
      (SELECT coalesce(sum(lt.points), 0) FROM loyalty_transactions lt
        WHERE lt.customer_id = c.customer_id
          AND (lt.expires_at IS NULL OR lt.expires_at > ${now}))::int AS points,
      (SELECT count(*) FROM orders o
        WHERE o.customer_id = c.customer_id AND o.status = 'COMPLETED')::int AS completed_orders,
      (SELECT coalesce(sum(o.total_vnd), 0) FROM orders o
        WHERE o.customer_id = c.customer_id AND o.status = 'COMPLETED'
          AND o.business_date >= ${since}::date)::bigint AS spending,
      (SELECT max(o.created_at) FROM orders o
        WHERE o.customer_id = c.customer_id AND o.status = 'COMPLETED') AS last_order_at
    FROM customers c
    WHERE ${where}`;
}

const toRow = (r: Record<string, unknown>): MemberRow => ({
  id: String(r.customer_id),
  phone: String(r.phone),
  fullName: (r.full_name as string | null) ?? null,
  email: (r.email as string | null) ?? null,
  joinedAt: (r.joined_at as Date | null) ?? null,
  createdAt: r.created_at as Date,
  points: num(r.points),
  completedOrders: num(r.completed_orders),
  spending12MonthsVnd: num(r.spending),
  lastOrderAt: (r.last_order_at as Date | null) ?? null,
});

export function createPrismaMemberRepository(db: PrismaClient): MemberRepository {
  return {
    async listMembers(query, now, since) {
      const q = query.q?.trim();
      const pattern = q ? `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%` : null;
      const search = pattern
        ? Prisma.sql`AND (c.phone LIKE ${pattern} OR c.full_name ILIKE ${pattern} OR c.email ILIKE ${pattern})`
        : Prisma.empty;
      const base = memberSelect(Prisma.sql`c.joined_at IS NOT NULL ${search}`, now, since);
      const tier = Prisma.sql`m.points >= ${query.minPoints ?? 0}
        ${query.maxPoints != null ? Prisma.sql`AND m.points <= ${query.maxPoints}` : Prisma.empty}`;
      const [rows, count] = await Promise.all([
        db.$queryRaw<Record<string, unknown>[]>`
          SELECT * FROM (${base}) m WHERE ${tier}
          ORDER BY ${ORDER[query.sort]}
          LIMIT ${query.pageSize} OFFSET ${(query.page - 1) * query.pageSize}`,
        db.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM (${base}) m WHERE ${tier}`,
      ]);
      return { items: rows.map(toRow), total: num(count[0]?.n) };
    },

    async findCustomer(by, now, since) {
      const where =
        "id" in by ? Prisma.sql`c.customer_id = ${by.id}::uuid` : Prisma.sql`c.phone = ${by.phone}`;
      const rows = await db.$queryRaw<
        Record<string, unknown>[]
      >`${memberSelect(where, now, since)}`;
      return rows[0] ? toRow(rows[0]) : null;
    },

    async transactions(customerId, { page, pageSize }) {
      const [rows, total] = await Promise.all([
        db.$queryRaw<Record<string, unknown>[]>`
          SELECT * FROM (
            SELECT lt.loyalty_transaction_id AS id, lt.type::text AS type, lt.points, lt.note,
                   lt.expires_at, lt.created_at, o.order_id, o.code AS order_code,
                   o.total_vnd AS order_total,
                   sum(lt.points) OVER (ORDER BY lt.created_at, lt.loyalty_transaction_id)::int
                     AS balance_after
            FROM loyalty_transactions lt
            LEFT JOIN orders o ON o.order_id = lt.order_id
            WHERE lt.customer_id = ${customerId}::uuid
          ) t
          ORDER BY t.created_at DESC, t.id DESC
          LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`,
        db.loyaltyTransaction.count({ where: { customerId } }),
      ]);
      return {
        total,
        items: rows.map((r): LoyaltyEntry => ({
          id: String(r.id),
          type: r.type as LoyaltyEntry["type"],
          points: num(r.points),
          balanceAfter: num(r.balance_after),
          note: String(r.note ?? ""),
          expiresAt: (r.expires_at as Date | null) ?? null,
          createdAt: r.created_at as Date,
          order: r.order_id
            ? { id: String(r.order_id), code: String(r.order_code), totalVnd: num(r.order_total) }
            : null,
        })),
      };
    },

    async enroll(input, actorId, now) {
      try {
        return await enrollOnce(input, actorId, now);
      } catch (error) {
        // A concurrent enrolment of the same phone: report it as already a member.
        if (
          error instanceof Prisma.PrismaClientKnownRequestError &&
          (error.code === "P2002" || error.code === "P2034")
        )
          return null;
        throw error;
      }
    },
  };

  function enrollOnce(input: EnrollInput, actorId: string, now: Date) {
    return db.$transaction(
      async (tx) => {
        const existing = await tx.customer.findUnique({ where: { phone: input.phone } });
        if (existing?.joinedAt) return null;
        const profile = {
          fullName: input.fullName,
          ...(input.email !== null ? { email: input.email } : {}),
          joinedAt: now,
          consentAt: now,
        };
        const customer = existing
          ? await tx.customer.update({ where: { id: existing.id }, data: profile })
          : await tx.customer.create({
              // The phone is checked in person at the counter.
              data: { phone: input.phone, verifiedAt: now, ...profile },
            });
        await tx.auditLog.create({
          data: {
            actorId,
            targetId: customer.id,
            action: "MEMBER_ENROLLED_BY_STAFF",
            reason: "Đăng ký hội viên tại cửa hàng",
            details: { phone: input.phone, existingCustomer: Boolean(existing) },
          },
        });
        return { id: customer.id, created: !existing };
      },
      { isolationLevel: "Serializable" },
    );
  }
}
