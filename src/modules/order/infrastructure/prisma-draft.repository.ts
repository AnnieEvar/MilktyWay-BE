import { Prisma, type PrismaClient } from "../../../generated/prisma/client.js";
import type {
  DraftLine,
  DraftRecord,
  DraftRepository,
  DraftStatus,
} from "../application/ports/draft.repository.js";

type Database = PrismaClient | Prisma.TransactionClient;

const include = {
  branch: { select: { id: true, code: true, name: true } },
  terminal: { select: { id: true, code: true } },
  heldBy: { select: { id: true, fullName: true } },
  claimedBy: { select: { id: true, fullName: true } },
} satisfies Prisma.PosDraftInclude;

type Row = Prisma.PosDraftGetPayload<{ include: typeof include }>;

const toRecord = (row: Row): DraftRecord => ({
  id: row.id,
  code: row.code,
  clientRequestId: row.clientRequestId,
  branch: row.branch,
  terminal: row.terminal,
  shiftId: row.shiftId,
  channel: row.channel as DraftRecord["channel"],
  label: row.label,
  customerPhone: row.customerPhone,
  promotionCodes: row.promotionCodes,
  note: row.note,
  lines: row.lines as unknown as DraftLine[],
  cupCount: row.cupCount,
  subtotalVnd: row.subtotalVnd,
  status: row.status as DraftStatus,
  heldBy: row.heldBy,
  heldAt: row.heldAt,
  claimedBy: row.claimedBy,
  claimedTerminalId: row.claimedTerminalId,
  claimedShiftId: row.claimedShiftId,
  claimExpiresAt: row.claimExpiresAt,
  convertedOrderId: row.convertedOrderId,
  convertedAt: row.convertedAt,
  discardedAt: row.discardedAt,
  discardReason: row.discardReason,
  lockVersion: row.lockVersion,
  createdAt: row.createdAt,
  updatedAt: row.updatedAt,
});

/** HELD includes CLAIMED drafts whose claim has expired (released lazily, POS-05). */
function statusWhere(status: DraftStatus | "ACTIVE", now: Date): Prisma.PosDraftWhereInput {
  if (status === "ACTIVE") return { status: { in: ["HELD", "CLAIMED"] } };
  if (status === "HELD")
    return { OR: [{ status: "HELD" }, { status: "CLAIMED", claimExpiresAt: { lte: now } }] };
  if (status === "CLAIMED") return { status: "CLAIMED", claimExpiresAt: { gt: now } };
  return { status };
}

export function createPrismaDraftRepository(db: Database): DraftRepository {
  return {
    async findDraft(id) {
      const row = await db.posDraft.findUnique({ where: { id }, include });
      return row ? toRecord(row) : null;
    },
    async findDraftByRequest(clientRequestId) {
      const row = await db.posDraft.findUnique({ where: { clientRequestId }, include });
      return row ? toRecord(row) : null;
    },
    async listDrafts({ branchIds, terminalId, shiftId, status, q, page, pageSize, now }) {
      const term = q?.trim().toLowerCase();
      const where: Prisma.PosDraftWhereInput = {
        AND: [
          branchIds ? { branchId: { in: branchIds } } : {},
          terminalId ? { terminalId } : {},
          shiftId ? { shiftId } : {},
          statusWhere(status, now),
          term ? { searchText: { contains: term } } : {},
        ],
      };
      const [rows, total] = await Promise.all([
        db.posDraft.findMany({
          where,
          include,
          orderBy: [{ heldAt: "desc" }, { id: "asc" }],
          skip: (page - 1) * pageSize,
          take: pageSize,
        }),
        db.posDraft.count({ where }),
      ]);
      return { items: rows.map(toRecord), total };
    },
    async createDraft({ branchId, branchCode, clientRequestId, heldById, heldAt, ...fields }) {
      const sequence = await db.$queryRaw<{ last_value: number }[]>`
        INSERT INTO pos_draft_sequences (branch_id, last_value) VALUES (${branchId}::uuid, 1)
        ON CONFLICT (branch_id) DO UPDATE SET last_value = pos_draft_sequences.last_value + 1
        RETURNING last_value`;
      const code = `GH-${branchCode}-${String(Number(sequence[0]?.last_value)).padStart(4, "0")}`;
      const row = await db.posDraft.create({
        data: {
          ...fields,
          lines: fields.lines as unknown as Prisma.InputJsonValue,
          searchText: `${code.toLowerCase()} ${fields.searchText}`,
          code,
          clientRequestId,
          branchId,
          heldById,
          heldAt,
          status: "HELD",
        },
        include,
      });
      return toRecord(row);
    },
    async updateDraft(id, lockVersion, patch) {
      const { fields, claim, discarded, ...rest } = patch;
      const result = await db.posDraft.updateMany({
        where: { id, lockVersion },
        data: {
          ...(fields
            ? {
                ...fields,
                ...(fields.lines
                  ? { lines: fields.lines as unknown as Prisma.InputJsonValue }
                  : {}),
              }
            : {}),
          ...rest,
          ...(claim === null
            ? {
                claimedById: null,
                claimedTerminalId: null,
                claimedShiftId: null,
                claimExpiresAt: null,
              }
            : claim
              ? claim
              : {}),
          ...(discarded ?? {}),
          lockVersion: { increment: 1 },
        } as Prisma.PosDraftUncheckedUpdateManyInput,
      });
      return result.count === 1;
    },
  };
}
