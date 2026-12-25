import { Prisma, type PrismaClient } from "../../../../generated/prisma/client.js";
import { AppError } from "../../../../shared/application/errors.js";
import { createPrismaAuthRepository } from "../../infrastructure/prisma-auth.repository.js";
import type {
  OperationsRepository,
  OperationsUnitOfWork,
} from "../application/ports/operations.repository.js";
import {
  settingsSchemas,
  type NoticeScope,
  type Category,
  type Notification,
  type NotificationDraft,
  type SalesSettings,
} from "../domain/operations.js";

import { assertFileAttachable } from "../../../../shared/infrastructure/storage/private-files.js";

type Database = PrismaClient | Prisma.TransactionClient;
const profileSelect = {
  id: true,
  employeeCode: true,
  email: true,
  fullName: true,
  phone: true,
  address: true,
  role: true,
  status: true,
  createdAt: true,
  profileVersion: true,
  avatarFileId: true,
} as const;
const sessionSelect = {
  id: true,
  createdAt: true,
  expiresAt: true,
  idleExpiresAt: true,
  revokedAt: true,
} as const;
const changeInclude = { shift: true } as const;
const conflict = () =>
  new AppError(409, "SO_VERSION_CONFLICT", "Dữ liệu đã thay đổi. Vui lòng tải lại.");
const active = (now: Date): Prisma.StaffAssignmentWhereInput => ({
  startedAt: { lte: now },
  endedAt: null,
  AND: [
    { OR: [{ branchId: null }, { branch: { isActive: true } }] },
    { OR: [{ warehouseId: null }, { warehouse: { isActive: true } }] },
    { OR: [{ terminalId: null }, { terminal: { isActive: true } }] },
  ],
});
function noticeWhere(userId: string, scope: NoticeScope): Prisma.StaffNotificationWhereInput {
  return {
    userId,
    archivedAt: null,
    category: { in: scope.categories },
    ...(scope.financial ? {} : { NOT: { eventKey: { startsWith: "finance:" } } }),
    ...(scope.branchIds === null
      ? {}
      : {
          OR: [
            { branchId: null, warehouseId: null },
            {
              branchId: { in: scope.branchIds },
              ...(scope.warehouseIds === null ? {} : { warehouseId: null }),
            },
            ...(scope.warehouseIds === null ? [] : [{ warehouseId: { in: scope.warehouseIds } }]),
          ],
        }),
  };
}
const noticeView = (row: {
  id: string;
  category: string;
  title: string;
  message: string;
  path: string;
  tone: string;
  branchId: string | null;
  warehouseId: string | null;
  readAt: Date | null;
  archivedAt: Date | null;
  createdAt: Date;
}): Notification => ({
  id: row.id,
  category: row.category as Category,
  title: row.title,
  message: row.message,
  path: row.path,
  tone: row.tone as NotificationDraft["tone"],
  branchId: row.branchId,
  warehouseId: row.warehouseId,
  readAt: row.readAt,
  archivedAt: row.archivedAt,
  createdAt: row.createdAt,
});

