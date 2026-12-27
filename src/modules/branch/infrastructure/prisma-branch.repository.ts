import { Prisma, type PrismaClient } from "../../../generated/prisma/client.js";
import { AppError, notFound } from "../../../shared/application/errors.js";
import type { BranchRepository, BranchUnitOfWork } from "../application/ports/branch.repository.js";
import type { CashShift, CashShiftHandover, CashShiftRejection } from "../domain/branch.js";

type Database = PrismaClient | Prisma.TransactionClient;
const terminalPublicFields = {
  id: true,
  branchId: true,
  code: true,
  isActive: true,
  lockVersion: true,
} as const;
const terminalProjection = { branchId: true, code: true } as const;
const shiftInclude = {
  terminal: { select: terminalProjection },
  openedBy: { select: { fullName: true } },
} as const;
type ShiftRecord = Prisma.CashShiftGetPayload<{ include: typeof shiftInclude }>;

/**
 * The handover column holds either the pending handover or, after HANDOVER-02, only
 * `{ lastRejection }` so the cashier can read why the count was sent back.
 */
function handoverState(json: unknown) {
  const value = (json ?? null) as
    (Partial<CashShiftHandover> & { lastRejection?: CashShiftRejection }) | null;
  return {
    handover: value?.id
      ? {
          ...(value as CashShiftHandover),
          reviewerEmployeeCode: value.reviewerEmployeeCode ?? null,
        }
      : null,
    lastRejection: value?.lastRejection
      ? {
          ...value.lastRejection,
          reviewerEmployeeCode: value.lastRejection.reviewerEmployeeCode ?? null,
        }
      : null,
  };
}

function toShift(record: ShiftRecord): CashShift {
  const { handover, lastRejection } = handoverState(record.handover);
  return {
    id: record.id,
    terminalId: record.terminalId,
    branchId: record.terminal.branchId,
    terminalCode: record.terminal.code,
    openedById: record.openedById,
    openedByName: record.openedBy.fullName,
    handover,
    lastRejection,
    closedById: record.closedById,
    openedAt: record.openedAt,
    closedAt: record.closedAt,
    openingCashVnd: record.openingCashVnd,
    closingCashVnd: record.closingCashVnd,
    note: record.note,
  };
}

