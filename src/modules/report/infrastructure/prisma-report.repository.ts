import { Prisma, type PrismaClient } from "../../../generated/prisma/client.js";
import { AppError, notFound } from "../../../shared/application/errors.js";
import { orderListWhere } from "../../order/infrastructure/prisma-order.repository.js";
import { assertFileAttachable } from "../../../shared/infrastructure/storage/private-files.js";
import { expenseCategories, type ExpenseCategory, type PlCell } from "../domain/profit-loss.js";
import { lastDayOfMonth } from "../domain/period.js";
import type {
  ExpenseFilter,
  ExpenseRecord,
  ReportRepository,
  ReportUnitOfWork,
  SalesFilter,
  SalesGroup,
  SalesRow,
} from "../application/ports/report.repository.js";

type Database = PrismaClient | Prisma.TransactionClient;

const num = (value: unknown) => Number(value ?? 0);
const toDate = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const fromDate = (date: Date) => date.toISOString().slice(0, 10);
const OPEN_STATUSES = [
  "AWAITING_PAYMENT",
  "PENDING_CONFIRMATION",
  "CONFIRMED",
  "PREPARING",
  "READY",
  "DELIVERING",
];

/** Vietnam is UTC+7 all year (no DST): a fixed offset avoids depending on the server's tz data. */
const KEY: Record<SalesGroup, Prisma.Sql> = {
  hour: Prisma.sql`extract(hour from (o.created_at AT TIME ZONE 'UTC') + interval '7 hours')::int::text`,
  day: Prisma.sql`to_char(o.business_date, 'YYYY-MM-DD')`,
  week: Prisma.sql`to_char(date_trunc('week', o.business_date), 'YYYY-MM-DD')`,
  month: Prisma.sql`to_char(o.business_date, 'YYYY-MM')`,
  quarter: Prisma.sql`to_char(o.business_date, 'YYYY') || '-Q' || to_char(o.business_date, 'Q')`,
  branch: Prisma.sql`o.branch_id::text`,
  channel: Prisma.sql`o.channel::text`,
  shift: Prisma.sql`o.shift_id::text`,
  none: Prisma.sql`'all'`,
};

/** Orders of a status in a business-date range, branches and channel (BR-R01). */
function orderScope(filter: SalesFilter, status: string | string[], extra?: Prisma.Sql) {
  const statuses = Array.isArray(status) ? status : [status];
  return Prisma.sql`o.status::text = ANY(${statuses}::text[])
    AND o.business_date BETWEEN ${filter.from}::date AND ${filter.to}::date
    ${filter.branchIds ? Prisma.sql`AND o.branch_id = ANY(${filter.branchIds}::uuid[])` : Prisma.empty}
    ${filter.channel ? Prisma.sql`AND o.channel::text = ${filter.channel}` : Prisma.empty}
    ${extra ?? Prisma.empty}`;
}

const expenseInclude = {
  branch: { select: { id: true, code: true, name: true } },
  attachmentFile: { select: { id: true, name: true, contentType: true, sizeBytes: true } },
} as const;

const toExpense = (
  row: Prisma.ExpenseGetPayload<{ include: typeof expenseInclude }>,
): ExpenseRecord => ({
  id: row.id,
  code: row.code,
  branch: row.branch,
  category: row.category,
  amountVnd: Number(row.amountVnd),
  expenseDate: fromDate(row.expenseDate),
  description: row.description,
  attachmentName: row.attachmentName,
  attachment: row.attachmentFile
    ? {
        fileId: row.attachmentFile.id,
        name: row.attachmentFile.name,
        contentType: row.attachmentFile.contentType,
        sizeBytes: row.attachmentFile.sizeBytes,
      }
    : null,
  status: row.status,
  createdById: row.createdById,
  reviewedById: row.reviewedById,
  reviewedAt: row.reviewedAt,
  reviewNote: row.reviewNote,
  voidedById: row.voidedById,
  voidedAt: row.voidedAt,
  voidReason: row.voidReason,
  lockVersion: row.lockVersion,
  createdAt: row.createdAt,
  updatedAt: row.updatedAt,
});