export function createPrismaOperationsRepository(
  db: Database,
  defaults: { sales?: Partial<SalesSettings> } = {},
): OperationsRepository {
  const repo: OperationsRepository = {
    staff: (id, now) => createPrismaAuthRepository(db).findStaffById(id, now),
    profile: (id) => db.user.findUnique({ where: { id }, select: profileSelect }),
    async updateProfile(id, version, value, actorId) {
      if (value.avatarFileId)
        await assertFileAttachable(db, value.avatarFileId, actorId, "PROFILE");
      const changed = await db.user.updateMany({
        where: { id, profileVersion: version },
        data: { ...value, profileVersion: { increment: 1 } },
      });
      if (!changed.count) throw conflict();
      return db.user.findUniqueOrThrow({ where: { id }, select: profileSelect });
    },
    async replacePassword(id, expectedHash, hash, now) {
      if (
        !(
          await db.user.updateMany({
            where: { id, passwordHash: expectedHash, status: "ACTIVE" },
            data: { passwordHash: hash },
          })
        ).count
      )
        throw conflict();
      await db.authSession.updateMany({
        where: { userId: id, revokedAt: null },
        data: { revokedAt: now },
      });
    },
    sessions: (userId, now) =>
      db.authSession.findMany({
        where: { userId, revokedAt: null, expiresAt: { gt: now }, idleExpiresAt: { gt: now } },
        select: sessionSelect,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: 100,
      }),
    async revokeSession(userId, id, now) {
      return (
        (
          await db.authSession.updateMany({
            where: { id, userId, revokedAt: null },
            data: { revokedAt: now },
          })
        ).count > 0
      );
    },
    branchActive: async (id) =>
      !!(await db.branch.findFirst({ where: { id, isActive: true }, select: { id: true } })),
    replacements: (branchId, role, shift, now) =>
      db.user.findMany({
        where: {
          id: { not: shift.userId },
          role,
          status: "ACTIVE",
          assignments: { some: { ...active(now), branchId } },
          workShifts: {
            none: {
              status: "SCHEDULED",
              startsAt: { lt: shift.endsAt },
              endsAt: { gt: shift.startsAt },
            },
          },
        },
        select: { id: true, employeeCode: true, fullName: true, role: true },
        orderBy: [{ employeeCode: "asc" }, { id: "asc" }],
        take: 100,
      }),
    async roster(branchIds, selfId, query) {
      const where: Prisma.StaffWorkShiftWhereInput = {
        AND: [
          ...(branchIds === null ? [] : [{ branchId: { in: branchIds } }]),
          ...(query.branchId ? [{ branchId: query.branchId }] : []),
          ...(selfId ? [{ userId: selfId }] : []),
          ...(query.userId ? [{ userId: query.userId }] : []),
        ],
        startsAt: { lt: query.to },
        endsAt: { gt: query.from },
      };
      const data = await db.staffWorkShift.findMany({
        where,
        orderBy: [{ startsAt: "asc" }, { id: "asc" }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      });
      return {
        data,
        meta: {
          page: query.page,
          pageSize: query.pageSize,
          total: await db.staffWorkShift.count({ where }),
        },
      };
    },
    shift: (id) => db.staffWorkShift.findUnique({ where: { id } }),
    overlappingShift: async (userId, startsAt, endsAt, exceptId) =>
      !!(await db.staffWorkShift.findFirst({
        where: {
          userId,
          status: "SCHEDULED",
          startsAt: { lt: endsAt },
          endsAt: { gt: startsAt },
          ...(exceptId ? { id: { not: exceptId } } : {}),
        },
        select: { id: true },
      })),
    createShift: (input) => db.staffWorkShift.create({ data: input }),
    async updateShift(id, lockVersion, patch) {
      if (
        !(
          await db.staffWorkShift.updateMany({
            where: { id, lockVersion },
            data: { ...patch, lockVersion: { increment: 1 } },
          })
        ).count
      )
        throw conflict();
      return db.staffWorkShift.findUniqueOrThrow({ where: { id } });
    },
    change: (id) => db.staffShiftChange.findUnique({ where: { id }, include: changeInclude }),
    changeByRequest: (clientRequestId) =>
      db.staffShiftChange.findUnique({ where: { clientRequestId }, include: changeInclude }),
    pendingChange: async (shiftId) =>
      !!(await db.staffShiftChange.findFirst({
        where: { shiftId, status: { in: ["PENDING_ACCEPTANCE", "PENDING_APPROVAL"] } },
        select: { id: true },
      })),
    async changes(branchIds, selfId, query) {
      const where: Prisma.StaffShiftChangeWhereInput = {
        ...(query.status ? { status: query.status } : {}),
        AND: [
          ...(branchIds === null ? [] : [{ shift: { branchId: { in: branchIds } } }]),
          ...(query.branchId ? [{ shift: { branchId: query.branchId } }] : []),
          ...(selfId ? [{ OR: [{ requesterId: selfId }, { replacementId: selfId }] }] : []),
        ],
      };
      const data = await db.staffShiftChange.findMany({
        where,
        include: changeInclude,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      });
      return {
        data,
        meta: {
          page: query.page,
          pageSize: query.pageSize,
          total: await db.staffShiftChange.count({ where }),
        },
      };
    },
    createChange: (input) => db.staffShiftChange.create({ data: input, include: changeInclude }),
    async updateChange(id, lockVersion, patch) {
      if (
        !(
          await db.staffShiftChange.updateMany({
            where: { id, lockVersion },
            data: { ...patch, lockVersion: { increment: 1 } },
          })
        ).count
      )
        throw conflict();
      return db.staffShiftChange.findUniqueOrThrow({ where: { id }, include: changeInclude });
    },
    async settings(group) {
      const row = await db.operationSettings.findUnique({ where: { id: group } });
      return {
        group,
        value: settingsSchemas[group].parse(
          row?.value ?? (group === "sales" ? (defaults.sales ?? {}) : {}),
        ),
        lockVersion: row?.lockVersion ?? null,
        updatedAt: row?.updatedAt ?? null,
      };
    },
    async saveSettings(group, lockVersion, value, updatedBy) {
      if (group === "general" && "companyName" in value) {
        if (value.logoFileId)
          await assertFileAttachable(db, value.logoFileId, updatedBy, "CHAIN_SETTINGS");
        if (value.logoFileId === undefined) {
          const current = await repo.settings("general");
          if ("logoFileId" in current.value && current.value.logoFileId)
            value = { ...value, logoFileId: current.value.logoFileId };
        }
      }
      if (lockVersion === null)
        await db.operationSettings.create({ data: { id: group, value, updatedBy } });
      else if (
        !(
          await db.operationSettings.updateMany({
            where: { id: group, lockVersion },
            data: { value, updatedBy, lockVersion: { increment: 1 } },
          })
        ).count
      )
        throw conflict();
      return repo.settings(group);
    },
    async notifications(userId, scope, query) {
      const visible = noticeWhere(userId, scope);
      const where = {
        ...visible,
        ...(query.category ? { category: query.category } : {}),
        ...(query.unreadOnly ? { readAt: null } : {}),
      };
      // Intersect a requested category with the allowed category set, never replace it.
      if (query.category && !scope.categories.includes(query.category))
        return {
          data: [],
          meta: { page: query.page, pageSize: query.pageSize, total: 0 },
          unreadCount: await db.staffNotification.count({ where: { ...visible, readAt: null } }),
        };
      const data = await db.staffNotification.findMany({
        where,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      });
      return {
        data: data.map(noticeView),
        meta: {
          page: query.page,
          pageSize: query.pageSize,
          total: await db.staffNotification.count({ where }),
        },
        unreadCount: await db.staffNotification.count({ where: { ...visible, readAt: null } }),
      };
    },
    markNotification: async (userId, scope, id, read, now) =>
      (
        await db.staffNotification.updateMany({
          where: { ...noticeWhere(userId, scope), id },
          data: { readAt: read ? now : null },
        })
      ).count > 0,
    markAllNotifications: async (userId, scope, before, now) =>
      (
        await db.staffNotification.updateMany({
          where: { ...noticeWhere(userId, scope), readAt: null, createdAt: { lte: before } },
          data: { readAt: now },
        })
      ).count,
    archiveNotifications: async (userId, scope, before, now) =>
      (
        await db.staffNotification.updateMany({
          where: {
            ...noticeWhere(userId, scope),
            readAt: { not: null },
            createdAt: { lte: before },
          },
          data: { archivedAt: now },
        })
      ).count,
    async notify(userId, draft, createdAt) {
      await db.staffNotification.createMany({
        data: [{ ...draft, userId, createdAt }],
        skipDuplicates: true,
      });
    },
    branchManagers: async (branchId, now) =>
      (
        await db.user.findMany({
          where: {
            status: "ACTIVE",
            OR: [
              { role: "ADMIN" },
              { role: "BRANCH_MANAGER", assignments: { some: { ...active(now), branchId } } },
            ],
          },
          select: { id: true },
        })
      ).map(({ id }) => id),
    async alertRecipients(now) {
      return db.user.findMany({
        where: { status: "ACTIVE" },
        include: { assignments: { where: active(now) } },
      });
    },
    async audit(actorId, targetId, action, reason, details = {}) {
      await db.auditLog.create({ data: { actorId, targetId, action, reason, details } });
    },
  };
  return repo;
}

export function createPrismaOperationsUnitOfWork(
  prisma: PrismaClient,
  defaults: { sales?: Partial<SalesSettings> } = {},
): OperationsUnitOfWork {
  return {
    async run(work) {
      for (let attempt = 0; ; attempt++) {
        try {
          return await prisma.$transaction(
            (tx) => work(createPrismaOperationsRepository(tx, defaults)),
            {
              isolationLevel: "Serializable",
              maxWait: 10000,
              timeout: 30000,
            },
          );
        } catch (error) {
          if (error instanceof Prisma.PrismaClientKnownRequestError) {
            if (error.code === "P2034" && attempt < 3) continue;
            if (["P2034", "P2002"].includes(error.code)) throw conflict();
            if (error.code === "P2003")
              throw new AppError(422, "SO_INVALID_REFERENCE", "Dữ liệu tham chiếu không hợp lệ.");
          }
          throw error;
        }
      }
    },
  };
}
