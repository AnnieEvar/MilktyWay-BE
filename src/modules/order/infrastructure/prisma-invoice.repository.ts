import { Prisma, type PrismaClient } from "../../../generated/prisma/client.js";
import type { InvoiceRecord, InvoiceRepository } from "../application/ports/invoice.repository.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const include = {
  branch: { select: { id: true, code: true, name: true, address: true, phone: true } },
  issuedBy: { select: { id: true, fullName: true } },
  order: {
    select: {
      code: true,
      paymentStatus: true,
      customerName: true,
      customerPhone: true,
      recipientName: true,
      recipientPhone: true,
      memberTier: true,
      payments: { select: { refunds: { select: { amountVnd: true } } } },
    },
  },
} satisfies Prisma.InvoiceInclude;

type Row = Prisma.InvoiceGetPayload<{ include: typeof include }>;

const toRecord = (row: Row): InvoiceRecord => ({
  id: row.id,
  code: row.code,
  orderId: row.orderId,
  orderCode: row.order.code,
  branch: row.branch,
  issuedAt: row.issuedAt,
  issuedBy: row.issuedBy,
  buyer: {
    name: row.buyerName,
    taxCode: row.buyerTaxCode,
    address: row.buyerAddress,
    email: row.buyerEmail,
  },
  subtotalVnd: row.subtotalVnd,
  discountVnd: row.discountVnd,
  shippingFeeVnd: row.shippingFeeVnd,
  totalVnd: row.totalVnd,
  refundedVnd: row.order.payments.reduce(
    (sum, payment) => sum + payment.refunds.reduce((s, refund) => s + refund.amountVnd, 0),
    0,
  ),
  paymentStatus: row.order.paymentStatus,
  customer: {
    name: row.order.customerName ?? row.order.recipientName,
    phone: row.order.customerPhone ?? row.order.recipientPhone,
    tier: row.order.memberTier,
  },
});

const dayStart = (iso: string) => new Date(`${iso}T00:00:00+07:00`);

export function createPrismaInvoiceRepository(db: PrismaClient): InvoiceRepository {
  return {
    async findByOrder(orderId) {
      const row = await db.invoice.findUnique({ where: { orderId }, include });
      return row ? toRecord(row) : null;
    },
    async find(idOrCode) {
      const row = await db.invoice.findUnique({
        where: UUID.test(idOrCode) ? { id: idOrCode } : { code: idOrCode.toUpperCase() },
        include,
      });
      return row ? toRecord(row) : null;
    },
    async list({ branchIds, from, to, q, page, pageSize }) {
      const term = q?.trim();
      const where: Prisma.InvoiceWhereInput = {
        ...(branchIds ? { branchId: { in: branchIds } } : {}),
        ...(from || to
          ? {
              issuedAt: {
                ...(from ? { gte: dayStart(from) } : {}),
                ...(to ? { lt: new Date(dayStart(to).getTime() + 86_400_000) } : {}),
              },
            }
          : {}),
        ...(term
          ? {
              OR: [
                { code: { contains: term, mode: "insensitive" } },
                { order: { code: { contains: term, mode: "insensitive" } } },
                { buyerName: { contains: term, mode: "insensitive" } },
                { order: { customerPhone: { contains: term } } },
                { order: { recipientPhone: { contains: term } } },
              ],
            }
          : {}),
      };
      const [rows, total] = await Promise.all([
        db.invoice.findMany({
          where,
          include,
          orderBy: [{ issuedAt: "desc" }, { code: "desc" }],
          skip: (page - 1) * pageSize,
          take: pageSize,
        }),
        db.invoice.count({ where }),
      ]);
      return { items: rows.map(toRecord), total };
    },
    async create(input) {
      try {
        const row = await db.$transaction(async (tx) => {
          if (await tx.invoice.findUnique({ where: { orderId: input.orderId } })) return null;
          const sequence = await tx.$queryRaw<{ last_value: number }[]>`
            INSERT INTO invoice_sequences (branch_id, last_value) VALUES (${input.branchId}::uuid, 1)
            ON CONFLICT (branch_id) DO UPDATE SET last_value = invoice_sequences.last_value + 1
            RETURNING last_value`;
          const value = Number(sequence[0]?.last_value);
          return tx.invoice.create({
            data: {
              code: `HD-${input.branchCode}-${String(value).padStart(6, "0")}`,
              orderId: input.orderId,
              branchId: input.branchId,
              issuedAt: input.issuedAt,
              issuedById: input.issuedById,
              buyerName: input.buyer.name,
              buyerTaxCode: input.buyer.taxCode,
              buyerAddress: input.buyer.address,
              buyerEmail: input.buyer.email,
              subtotalVnd: input.subtotalVnd,
              discountVnd: input.discountVnd,
              shippingFeeVnd: input.shippingFeeVnd,
              totalVnd: input.totalVnd,
            },
            include,
          });
        });
        return row ? toRecord(row) : null;
      } catch (error) {
        // Two issues of the same order at once: the second sees the unique order_id.
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002")
          return null;
        throw error;
      }
    },
  };
}