function expenseWhere(filter: ExpenseFilter): Prisma.ExpenseWhereInput {
  const q = filter.q?.trim();
  return {
    ...(filter.branchIds ? { branchId: { in: filter.branchIds } } : {}),
    ...(filter.category ? { category: filter.category } : {}),
    ...(filter.status ? { status: filter.status } : {}),
    ...(filter.from || filter.to
      ? {
          expenseDate: {
            ...(filter.from ? { gte: toDate(filter.from) } : {}),
            ...(filter.to ? { lte: toDate(filter.to) } : {}),
          },
        }
      : {}),
    ...(q
      ? {
          OR: [
            { code: { contains: q, mode: "insensitive" } },
            { description: { contains: q, mode: "insensitive" } },
          ],
        }
      : {}),
  };
}

export function createPrismaReportRepository(db: Database): ReportRepository {
  return {
    async branches(ids) {
      return db.branch.findMany({
        where: ids ? { id: { in: ids } } : {},
        select: { id: true, code: true, name: true, isActive: true },
        orderBy: { code: "asc" },
      });
    },
    activeBranchCount: () => db.branch.count({ where: { isActive: true } }),

    // --- Sales ---------------------------------------------------------------
    async sales(filter, group, splitByBranch) {
      const key = KEY[group];
      const branch = splitByBranch ? Prisma.sql`o.branch_id::text` : Prisma.sql`NULL::text`;
      const shiftOnly = group === "shift" ? Prisma.sql`AND o.shift_id IS NOT NULL` : undefined;
      const [completed, items, cancelled, refunds] = await Promise.all([
        db.$queryRaw<Record<string, unknown>[]>`
          SELECT ${key} AS key, ${branch} AS branch_id, count(*)::int AS order_count,
                 sum(o.subtotal_vnd)::bigint AS gross,
                 sum(o.member_discount_vnd)::bigint AS member_discount,
                 sum(o.promotion_discount_vnd)::bigint AS promotion_discount,
                 sum(o.manual_discount_vnd)::bigint AS manual_discount,
                 sum(o.shipping_fee_vnd)::bigint AS shipping,
                 sum(o.total_vnd)::bigint AS collected,
                 coalesce(sum(o.cost_of_goods_vnd), 0)::bigint AS actual_cogs,
                 sum(CASE WHEN o.cost_of_goods_vnd IS NULL THEN 0 ELSE o.subtotal_vnd END)::bigint
                   AS costed_gross
          FROM orders o WHERE ${orderScope(filter, "COMPLETED", shiftOnly)}
          GROUP BY 1, 2`,
        db.$queryRaw<Record<string, unknown>[]>`
          SELECT ${key} AS key, ${branch} AS branch_id,
                 sum(oi.quantity)::bigint AS items,
                 sum(CASE WHEN oi.product_type = 'DRINK' THEN oi.quantity ELSE 0 END)::bigint AS drinks
          FROM orders o JOIN order_items oi ON oi.order_id = o.order_id
          WHERE ${orderScope(filter, "COMPLETED", shiftOnly)}
          GROUP BY 1, 2`,
        db.$queryRaw<Record<string, unknown>[]>`
          SELECT ${key} AS key, ${branch} AS branch_id, count(*)::int AS cancelled_count,
                 sum(o.subtotal_vnd)::bigint AS cancelled_value
          FROM orders o WHERE ${orderScope(filter, "CANCELLED", shiftOnly)}
          GROUP BY 1, 2`,
        db.$queryRaw<Record<string, unknown>[]>`
          SELECT ${key} AS key, ${branch} AS branch_id, sum(r.amount_vnd)::bigint AS refunded
          FROM refunds r
          JOIN payments p ON p.payment_id = r.payment_id
          JOIN orders o ON o.order_id = p.order_id
          WHERE ${orderScope(filter, "COMPLETED", shiftOnly)}
          GROUP BY 1, 2`,
      ]);
      const rows = new Map<string, SalesRow>();
      const row = (r: Record<string, unknown>) => {
        const id = `${String(r.key)}|${String(r.branch_id ?? "")}`;
        let current = rows.get(id);
        if (!current) {
          current = {
            key: String(r.key),
            branchId: (r.branch_id as string | null) ?? null,
            orderCount: 0,
            gross: 0,
            memberDiscount: 0,
            promotionDiscount: 0,
            manualDiscount: 0,
            refunded: 0,
            actualCogs: 0,
            costedGross: 0,
            shipping: 0,
            collected: 0,
            items: 0,
            drinks: 0,
            cancelledCount: 0,
            cancelledValue: 0,
          };
          rows.set(id, current);
        }
        return current;
      };
      for (const r of completed)
        Object.assign(row(r), {
          orderCount: num(r.order_count),
          gross: num(r.gross),
          memberDiscount: num(r.member_discount),
          promotionDiscount: num(r.promotion_discount),
          manualDiscount: num(r.manual_discount),
          shipping: num(r.shipping),
          collected: num(r.collected),
          actualCogs: num(r.actual_cogs),
          costedGross: num(r.costed_gross),
        });
      for (const r of items) Object.assign(row(r), { items: num(r.items), drinks: num(r.drinks) });
      for (const r of cancelled)
        Object.assign(row(r), {
          cancelledCount: num(r.cancelled_count),
          cancelledValue: num(r.cancelled_value),
        });
      for (const r of refunds) row(r).refunded = num(r.refunded);
      return [...rows.values()];
    },
    async cancelReasons(filter) {
      const rows = await db.$queryRaw<Record<string, unknown>[]>`
        SELECT o.cancel_reason::text AS reason, count(*)::int AS count, sum(o.subtotal_vnd)::bigint AS value
        FROM orders o WHERE ${orderScope(filter, "CANCELLED")}
        GROUP BY 1 ORDER BY 2 DESC, 1`;
      return rows.map((r) => ({
        reason: String(r.reason),
        count: num(r.count),
        valueVnd: num(r.value),
      }));
    },
    async openCount(filter) {
      const rows = await db.$queryRaw<{ n: number }[]>`
        SELECT count(*)::int AS n FROM orders o WHERE ${orderScope(filter, OPEN_STATUSES)}`;
      return num(rows[0]?.n);
    },
    async shifts(ids) {
      if (ids.length === 0) return [];
      const rows = await db.cashShift.findMany({
        where: { id: { in: ids } },
        select: {
          id: true,
          openedAt: true,
          closedAt: true,
          terminal: { select: { code: true, branch: { select: { code: true } } } },
        },
      });
      return rows.map((r) => ({
        id: r.id,
        terminalCode: r.terminal.code,
        branchCode: r.terminal.branch.code,
        openedAt: r.openedAt,
        closedAt: r.closedAt,
      }));
    },
    async products(filter, group, categoryId) {
      const key =
        group === "variant"
          ? Prisma.sql`oi.variant_id::text`
          : group === "product"
            ? Prisma.sql`oi.product_id::text`
            : Prisma.sql`p.category_id::text`;
      const category = categoryId ? Prisma.sql`AND p.category_id = ${categoryId}::uuid` : undefined;
      const rows = await db.$queryRaw<Record<string, unknown>[]>`
        SELECT ${key} AS key,
               (array_agg(oi.product_id::text ORDER BY o.created_at DESC))[1] AS product_id,
               (array_agg(oi.product_code ORDER BY o.created_at DESC))[1] AS product_code,
               (array_agg(oi.product_name ORDER BY o.created_at DESC))[1] AS product_name,
               (array_agg(oi.variant_id::text ORDER BY o.created_at DESC))[1] AS variant_id,
               (array_agg(oi.sku ORDER BY o.created_at DESC))[1] AS sku,
               (array_agg(oi.size_code::text ORDER BY o.created_at DESC))[1] AS size_code,
               (array_agg(p.category_id::text ORDER BY o.created_at DESC))[1] AS category_id,
               sum(oi.quantity)::bigint AS quantity,
               count(DISTINCT o.order_id)::int AS order_count,
               sum(oi.line_total_vnd)::bigint AS gross,
               sum(oi.discount_vnd)::bigint AS discount,
               -- Refunds are per order: each line takes its share of the order's item value,
               -- capped at that value (a refund of the shipping fee is no product sale).
               round(sum(CASE WHEN rf.amount IS NULL OR ln.net IS NULL OR ln.net <= 0 THEN 0
                         ELSE least(rf.amount, ln.net)::numeric
                              * (oi.line_total_vnd - oi.discount_vnd) / ln.net END))::bigint
                 AS refunded
        FROM orders o
        JOIN order_items oi ON oi.order_id = o.order_id
        JOIN products p ON p.product_id = oi.product_id
        LEFT JOIN LATERAL (
          SELECT sum(r.amount_vnd) AS amount
          FROM refunds r JOIN payments pm ON pm.payment_id = r.payment_id
          WHERE pm.order_id = o.order_id
        ) rf ON true
        LEFT JOIN LATERAL (
          SELECT sum(i.line_total_vnd - i.discount_vnd) AS net
          FROM order_items i
          WHERE i.order_id = o.order_id AND rf.amount IS NOT NULL
        ) ln ON true
        WHERE ${orderScope(filter, "COMPLETED", category)}
        GROUP BY 1`;
      return rows.map((r) => ({
        key: String(r.key),
        productId: String(r.product_id),
        productCode: String(r.product_code),
        productName: String(r.product_name),
        variantId: String(r.variant_id),
        sku: String(r.sku),
        sizeCode: String(r.size_code),
        categoryId: String(r.category_id),
        quantity: num(r.quantity),
        orderCount: num(r.order_count),
        gross: num(r.gross),
        discount: num(r.discount),
        refunded: num(r.refunded),
      }));
    },
    categories: (ids) =>
      db.category.findMany({
        where: { id: { in: ids } },
        select: { id: true, code: true, name: true },
      }),

    // --- Promotions --------------------------------------------------------------
    async promotionUsage(filter) {
      const rows = await db.$queryRaw<Record<string, unknown>[]>`
        SELECT op.promotion_id::text AS id, count(*)::int AS uses,
               sum(op.discount_vnd)::bigint AS discount, sum(o.subtotal_vnd)::bigint AS gross,
               coalesce(sum(rf.amount), 0)::bigint AS refunded
        FROM order_promotions op JOIN orders o ON o.order_id = op.order_id
        LEFT JOIN LATERAL (
          SELECT sum(r.amount_vnd) AS amount
          FROM refunds r JOIN payments pm ON pm.payment_id = r.payment_id
          WHERE pm.order_id = o.order_id
        ) rf ON true
        WHERE op.status = 'APPLIED' AND ${orderScope(filter, "COMPLETED")}
        GROUP BY 1`;
      return rows.map((r) => ({
        promotionId: String(r.id),
        uses: num(r.uses),
        discount: num(r.discount),
        ordersGross: num(r.gross),
        refunded: num(r.refunded),
      }));
    },
    async pendingPromotionUses(filter) {
      const rows = await db.$queryRaw<Record<string, unknown>[]>`
        SELECT op.promotion_id::text AS id, count(*)::int AS uses
        FROM order_promotions op JOIN orders o ON o.order_id = op.order_id
        WHERE op.status = 'APPLIED' AND ${orderScope(filter, OPEN_STATUSES)}
        GROUP BY 1`;
      return new Map(rows.map((r) => [String(r.id), num(r.uses)]));
    },
    async promotions(ids) {
      if (ids.length === 0) return [];
      const [rows, used] = await Promise.all([
        db.promotion.findMany({
          where: { id: { in: ids } },
          include: {
            branches: { include: { branch: { select: { id: true, code: true, name: true } } } },
          },
        }),
        db.orderPromotion.groupBy({
          by: ["promotionId"],
          where: { promotionId: { in: ids }, status: "APPLIED" },
          _sum: { discountVnd: true },
        }),
      ]);
      const usedOf = new Map(used.map((u) => [u.promotionId, u._sum.discountVnd ?? 0]));
      return rows.map((p) => ({
        id: p.id,
        code: p.code,
        name: p.name,
        discountType: p.discountType,
        startsOn: fromDate(p.startsOn),
        endsOn: fromDate(p.endsOn),
        branchMode: p.branchMode,
        branches: p.branches.map((b) => b.branch).sort((a, b) => a.code.localeCompare(b.code)),
        budgetVnd: p.budgetVnd,
        budgetUsedVnd: usedOf.get(p.id) ?? 0,
      }));
    },

    // --- Members -----------------------------------------------------------------
    async memberActivity(filter) {
      const rows = await db.$queryRaw<Record<string, unknown>[]>`
        SELECT o.customer_id::text AS id, c.full_name AS name, c.phone AS phone,
               count(*)::int AS order_count,
               sum(o.subtotal_vnd - o.member_discount_vnd - o.promotion_discount_vnd - o.manual_discount_vnd
                   - coalesce((SELECT sum(rf.amount_vnd) FROM payments p JOIN refunds rf ON rf.payment_id = p.payment_id WHERE p.order_id = o.order_id), 0))::bigint AS net,
               max(o.created_at) AS last_at,
               (mode() WITHIN GROUP (ORDER BY o.branch_id))::text AS favorite,
               array_agg(to_char(o.business_date, 'YYYY-MM-DD')) AS dates,
               (SELECT to_char(min(f.business_date), 'YYYY-MM-DD') FROM orders f
                 WHERE f.customer_id = o.customer_id AND f.status = 'COMPLETED') AS first_date,
               (SELECT coalesce(sum(lt.points), 0)::int FROM loyalty_transactions lt
                 WHERE lt.customer_id = o.customer_id
                   AND (lt.expires_at IS NULL OR lt.expires_at >= ((${filter.to}::date + 1)::timestamp AT TIME ZONE 'Asia/Ho_Chi_Minh'))) AS points
        FROM orders o JOIN customers c ON c.customer_id = o.customer_id AND c.joined_at IS NOT NULL
        WHERE ${orderScope(filter, "COMPLETED")}
        GROUP BY o.customer_id, c.full_name, c.phone`;
      return rows.map((r) => ({
        customerId: String(r.id),
        name: (r.name as string | null) ?? null,
        phone: String(r.phone),
        orderCount: num(r.order_count),
        netSales: num(r.net),
        lastOrderAt: r.last_at as Date,
        favoriteBranchId: String(r.favorite),
        orderDates: (r.dates as string[]) ?? [],
        firstOrderDate: String(r.first_date),
        points: num(r.points),
      }));
    },
    async guestSales(filter) {
      const rows = await db.$queryRaw<Record<string, unknown>[]>`
        SELECT count(*)::int AS n,
               coalesce(sum(o.subtotal_vnd - o.member_discount_vnd - o.promotion_discount_vnd - o.manual_discount_vnd
                   - coalesce((SELECT sum(rf.amount_vnd) FROM payments p JOIN refunds rf ON rf.payment_id = p.payment_id WHERE p.order_id = o.order_id), 0)), 0)::bigint AS net
        FROM orders o LEFT JOIN customers c ON c.customer_id = o.customer_id
        WHERE ${orderScope(filter, "COMPLETED")} AND c.joined_at IS NULL`;
      return { orderCount: num(rows[0]?.n), netSales: num(rows[0]?.net) };
    },
    async memberPoints(to) {
      const rows = await db.$queryRaw<{ points: number }[]>`
        SELECT coalesce(sum(lt.points), 0)::int AS points
        FROM customers c LEFT JOIN loyalty_transactions lt ON lt.customer_id = c.customer_id
          AND (lt.expires_at IS NULL OR lt.expires_at >= ((${to}::date + 1)::timestamp AT TIME ZONE 'Asia/Ho_Chi_Minh'))
        WHERE c.joined_at IS NOT NULL
          AND ((c.joined_at AT TIME ZONE 'UTC') + interval '7 hours')::date <= ${to}::date
        GROUP BY c.customer_id`;
      return rows.map((r) => num(r.points));
    },
    async newMembers({ from, to }) {
      const rows = await db.$queryRaw<{ n: number }[]>`
        SELECT count(*)::int AS n FROM customers c
        WHERE c.joined_at IS NOT NULL
          AND ((c.joined_at AT TIME ZONE 'UTC') + interval '7 hours')::date BETWEEN ${from}::date AND ${to}::date`;
      return num(rows[0]?.n);
    },

    // --- Profit and loss ------------------------------------------------------------
    async plCells(months, branchIds) {
      if (months.length === 0) return [];
      const from = `${months[0]}-01`;
      const to = lastDayOfMonth(months[months.length - 1] as string);
      const branchSql = (column: Prisma.Sql) =>
        branchIds ? Prisma.sql`AND ${column} = ANY(${branchIds}::uuid[])` : Prisma.empty;
      const [sales, expenses, refunds] = await Promise.all([
        db.$queryRaw<Record<string, unknown>[]>`
          SELECT o.branch_id::text AS branch_id, to_char(o.business_date, 'YYYY-MM') AS month,
                 count(*)::int AS n, sum(o.subtotal_vnd)::bigint AS gross,
                 sum(o.member_discount_vnd + o.promotion_discount_vnd + o.manual_discount_vnd)::bigint AS discount,
                 coalesce(sum(o.cost_of_goods_vnd), 0)::bigint AS actual_cogs,
                 sum(CASE WHEN o.cost_of_goods_vnd IS NULL THEN 0 ELSE o.subtotal_vnd END)::bigint
                   AS costed_gross
          FROM orders o
          WHERE o.status = 'COMPLETED' AND o.business_date BETWEEN ${from}::date AND ${to}::date
            ${branchSql(Prisma.sql`o.branch_id`)}
          GROUP BY 1, 2`,
        db.$queryRaw<Record<string, unknown>[]>`
          SELECT e.branch_id::text AS branch_id, to_char(e.expense_date, 'YYYY-MM') AS month,
                 e.category::text AS category, sum(e.amount_vnd)::bigint AS amount
          FROM expenses e
          WHERE e.status = 'APPROVED' AND e.expense_date BETWEEN ${from}::date AND ${to}::date
            ${branchSql(Prisma.sql`e.branch_id`)}
          GROUP BY 1, 2, 3`,
        db.$queryRaw<Record<string, unknown>[]>`
          SELECT o.branch_id::text AS branch_id, to_char(o.business_date, 'YYYY-MM') AS month,
                 sum(r.amount_vnd)::bigint AS refunded
          FROM refunds r
          JOIN payments p ON p.payment_id = r.payment_id
          JOIN orders o ON o.order_id = p.order_id
          WHERE o.status = 'COMPLETED' AND o.business_date BETWEEN ${from}::date AND ${to}::date
            ${branchSql(Prisma.sql`o.branch_id`)}
          GROUP BY 1, 2`,
      ]);
      const cells = new Map<string, PlCell>();
      const cell = (branchId: string, month: string) => {
        const id = `${branchId}|${month}`;
        let current = cells.get(id);
        if (!current) {
          current = {
            branchId,
            month,
            orderCount: 0,
            gross: 0,
            discount: 0,
            refunded: 0,
            expenses: {},
          };
          cells.set(id, current);
        }
        return current;
      };
      for (const r of sales)
        Object.assign(cell(String(r.branch_id), String(r.month)), {
          orderCount: num(r.n),
          gross: num(r.gross),
          discount: num(r.discount),
          actualCogs: num(r.actual_cogs),
          costedGross: num(r.costed_gross),
        });
      for (const r of expenses)
        cell(String(r.branch_id), String(r.month)).expenses[r.category as ExpenseCategory] = num(
          r.amount,
        );
      for (const r of refunds)
        cell(String(r.branch_id), String(r.month)).refunded = num(r.refunded);
      return [...cells.values()];
    },

    // --- Expenses ------------------------------------------------------------------
    async listExpenses(filter, page) {
      const where = expenseWhere(filter);
      const [rows, total] = await Promise.all([
        db.expense.findMany({
          where,
          orderBy: [{ expenseDate: "desc" }, { createdAt: "desc" }],
          ...(page ? { skip: (page.page - 1) * page.pageSize, take: page.pageSize } : {}),
          include: expenseInclude,
        }),
        db.expense.count({ where }),
      ]);
      return { items: rows.map(toExpense), total };
    },
    async expenseSummary(filter) {
      const where = expenseWhere(filter);
      // Only APPROVED vouchers are spending: PENDING may still be rejected, REJECTED and
      // VOIDED never count (same rule as the P&L), so they stay out of the money totals.
      const [byCategory, byStatus] = await Promise.all([
        db.expense.groupBy({
          by: ["category"],
          where: { AND: [where, { status: "APPROVED" }] },
          _sum: { amountVnd: true },
        }),
        db.expense.groupBy({
          by: ["status"],
          where,
          _count: { _all: true },
          _sum: { amountVnd: true },
        }),
      ]);
      const categories = Object.fromEntries(expenseCategories.map((c) => [c, 0])) as Record<
        ExpenseCategory,
        number
      >;
      for (const row of byCategory) categories[row.category] = Number(row._sum.amountVnd ?? 0);
      const statuses = { PENDING: 0, APPROVED: 0, REJECTED: 0, VOIDED: 0 };
      const amounts = { PENDING: 0, APPROVED: 0, REJECTED: 0, VOIDED: 0 };
      for (const row of byStatus) {
        statuses[row.status] = row._count._all;
        amounts[row.status] = Number(row._sum.amountVnd ?? 0);
      }
      return {
        count: Object.values(statuses).reduce((a, b) => a + b, 0),
        totalVnd: amounts.APPROVED,
        pendingTotalVnd: amounts.PENDING,
        byCategory: categories,
        byStatus: statuses,
        amountByStatus: amounts,
      };
    },
    async findExpense(id) {
      const row = await db.expense.findUnique({
        where: { id },
        include: expenseInclude,
      });
      return row ? toExpense(row) : null;
    },
    async claimExpenseFile(fileId, ownerId, expenseId) {
      await assertFileAttachable(db as Prisma.TransactionClient, fileId, ownerId, "EXPENSE");
      const [file, linked] = await Promise.all([
        db.sharedFile.findUniqueOrThrow({ where: { id: fileId }, select: { name: true } }),
        db.expense.count({
          where: { attachmentFileId: fileId, ...(expenseId ? { id: { not: expenseId } } : {}) },
        }),
      ]);
      if (linked)
        throw new AppError(
          422,
          "FILE_ATTACHMENT_INVALID",
          "Choose a ready file of the correct purpose that you uploaded.",
        );
      return file;
    },
    async nextExpenseSequence(branchId) {
      const rows = await db.$queryRaw<{ last_value: number }[]>`
        INSERT INTO expense_sequences (branch_id, last_value) VALUES (${branchId}::uuid, 1)
        ON CONFLICT (branch_id) DO UPDATE SET last_value = expense_sequences.last_value + 1
        RETURNING last_value`;
      const value = rows[0]?.last_value;
      if (value === undefined) throw new Error("Expense sequence allocation failed.");
      return Number(value);
    },
    async createExpense(input) {
      const row = await db.expense.create({
        data: {
          ...input,
          amountVnd: BigInt(input.amountVnd),
          expenseDate: toDate(input.expenseDate),
        },
        select: { id: true },
      });
      return row.id;
    },
    async updateExpense(id, guard, patch) {
      const { amountVnd, expenseDate, ...rest } = patch;
      const result = await db.expense.updateMany({
        where: { id, lockVersion: guard.lockVersion, status: guard.status },
        data: {
          ...rest,
          ...(amountVnd !== undefined ? { amountVnd: BigInt(amountVnd) } : {}),
          ...(expenseDate !== undefined ? { expenseDate: toDate(expenseDate) } : {}),
          lockVersion: { increment: 1 },
        },
      });
      return result.count === 1;
    },
    async deleteExpense(id, guard) {
      const result = await db.expense.deleteMany({
        where: { id, lockVersion: guard.lockVersion, status: guard.status },
      });
      return result.count === 1;
    },
    async userNames(ids) {
      if (ids.length === 0) return new Map();
      const rows = await db.user.findMany({
        where: { id: { in: ids } },
        select: { id: true, fullName: true },
      });
      return new Map(rows.map((r) => [r.id, r.fullName]));
    },

    // --- Export ----------------------------------------------------------------------
    countOrders: (criteria) => db.order.count({ where: orderListWhere(criteria) }),
    async *exportOrders(criteria, batchSize) {
      const where = orderListWhere(criteria);
      let cursor: string | undefined;
      for (;;) {
        const rows = await db.order.findMany({
          where,
          orderBy: [{ createdAt: "asc" }, { id: "asc" }],
          take: batchSize,
          ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}),
          select: {
            id: true,
            code: true,
            businessDate: true,
            createdAt: true,
            channel: true,
            status: true,
            paymentStatus: true,
            customerName: true,
            recipientName: true,
            subtotalVnd: true,
            memberDiscountVnd: true,
            promotionDiscountVnd: true,
            manualDiscountVnd: true,
            shippingFeeVnd: true,
            totalVnd: true,
            branch: { select: { code: true } },
            items: { select: { quantity: true } },
            promotions: { select: { code: true }, orderBy: { createdAt: "asc" } },
            shift: { select: { openedAt: true, terminal: { select: { code: true } } } },
          },
        });
        if (rows.length === 0) return;
        yield rows.map((r) => ({
          code: r.code,
          businessDate: fromDate(r.businessDate),
          createdAt: r.createdAt,
          branchCode: r.branch.code,
          channel: r.channel,
          status: r.status,
          paymentStatus: r.paymentStatus,
          customerName: r.customerName ?? r.recipientName,
          itemCount: r.items.reduce((sum, item) => sum + item.quantity, 0),
          subtotalVnd: r.subtotalVnd,
          memberDiscountVnd: r.memberDiscountVnd,
          promotionDiscountVnd: r.promotionDiscountVnd,
          manualDiscountVnd: r.manualDiscountVnd,
          shippingFeeVnd: r.shippingFeeVnd,
          totalVnd: r.totalVnd,
          promotionCodes: r.promotions.map((p) => p.code),
          shift: r.shift
            ? { terminalCode: r.shift.terminal.code, openedAt: r.shift.openedAt }
            : null,
        }));
        if (rows.length < batchSize) return;
        cursor = rows[rows.length - 1]?.id;
      }
    },
    async audit(entry) {
      await db.auditLog.create({
        data: { ...entry, details: entry.details as Prisma.InputJsonValue },
      });
    },
  };
}

export function createPrismaReportUnitOfWork(prisma: PrismaClient): ReportUnitOfWork {
  return {
    async run(work) {
      for (let attempt = 0; ; attempt += 1) {
        try {
          return await prisma.$transaction((tx) => work(createPrismaReportRepository(tx)), {
            isolationLevel: "Serializable",
            timeout: 15_000,
          });
        } catch (error) {
          if (error instanceof Prisma.PrismaClientKnownRequestError) {
            const serialization =
              error.code === "P2034" ||
              (error.code === "P2010" && /40001|could not serialize/i.test(error.message));
            if (serialization && attempt < 3) continue;
            if (serialization)
              throw new AppError(
                409,
                "RP_CONCURRENT_UPDATE",
                "Dữ liệu đang được cập nhật. Vui lòng thử lại.",
              );
            if (error.code === "P2025") throw notFound();
          }
          throw error;
        }
      }
    },
  };
}
