import { Prisma, type PrismaClient } from "../../../generated/prisma/client.js";
import { AppError, notFound } from "../../../shared/application/errors.js";
import type { AuthRepository, AuthUnitOfWork } from "../application/ports/auth.repository.js";

type Database = PrismaClient | Prisma.TransactionClient;

export function createPrismaAuthRepository(db: Database): AuthRepository {
  const activeAssignments = (now: Date): Prisma.StaffAssignmentWhereInput => ({
    startedAt: { lte: now },
    endedAt: null,
    AND: [
      { OR: [{ branchId: null }, { branch: { isActive: true } }] },
      { OR: [{ warehouseId: null }, { warehouse: { isActive: true } }] },
      { OR: [{ terminalId: null }, { terminal: { isActive: true } }] },
    ],
  });
  return {
    async listAudit(input, allowedBranches) {
      const where: Prisma.AuditLogWhereInput = {
        AND: [
          {
            ...(input.targetId ? { targetId: input.targetId } : {}),
            ...(input.targetType ? { targetType: input.targetType } : {}),
            ...(input.actorId ? { actorId: input.actorId } : {}),
            ...(input.action ? { action: input.action } : {}),
            ...(input.branchId ? { branchId: input.branchId } : {}),
            ...(input.warehouseId ? { warehouseId: input.warehouseId } : {}),
          },
          ...(input.scope === "CHAIN"
            ? [{ targetType: { not: null }, branchId: null, warehouseId: null }]
            : []),
          ...(input.scope === "BRANCH" ? [{ branchId: { not: null }, warehouseId: null }] : []),
          ...(input.scope === "WAREHOUSE" ? [{ warehouseId: { not: null } }] : []),
          ...(allowedBranches === null ? [] : [{ branchId: { in: allowedBranches } }]),
        ],
      };
      const rows = await db.auditLog.findMany({
        where,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        skip: (input.page - 1) * input.pageSize,
        take: input.pageSize,
        omit: { details: true },
      });
      const actors = await db.user.findMany({
        where: { id: { in: [...new Set(rows.map((row) => row.actorId))] } },
        select: { id: true, fullName: true },
      });
      const names = new Map(actors.map((actor) => [actor.id, actor.fullName]));
      return {
        items: rows.map((row) => ({ ...row, actorName: names.get(row.actorId) ?? null })),
        total: await db.auditLog.count({ where }),
      };
    },
    async readPermissionMatrix() {
      const row = await db.permissionMatrix.findUniqueOrThrow({ where: { id: "staff" } });
      return { lockVersion: row.lockVersion, overrides: row.overrides as Record<string, boolean> };
    },
    async savePermissionMatrix(lockVersion, overrides) {
      const result = await db.permissionMatrix.updateMany({
        where: { id: "staff", lockVersion },
        data: { overrides, lockVersion: { increment: 1 } },
      });
      if (!result.count)
        throw new AppError(409, "AU_MATRIX_CONFLICT", "Reload the permission matrix.");
    },
    async createStaffPasswordReset(input) {
      await db.staffPasswordReset.upsert({
        where: { userId: input.userId },
        create: input,
        update: input,
      });
    },
    findStaffPasswordReset: (userId) => db.staffPasswordReset.findUnique({ where: { userId } }),
    async finishStaffPasswordReset(id, now, success) {
      const result = await db.staffPasswordReset.updateMany({
        where: { id, consumedAt: null, expiresAt: { gt: now }, attempts: { lt: 5 } },
        data: success ? { consumedAt: now } : { attempts: { increment: 1 } },
      });
      return result.count === 1;
    },
    async updateStaffPassword(id, passwordHash) {
      await db.user.update({ where: { id }, data: { passwordHash } });
    },
    async staffCreationDestinations(branchIds) {
      const branchWhere = {
        isActive: true,
        ...(branchIds === null ? {} : { id: { in: branchIds } }),
      };
      const referenceSelect = { id: true, code: true, name: true } as const;
      const warehouses: Prisma.WarehouseWhereInput = {
        isActive: true,
        ...(branchIds === null
          ? { OR: [{ branchId: null }, { branch: { isActive: true } }] }
          : { branchId: { in: branchIds }, branch: { isActive: true } }),
      };
      return {
        branches: await db.branch.findMany({
          where: branchWhere,
          select: referenceSelect,
          orderBy: [{ code: "asc" }, { id: "asc" }],
        }),
        warehouses: await db.warehouse.findMany({
          where: warehouses,
          select: { ...referenceSelect, branchId: true },
          orderBy: [{ code: "asc" }, { id: "asc" }],
        }),
        terminals: await db.posTerminal.findMany({
          where: { isActive: true, branch: branchWhere },
          select: { id: true, code: true, branchId: true },
          orderBy: [{ branchId: "asc" }, { code: "asc" }, { id: "asc" }],
        }),
      };
    },
    createStaff: (input) => db.user.create({ data: input, include: { assignments: true } }),
    findStaffByEmail: (email, now) =>
      db.user.findUnique({
        where: { email },
        include: { assignments: { where: activeAssignments(now) } },
      }),
    findStaffById: (id, now) =>
      db.user.findUnique({
        where: { id },
        include: { assignments: { where: activeAssignments(now) } },
      }),
    async listStaff({ branchIds, page, pageSize, now }) {
      const where: Prisma.UserWhereInput =
        branchIds === null
          ? {}
          : {
              role: { in: ["POS_STAFF", "INVENTORY_STAFF"] },
              OR: [
                {
                  assignments: { some: { ...activeAssignments(now), branchId: { in: branchIds } } },
                },
                {
                  reassignmentBranchId: { in: branchIds },
                  assignments: { none: activeAssignments(now) },
                },
              ],
            };
      const users = await db.user.findMany({
        where,
        include: { assignments: { where: activeAssignments(now) } },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      });
      return { users, total: await db.user.count({ where }) };
    },
    countActiveAdmins: () => db.user.count({ where: { role: "ADMIN", status: "ACTIVE" } }),
    async updateAccess(id, change) {
      await db.user.update({ where: { id }, data: change });
    },
    async endAssignments(userId, now) {
      await db.staffAssignment.updateMany({
        where: { userId, endedAt: null },
        data: { endedAt: now },
      });
    },
    async validateDestination(input) {
      if (
        input.branchId &&
        !(await db.branch.findFirst({ where: { id: input.branchId, isActive: true } }))
      )
        return false;
      if (
        input.warehouseId &&
        !(await db.warehouse.findFirst({
          where: { id: input.warehouseId, branchId: input.branchId, isActive: true },
        }))
      )
        return false;
      if (
        input.terminalId &&
        !(await db.posTerminal.findFirst({
          where: { id: input.terminalId, branchId: input.branchId ?? "", isActive: true },
        }))
      )
        return false;
      return true;
    },
    async replaceAssignment(input, now) {
      await db.staffAssignment.updateMany({
        where: { userId: input.userId, endedAt: null },
        data: { endedAt: now },
      });
      return db.staffAssignment.create({
        data: {
          userId: input.userId,
          branchId: input.branchId,
          warehouseId: input.warehouseId,
          terminalId: input.terminalId,
          startedAt: now,
        },
      });
    },
    createSession: (input) => db.authSession.create({ data: input }),
    findSession: (id) => db.authSession.findUnique({ where: { id } }),
    async findRefreshToken(tokenHash) {
      const record = await db.refreshToken.findUnique({
        where: { tokenHash },
        include: { session: true },
      });
      return record
        ? { id: record.id, consumedAt: record.consumedAt, session: record.session }
        : null;
    },
    async createRefreshToken(sessionId, tokenHash) {
      await db.refreshToken.create({ data: { sessionId, tokenHash } });
    },
    async consumeRefreshToken(id, now) {
      return (
        (
          await db.refreshToken.updateMany({
            where: { id, consumedAt: null },
            data: { consumedAt: now },
          })
        ).count === 1
      );
    },
    async touchSession(id, idleExpiresAt) {
      await db.authSession.update({ where: { id }, data: { idleExpiresAt } });
    },
    async revokeSession(id, now) {
      await db.authSession.updateMany({ where: { id, revokedAt: null }, data: { revokedAt: now } });
    },
    async revokeStaffSessions(userId, now) {
      await db.authSession.updateMany({
        where: { userId, revokedAt: null },
        data: { revokedAt: now },
      });
    },
    findCustomer: (id) => db.customer.findUnique({ where: { id } }),
    verifyCustomerPhone: (phone, now) =>
      db.customer.upsert({
        where: { phone },
        create: { phone, verifiedAt: now },
        update: { verifiedAt: now },
      }),
    enrollCustomer: (id, fullName, now) =>
      db.customer.update({ where: { id }, data: { fullName, joinedAt: now, consentAt: now } }),
    updateCustomer: (id, patch) => db.customer.update({ where: { id }, data: patch }),
    async createOtp(input, now) {
      await db.otpChallenge.updateMany({
        where: { phone: input.phone, consumedAt: null },
        data: { consumedAt: now },
      });
      await db.otpChallenge.create({ data: { ...input, createdAt: now } });
    },
    findOtp: (id) => db.otpChallenge.findUnique({ where: { id } }),
    async failOtp(id) {
      await db.otpChallenge.update({ where: { id }, data: { attempts: { increment: 1 } } });
    },
    async consumeOtp(id, now, enforceAttemptLimit = true) {
      return (
        (
          await db.otpChallenge.updateMany({
            where: {
              id,
              consumedAt: null,
              expiresAt: { gt: now },
              ...(enforceAttemptLimit ? { attempts: { lt: 5 } } : {}),
            },
            data: { consumedAt: now },
          })
        ).count === 1
      );
    },
    async takeRateLimit(key, limit, windowSeconds, now) {
      const expiresAt = new Date(now.getTime() + windowSeconds * 1000);
      const rows = await db.$queryRaw<{ count: number; expires_at: Date }[]>`
        INSERT INTO rate_limit_buckets (key, count, expires_at) VALUES (${key}, 1, ${expiresAt})
        ON CONFLICT (key) DO UPDATE SET
          count = CASE WHEN rate_limit_buckets.expires_at <= ${now} THEN 1 ELSE rate_limit_buckets.count + 1 END,
          expires_at = CASE WHEN rate_limit_buckets.expires_at <= ${now} THEN ${expiresAt} ELSE rate_limit_buckets.expires_at END
        RETURNING count, expires_at`;
      const row = rows[0];
      const allowed = (row?.count ?? limit + 1) <= limit;
      const until = row?.expires_at ? new Date(row.expires_at).getTime() : expiresAt.getTime();
      return {
        allowed,
        retryAfterSeconds: allowed ? 0 : Math.max(1, Math.ceil((until - now.getTime()) / 1000)),
      };
    },
    async audit(input) {
      await db.auditLog.create({ data: input });
    },
  };
}

export function createPrismaAuthUnitOfWork(prisma: PrismaClient): AuthUnitOfWork {
  return {
    async run<T>(work: (repo: AuthRepository) => Promise<T>): Promise<T> {
      for (let attempt = 0; ; attempt += 1) {
        try {
          return await prisma.$transaction((tx) => work(createPrismaAuthRepository(tx)), {
            isolationLevel: "Serializable",
            maxWait: 5000,
            timeout: 10_000,
          });
        } catch (error) {
          if (error instanceof Prisma.PrismaClientKnownRequestError) {
            if (error.code === "P2034" && attempt < 3) continue;
            if (error.code === "P2034")
              throw new AppError(409, "CONCURRENT_UPDATE", "Concurrent update. Retry the request.");
            if (error.code === "P2002")
              throw new AppError(409, "RESOURCE_CONFLICT", "A conflicting record already exists.");
            if (error.code === "P2025") throw notFound();
          }
          throw error;
        }
      }
    },
  };
}