export function createPrismaBranchRepository(db: Database): BranchRepository {
  return {
    async listBranches({ page, pageSize, includeInactive }) {
      const where = includeInactive ? {} : { isActive: true };
      const items = await db.branch.findMany({
        where,
        include: {
          deliveryZones: {
            where: includeInactive ? {} : { isActive: true },
            orderBy: { areaCode: "asc" },
          },
        },
        orderBy: [{ code: "asc" }, { id: "asc" }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      });
      return { items, total: await db.branch.count({ where }) };
    },
    findBranch: (id) => db.branch.findUnique({ where: { id }, include: { deliveryZones: true } }),
    createBranch: (input) => db.branch.create({ data: input, include: { deliveryZones: true } }),
    updateBranch: (id, input) =>
      db.branch.update({ where: { id }, data: input, include: { deliveryZones: true } }),
    async replaceDeliveryZones(branchId, zones) {
      await db.deliveryZone.deleteMany({ where: { branchId } });
      if (zones.length)
        await db.deliveryZone.createMany({ data: zones.map((zone) => ({ ...zone, branchId })) });
      return db.branch.findUniqueOrThrow({
        where: { id: branchId },
        include: { deliveryZones: { orderBy: { areaCode: "asc" } } },
      });
    },
    async listTerminals({ page, pageSize, branchId, terminalIds }) {
      const where = {
        branchId,
        archivedAt: null,
        ...(terminalIds ? { id: { in: terminalIds } } : {}),
      };
      const items = await db.posTerminal.findMany({
        where,
        select: terminalPublicFields,
        orderBy: [{ code: "asc" }, { id: "asc" }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      });
      return { items, total: await db.posTerminal.count({ where }) };
    },
    async findTerminal(id) {
      const terminal = await db.posTerminal.findUnique({
        where: { id },
        include: { branch: { select: { isActive: true } } },
      });
      return terminal
        ? {
            id: terminal.id,
            branchId: terminal.branchId,
            code: terminal.code,
            isActive: terminal.isActive,
            lockVersion: terminal.lockVersion,
            archivedAt: terminal.archivedAt,
            branchIsActive: terminal.branch.isActive,
          }
        : null;
    },
    async createTerminal(input) {
      try {
        return await db.posTerminal.create({ data: input, select: terminalPublicFields });
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002")
          throw new AppError(
            409,
            "BR_TERMINAL_ALREADY_EXISTS",
            "The branch already has a POS terminal.",
          );
        throw error;
      }
    },
    async updateTerminal(id, input) {
      const updated = await db.posTerminal.updateMany({
        where: { id, archivedAt: null, lockVersion: input.lockVersion },
        data: { isActive: input.isActive, lockVersion: { increment: 1 } },
      });
      return updated.count
        ? db.posTerminal.findUniqueOrThrow({ where: { id }, select: terminalPublicFields })
        : null;
    },
    async terminalBlockers(id) {
      const draftCount = await db.posDraft.count({
        where: {
          status: { in: ["HELD", "CLAIMED"] },
          OR: [{ terminalId: id }, { claimedTerminalId: id }],
        },
      });
      const pendingPaymentCount = await db.payment.count({
        where: {
          status: "PENDING",
          OR: [{ order: { terminalId: id } }, { shift: { terminalId: id } }],
        },
      });
      const unpaidOrderCount = await db.order.count({
        where: { terminalId: id, status: "AWAITING_PAYMENT", paymentStatus: "UNPAID" },
      });
      return { draftCount, pendingPaymentCount, unpaidOrderCount };
    },
    async auditTerminal(before, after, actorId, reason) {
      await db.auditLog.create({
        data: {
          actorId,
          branchId: before.branchId,
          targetId: before.id,
          targetType: "POS_TERMINAL",
          action: "POS_TERMINAL_AVAILABILITY_CHANGED",
          reason,
          details: {
            before: { isActive: before.isActive, lockVersion: before.lockVersion },
            after: { isActive: after.isActive, lockVersion: after.lockVersion },
          },
        },
      });
    },
    async hasOpenShift(branchId) {
      return (await db.cashShift.count({ where: { terminal: { branchId }, closedAt: null } })) > 0;
    },
    async listShifts({ page, pageSize, branchId, terminalIds, status }) {
      const where: Prisma.CashShiftWhereInput = {
        terminal: { branchId },
        ...(terminalIds ? { terminalId: { in: terminalIds } } : {}),
        ...(status === "OPEN"
          ? { closedAt: null }
          : status === "CLOSED"
            ? { closedAt: { not: null } }
            : {}),
      };
      const records = await db.cashShift.findMany({
        where,
        include: shiftInclude,
        orderBy: [{ openedAt: "desc" }, { id: "desc" }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      });
      return { items: records.map(toShift), total: await db.cashShift.count({ where }) };
    },
    async findShift(id) {
      const shift = await db.cashShift.findUnique({
        where: { id },
        include: shiftInclude,
      });
      return shift ? toShift(shift) : null;
    },
    async findActiveShift(terminalId) {
      const shift = await db.cashShift.findFirst({
        where: { terminalId, closedAt: null },
        include: shiftInclude,
      });
      return shift ? toShift(shift) : null;
    },
    async shiftCashFacts(id) {
      const payments = await db.payment.aggregate({
        where: { shiftId: id, status: "SUCCEEDED", method: { in: ["CASH", "COD"] } },
        _sum: { amountVnd: true },
      });
      const refunds = await db.refund.aggregate({
        where: { shiftId: id, payment: { method: { in: ["CASH", "COD"] } } },
        _sum: { amountVnd: true },
      });
      const pendingCount = await db.payment.count({ where: { shiftId: id, status: "PENDING" } });
      return {
        cashReceivedVnd: payments._sum.amountVnd ?? 0,
        cashRefundedVnd: refunds._sum.amountVnd ?? 0,
        pendingCount,
      };
    },
    handoverLots: (branchId, ids) =>
      db.inventoryLot.count({
        where: { id: { in: ids }, warehouse: { branchId, isActive: true } },
      }),
    async handoverReviewers({ branchId, now, excludeId, id }) {
      // The role-level permission matrix may take shifts.verifyHandover away from managers.
      const matrix = await db.permissionMatrix.findUnique({ where: { id: "staff" } });
      const overrides = (matrix?.overrides ?? {}) as Record<string, boolean>;
      if (overrides["BRANCH_MANAGER:shifts.verifyHandover"] === false) return [];
      return db.user.findMany({
        where: {
          ...(id ? { id } : {}),
          NOT: { id: excludeId },
          role: "BRANCH_MANAGER",
          status: "ACTIVE",
          assignments: {
            some: { branchId, startedAt: { lte: now }, endedAt: null, branch: { isActive: true } },
          },
        },
        select: { id: true, fullName: true, employeeCode: true },
        orderBy: [{ fullName: "asc" }, { employeeCode: "asc" }],
      });
    },
    async saveHandover(id, handover) {
      return toShift(
        await db.cashShift.update({
          where: { id, closedAt: null },
          data: {
            handover: handover
              ? { ...handover, inventory: handover.inventory.map((line) => ({ ...line })) }
              : Prisma.DbNull,
          },
          include: shiftInclude,
        }),
      );
    },
    async rejectHandover(id, rejection) {
      const { count } = await db.cashShift.updateMany({
        where: { id, closedAt: null, handover: { path: ["id"], equals: rejection.handoverId } },
        data: { handover: { lastRejection: { ...rejection } } },
      });
      if (!count) return null;
      const record = await db.cashShift.findUniqueOrThrow({ where: { id }, include: shiftInclude });
      return toShift(record);
    },
    async notifyHandoverRejected(shift, rejection) {
      await db.staffNotification.createMany({
        data: [
          {
            userId: rejection.requesterId,
            eventKey: `cash-handover-rejected:${rejection.handoverId}`,
            category: "shifts",
            title: "Bàn giao ca bị trả lại",
            message: `${rejection.reviewerName} yêu cầu kiểm đếm lại ca ${shift.terminalCode}: ${rejection.reason}`,
            path: "/sales/shifts",
            tone: "warning",
            branchId: shift.branchId,
            createdAt: new Date(rejection.rejectedAt),
          },
        ],
        skipDuplicates: true,
      });
    },
    async auditHandover(shift, actorId, action, handover, reason) {
      await db.auditLog.create({
        data: {
          actorId,
          action,
          targetId: shift.id,
          targetType: "CASH_SHIFT",
          branchId: shift.branchId,
          reason: reason ?? handover.note ?? action,
          details: { ...handover, inventory: handover.inventory.map((line) => ({ ...line })) },
        },
      });
    },
    async openShift(input) {
      return toShift(
        await db.cashShift.create({
          data: input,
          include: shiftInclude,
        }),
      );
    },
    async closeShift(id, input) {
      const result = await db.cashShift.updateMany({ where: { id, closedAt: null }, data: input });
      if (!result.count) throw new AppError(409, "BR_SHIFT_CLOSED", "The shift is already closed.");
      return toShift(
        await db.cashShift.findUniqueOrThrow({
          where: { id },
          include: shiftInclude,
        }),
      );
    },
  };
}

export function createPrismaBranchUnitOfWork(prisma: PrismaClient): BranchUnitOfWork {
  return {
    async run(work) {
      for (let attempt = 0; ; attempt += 1) {
        try {
          return await prisma.$transaction((tx) => work(createPrismaBranchRepository(tx)), {
            isolationLevel: "Serializable",
          });
        } catch (error) {
          if (error instanceof Prisma.PrismaClientKnownRequestError) {
            if (error.code === "P2034" && attempt < 3) continue;
            if (error.code === "P2034")
              throw new AppError(
                409,
                "BR_CONCURRENT_UPDATE",
                "Concurrent update. Retry the request.",
              );
            if (error.code === "P2002")
              throw new AppError(
                409,
                "BR_RESOURCE_CONFLICT",
                "The code is already in use or the terminal already has an open shift.",
              );
            if (error.code === "P2003")
              throw new AppError(422, "BR_INVALID_REFERENCE", "A referenced resource is invalid.");
            if (error.code === "P2025") throw notFound();
          }
          throw error;
        }
      }
    },
  };
}
