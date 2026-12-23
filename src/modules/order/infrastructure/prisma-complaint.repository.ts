import { Prisma, type PrismaClient } from "../../../generated/prisma/client.js";
import type {
  ComplaintCategory,
  ComplaintRecord,
  ComplaintRepository,
  ComplaintStatus,
} from "../application/ports/complaint.repository.js";

const include = {
  order: { select: { id: true, code: true, status: true } },
  branch: { select: { id: true, code: true, name: true } },
  customer: { select: { fullName: true, phone: true } },
  responder: { select: { id: true, fullName: true } },
} satisfies Prisma.OrderComplaintInclude;

type Row = Prisma.OrderComplaintGetPayload<{ include: typeof include }>;

const toRecord = (row: Row): ComplaintRecord => ({
  id: row.id,
  customerId: row.customerId,
  order: row.order,
  branch: row.branch,
  customer: { name: row.customer.fullName, phone: row.customer.phone },
  category: row.category as ComplaintCategory,
  content: row.content,
  status: row.status as ComplaintStatus,
  response: row.response,
  respondedBy: row.responder,
  respondedAt: row.respondedAt,
  lockVersion: row.lockVersion,
  createdAt: row.createdAt,
  updatedAt: row.updatedAt,
});

export function createPrismaComplaintRepository(db: PrismaClient): ComplaintRepository {
  return {
    async list({ customerId, branchIds, status, orderId, page, pageSize }) {
      const where: Prisma.OrderComplaintWhereInput = {
        ...(customerId ? { customerId } : {}),
        ...(branchIds ? { branchId: { in: branchIds } } : {}),
        ...(status ? { status } : {}),
        ...(orderId ? { orderId } : {}),
      };
      const [rows, total] = await Promise.all([
        db.orderComplaint.findMany({
          where,
          include,
          orderBy: [{ createdAt: "desc" }, { id: "asc" }],
          skip: (page - 1) * pageSize,
          take: pageSize,
        }),
        db.orderComplaint.count({ where }),
      ]);
      return { items: rows.map(toRecord), total };
    },
    async find(id) {
      const row = await db.orderComplaint.findUnique({ where: { id }, include });
      return row ? toRecord(row) : null;
    },
    async create(input) {
      for (let attempt = 0; ; attempt += 1) {
        try {
          return await db.$transaction(
            async (tx) => {
              const open = await tx.orderComplaint.count({
                where: { orderId: input.orderId, status: "OPEN" },
              });
              if (open > 0) return null;
              return toRecord(await tx.orderComplaint.create({ data: input, include }));
            },
            { isolationLevel: "Serializable" },
          );
        } catch (error) {
          if (
            error instanceof Prisma.PrismaClientKnownRequestError &&
            error.code === "P2034" &&
            attempt < 3
          )
            continue;
          throw error;
        }
      }
    },
    async respond(id, lockVersion, input) {
      const result = await db.orderComplaint.updateMany({
        where: { id, lockVersion, status: "OPEN" },
        data: {
          status: input.status,
          response: input.response,
          respondedBy: input.respondedBy,
          respondedAt: input.at,
          lockVersion: { increment: 1 },
        },
      });
      return result.count === 1;
    },
  };
}
