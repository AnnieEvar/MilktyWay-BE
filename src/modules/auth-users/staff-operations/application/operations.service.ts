import { AppError, forbidden, notFound } from "../../../../shared/application/errors.js";
import type { AuthContext } from "../../../../shared/application/auth-context.js";
import type { Principal, Staff } from "../../domain/identity.js";
import { assertCanManageStaff, managedBranchIds } from "../../domain/user-access.policy.js";
import type { PasswordHasher } from "../../application/ports/security.js";
import type { OperationsRepository, OperationsUnitOfWork } from "./ports/operations.repository.js";
import {
  settingsSchemas,
  notificationSettings,
  type SettingsGroup,
  type RosterQuery,
  type ChangeQuery,
  type NoticeQuery,
  type NoticeScope,
  type NotificationDraft,
  type WorkShift,
  type ShiftInput,
} from "../domain/operations.js";

export function noticeScope(actor: Staff): NoticeScope {
  const admin = actor.role === "ADMIN";
  return {
    financial: admin,
    branchIds: admin ? null : actor.assignments.flatMap((a) => (a.branchId ? [a.branchId] : [])),
    warehouseIds:
      admin || actor.role === "BRANCH_MANAGER"
        ? null
        : actor.assignments.flatMap((a) => (a.warehouseId ? [a.warehouseId] : [])),
    categories:
      actor.role === "INVENTORY_STAFF"
        ? ["inventory", "shifts", "system"]
        : actor.role === "POS_STAFF"
          ? ["sales", "shifts", "system"]
          : ["inventory", "sales", "shifts", "system"],
  };
}
export function canSeeNotice(actor: Staff, notice: NotificationDraft): boolean {
  if (notice.eventKey.startsWith("finance:") && actor.role !== "ADMIN") return false;
  const scope = noticeScope(actor);
  if (!scope.categories.includes(notice.category)) return false;
  if (actor.role === "ADMIN") return true;
  if (notice.warehouseId)
    return (
      !!scope.warehouseIds?.includes(notice.warehouseId) ||
      (scope.warehouseIds === null &&
        !!notice.branchId &&
        !!scope.branchIds?.includes(notice.branchId))
    );
  return !notice.branchId || !!scope.branchIds?.includes(notice.branchId);
}
const problem = (code: string, message: string) => new AppError(409, code, message);
const branchAccess = (actor: Staff, id: string) =>
  actor.role === "ADMIN" || actor.assignments.some((a) => a.branchId === id);
const manager = (actor: Staff, branchId: string) => {
  const branches = managedBranchIds(actor);
  if (branches && !branches.includes(branchId)) throw notFound();
};
function availableShift(shift: WorkShift, now: Date) {
  if (shift.status !== "SCHEDULED" || shift.startsAt <= now)
    throw problem("SO_SHIFT_NOT_CHANGEABLE", "Chỉ thay đổi ca chưa bắt đầu và chưa hủy.");
}
async function availableStaff(
  repo: OperationsRepository,
  userId: string,
  branchId: string,
  startsAt: Date,
  endsAt: Date,
  now: Date,
  exceptId?: string,
) {
  const target = await repo.staff(userId, now);
  if (
    !target ||
    target.status !== "ACTIVE" ||
    target.role === "ADMIN" ||
    !branchAccess(target, branchId)
  )
    throw new AppError(
      422,
      "SO_STAFF_UNAVAILABLE",
      "Nhân viên phải đang hoạt động và được phân công tại chi nhánh.",
    );
  if (await repo.overlappingShift(userId, startsAt, endsAt, exceptId))
    throw problem("SO_SHIFT_OVERLAP", "Nhân viên đã có lịch làm việc trong khoảng thời gian này.");
  return target;
}

export function createOperationsService(deps: {
  identity: {
    me(context: AuthContext): Promise<Principal>;
    limit(key: string, maximum: number, seconds: number): Promise<void>;
  };
  unitOfWork: OperationsUnitOfWork;
  passwords: PasswordHasher;
  clock: () => Date;
  alertCandidates: (now: Date) => Promise<NotificationDraft[]>;
  financialAlerts?: () => Promise<
    Array<{ branchId: string; code: string; month: string; months: number }>
  >;
}) {
  const { identity, unitOfWork: uow, passwords, clock } = deps;
  async function staff(context: AuthContext) {
    const principal = await identity.me(context);
    if (principal.kind !== "STAFF") throw forbidden();
    return principal.user;
  }
  async function shiftNotices(
    repo: OperationsRepository,
    shift: WorkShift,
    ids: string[],
    key: string,
    message: string,
  ) {
    for (const id of new Set(ids))
      await repo.notify(
        id,
        {
          eventKey: key,
          category: "shifts",
          title: "Lịch làm việc / đổi ca",
          message,
          path: "/profile",
          tone: "info",
          branchId: shift.branchId,
          warehouseId: null,
        },
        clock(),
      );
  }
  return {
    async profile(context: AuthContext, id?: string) {
      const actor = await staff(context);
      return uow.run(async (repo) => {
        if (id && id !== actor.id) {
          const target = await repo.staff(id, clock());
          if (!target) throw notFound();
          assertCanManageStaff(actor, target);
        }
        const profile = await repo.profile(id ?? actor.id);
        if (!profile) throw notFound();
        return profile;
      });
    },
    async updateProfile(
      context: AuthContext,
      input: {
        profileVersion: number;
        fullName?: string | undefined;
        phone?: string | null | undefined;
        address?: string | undefined;
        avatarFileId?: string | null | undefined;
      },
      id?: string,
      reason = "Cập nhật hồ sơ cá nhân",
    ) {
      const actor = await staff(context);
      return uow.run(async (repo) => {
        const targetId = id ?? actor.id;
        if (targetId !== actor.id) {
          const target = await repo.staff(targetId, clock());
          if (!target) throw notFound();
          assertCanManageStaff(actor, target);
        }
        const before = await repo.profile(targetId);
        if (!before) throw notFound();
        const after = await repo.updateProfile(
          targetId,
          input.profileVersion,
          {
            fullName: input.fullName ?? before.fullName,
            phone: input.phone === undefined ? before.phone : input.phone,
            address: input.address ?? before.address,
            ...(input.avatarFileId !== undefined ? { avatarFileId: input.avatarFileId } : {}),
          },
          actor.id,
        );
        // Do not copy residential addresses or credentials into the audit trail.
        await repo.audit(actor.id, targetId, "SO_PROFILE_UPDATED", reason, {
          profileVersion: after.profileVersion,
        });
        return after;
      });
    },
    async changePassword(
      context: AuthContext,
      input: { currentPassword: string; newPassword: string },
    ) {
      const actor = await staff(context);
      await identity.limit(`password-change:${actor.id}`, 5, 900);
      if (!(await passwords.verify(actor.passwordHash, input.currentPassword)))
        throw new AppError(401, "SO_PASSWORD_INCORRECT", "Mật khẩu hiện tại không đúng.");
      if (await passwords.verify(actor.passwordHash, input.newPassword))
        throw new AppError(
          422,
          "SO_PASSWORD_UNCHANGED",
          "Mật khẩu mới phải khác mật khẩu hiện tại.",
        );
      const hash = await passwords.hash(input.newPassword);
      await uow.run(async (repo) => {
        await repo.replacePassword(actor.id, actor.passwordHash, hash, clock());
        await repo.audit(
          actor.id,
          actor.id,
          "SO_PASSWORD_CHANGED",
          "Đổi mật khẩu, thu hồi tất cả phiên đăng nhập",
        );
      });
      return { reauthenticate: true };
    },
    async sessions(context: AuthContext) {
      const actor = await staff(context);
      return uow.run(async (repo) =>
        (await repo.sessions(actor.id, clock())).map((row) => ({
          ...row,
          current: row.id === context.sessionId,
        })),
      );
    },
    async revokeSession(context: AuthContext, id: string) {
      const actor = await staff(context);
      return uow.run(async (repo) => {
        if (!(await repo.revokeSession(actor.id, id, clock()))) throw notFound();
        await repo.audit(actor.id, id, "SO_SESSION_REVOKED", "Đăng xuất thiết bị");
        return { reauthenticate: id === context.sessionId };
      });
    },
    async roster(context: AuthContext, query: RosterQuery) {
      const actor = await staff(context);
      const managing = actor.role === "ADMIN" || actor.role === "BRANCH_MANAGER";
      if (query.branchId && !branchAccess(actor, query.branchId)) throw notFound();
      if (!managing && query.userId && query.userId !== actor.id) throw forbidden();
      return uow.run((repo) =>
        repo.roster(
          actor.role === "ADMIN"
            ? null
            : actor.assignments.flatMap((a) => (a.branchId ? [a.branchId] : [])),
          managing ? null : actor.id,
          query,
        ),
      );
    },
    async createShift(context: AuthContext, input: ShiftInput) {
      const actor = await staff(context);
      manager(actor, input.branchId);
      return uow.run(async (repo) => {
        if (!(await repo.branchActive(input.branchId))) throw notFound();
        if (
          input.startsAt <= clock() ||
          input.endsAt <= input.startsAt ||
          input.endsAt.getTime() - input.startsAt.getTime() > 24 * 3600000
        )
          throw new AppError(
            422,
            "SO_INVALID_SHIFT_TIME",
            "Ca phải ở tương lai, kéo dài tối đa 24 giờ.",
          );
        await availableStaff(
          repo,
          input.userId,
          input.branchId,
          input.startsAt,
          input.endsAt,
          clock(),
        );
        const shift = await repo.createShift({ ...input, createdBy: actor.id });
        await repo.audit(
          actor.id,
          shift.id,
          "SO_SHIFT_SCHEDULED",
          input.note || "Xếp lịch làm việc",
          { userId: input.userId, branchId: input.branchId },
        );
        await shiftNotices(
          repo,
          shift,
          [shift.userId],
          `shift:${shift.id}:scheduled`,
          "Bạn có ca làm việc mới.",
        );
        return shift;
      });
    },
    async cancelShift(context: AuthContext, id: string, version: number, reason: string) {
      const actor = await staff(context);
      return uow.run(async (repo) => {
        const shift = await repo.shift(id);
        if (!shift) throw notFound();
        manager(actor, shift.branchId);
        availableShift(shift, clock());
        if (await repo.pendingChange(id))
          throw problem("SO_PENDING_SHIFT_CHANGE", "Hãy xử lý yêu cầu đổi ca trước khi hủy ca.");
        const result = await repo.updateShift(id, version, { status: "CANCELLED" });
        await repo.audit(actor.id, id, "SO_SHIFT_CANCELLED", reason);
        await shiftNotices(
          repo,
          shift,
          [shift.userId],
          `shift:${id}:cancelled`,
          `Ca làm việc đã hủy: ${reason}`,
        );
        return result;
      });
    },
    async changes(context: AuthContext, query: ChangeQuery) {
      const actor = await staff(context);
      if (query.branchId && !branchAccess(actor, query.branchId)) throw notFound();
      const managing = actor.role === "ADMIN" || actor.role === "BRANCH_MANAGER";
      return uow.run((repo) =>
        repo.changes(
          actor.role === "ADMIN"
            ? null
            : actor.assignments.flatMap((a) => (a.branchId ? [a.branchId] : [])),
          managing ? null : actor.id,
          query,
        ),
      );
    },
    async replacements(context: AuthContext, shiftId: string) {
      const actor = await staff(context);
      return uow.run(async (repo) => {
        const shift = await repo.shift(shiftId);
        if (!shift || !branchAccess(actor, shift.branchId)) throw notFound();
        if (shift.userId !== actor.id) manager(actor, shift.branchId);
        availableShift(shift, clock());
        const owner = await repo.staff(shift.userId, clock());
        if (!owner) throw notFound();
        return repo.replacements(shift.branchId, owner.role, shift, clock());
      });
    },
    async requestChange(
      context: AuthContext,
      input: {
        clientRequestId: string;
        shiftId: string;
        replacementId: string;
        reason: string;
        shiftVersion: number;
      },
    ) {
      const actor = await staff(context);
      return uow.run(async (repo) => {
        const previous = await repo.changeByRequest(input.clientRequestId);
        if (previous) {
          if (previous.requesterId !== actor.id) throw notFound();
          if (
            previous.shiftId !== input.shiftId ||
            previous.replacementId !== input.replacementId ||
            previous.reason !== input.reason ||
            previous.shiftVersion !== input.shiftVersion
          )
            throw problem("SO_REQUEST_REUSED", "Mã yêu cầu đã được dùng với nội dung khác.");
          return previous;
        }
        const shift = await repo.shift(input.shiftId);
        if (!shift || shift.userId !== actor.id || !branchAccess(actor, shift.branchId))
          throw notFound();
        availableShift(shift, clock());
        if (shift.lockVersion !== input.shiftVersion)
          throw problem("SO_VERSION_CONFLICT", "Lịch làm việc đã thay đổi.");
        if (actor.id === input.replacementId)
          throw new AppError(422, "SO_INVALID_REPLACEMENT", "Chọn nhân viên khác để nhận ca.");
        const replacement = await availableStaff(
          repo,
          input.replacementId,
          shift.branchId,
          shift.startsAt,
          shift.endsAt,
          clock(),
        );
        if (replacement.role !== actor.role)
          throw new AppError(422, "SO_ROLE_MISMATCH", "Nhân viên nhận ca phải cùng vai trò.");
        if (await repo.pendingChange(shift.id))
          throw problem("SO_PENDING_SHIFT_CHANGE", "Ca đã có yêu cầu đổi đang chờ xử lý.");
        const change = await repo.createChange({ ...input, requesterId: actor.id });
        await repo.audit(actor.id, change.id, "SO_SHIFT_CHANGE_REQUESTED", input.reason, {
          shiftId: shift.id,
          replacementId: input.replacementId,
        });
        await shiftNotices(
          repo,
          shift,
          [input.replacementId],
          `change:${change.id}:requested`,
          "Bạn có yêu cầu nhận ca thay, cần xác nhận trước khi quản lý duyệt.",
        );
        return change;
      });
    },
    async decideChange(
      context: AuthContext,
      id: string,
      input: {
        lockVersion: number;
        action: "ACCEPT" | "DECLINE" | "APPROVE" | "REJECT" | "CANCEL";
        reason: string;
      },
    ) {
      const actor = await staff(context);
      return uow.run(async (repo) => {
        const change = await repo.change(id);
        if (!change) throw notFound();
        const { shift } = change;
        if (!branchAccess(actor, shift.branchId)) throw notFound();
        const isManager = actor.role === "ADMIN" || actor.role === "BRANCH_MANAGER";
        if (input.action === "APPROVE" || input.action === "REJECT") {
          manager(actor, shift.branchId);
          if ([change.requesterId, change.replacementId].includes(actor.id)) throw forbidden();
        } else if (
          input.action === "CANCEL"
            ? actor.id !== change.requesterId
            : actor.id !== change.replacementId
        ) {
          if (!isManager) throw notFound();
          throw forbidden();
        }
        if (change.lockVersion !== input.lockVersion)
          throw problem("SO_VERSION_CONFLICT", "Yêu cầu đã thay đổi.");
        if (!["PENDING_ACCEPTANCE", "PENDING_APPROVAL"].includes(change.status))
          throw problem("SO_CHANGE_CLOSED", "Yêu cầu đã kết thúc.");
        let status: string;
        if (input.action === "ACCEPT" || input.action === "APPROVE") {
          availableShift(shift, clock());
          if (
            shift.userId !== change.requesterId ||
            shift.lockVersion !== change.shiftVersion ||
            !(await repo.branchActive(shift.branchId))
          )
            throw problem(
              "SO_SHIFT_CHANGED",
              "Ca làm việc đã thay đổi hoặc chi nhánh ngừng hoạt động.",
            );
          const [requester, replacement] = await Promise.all([
            repo.staff(change.requesterId, clock()),
            availableStaff(
              repo,
              change.replacementId,
              shift.branchId,
              shift.startsAt,
              shift.endsAt,
              clock(),
              shift.id,
            ),
          ]);
          if (
            !requester ||
            requester.status !== "ACTIVE" ||
            !branchAccess(requester, shift.branchId) ||
            requester.role !== replacement.role
          )
            throw problem("SO_STAFF_CHANGED", "Phân công hoặc vai trò nhân viên đã thay đổi.");
          if (input.action === "ACCEPT") {
            if (change.status !== "PENDING_ACCEPTANCE")
              throw problem("SO_CHANGE_STATE", "Yêu cầu đã được nhận.");
            status = "PENDING_APPROVAL";
          } else {
            if (change.status !== "PENDING_APPROVAL")
              throw problem("SO_ACCEPTANCE_REQUIRED", "Nhân viên nhận ca phải đồng ý trước.");
            await repo.updateShift(shift.id, change.shiftVersion, { userId: change.replacementId });
            status = "APPROVED";
          }
        } else status = input.action === "CANCEL" ? "CANCELLED" : "REJECTED";
        const result = await repo.updateChange(id, input.lockVersion, {
          status,
          ...(status === "PENDING_APPROVAL"
            ? { acceptedAt: clock() }
            : { decidedAt: clock(), decidedBy: actor.id, decisionReason: input.reason }),
        });
        await repo.audit(actor.id, id, `SO_SHIFT_CHANGE_${status}`, input.reason, {
          shiftId: shift.id,
        });
        const recipients =
          status === "PENDING_APPROVAL"
            ? await repo.branchManagers(shift.branchId, clock())
            : [change.requesterId, change.replacementId];
        await shiftNotices(
          repo,
          shift,
          recipients,
          `change:${id}:${status}`,
          `Yêu cầu đổi ca: ${status}. ${input.reason}`,
        );
        return result;
      });
    },
    async settings(context: AuthContext, group: SettingsGroup) {
      const actor = await staff(context);
      if (group === "notifications" && actor.role !== "ADMIN") throw forbidden();
      return uow.run((repo) => repo.settings(group));
    },
    async saveSettings(
      context: AuthContext,
      group: SettingsGroup,
      version: number | null,
      value: unknown,
      reason: string,
    ) {
      const actor = await staff(context);
      if (actor.role !== "ADMIN") throw forbidden();
      return uow.run(async (repo) => {
        // Older FE settings forms do not send the new policy; keep its current value.
        const incoming =
          group === "sales" &&
          value !== null &&
          typeof value === "object" &&
          !("manualDiscount" in value)
            ? {
                ...value,
                manualDiscount: settingsSchemas.sales.parse((await repo.settings("sales")).value)
                  .manualDiscount,
              }
            : value;
        const parsed = settingsSchemas[group].parse(incoming);
        const result = await repo.saveSettings(group, version, parsed, actor.id);
        await repo.audit(actor.id, actor.id, "SO_SETTINGS_UPDATED", reason, {
          group,
          lockVersion: result.lockVersion,
        });
        return result;
      });
    },
    async notifications(context: AuthContext, query: NoticeQuery) {
      const actor = await staff(context);
      return uow.run((repo) => repo.notifications(actor.id, noticeScope(actor), query));
    },
    async markNotification(context: AuthContext, id: string, read: boolean) {
      const actor = await staff(context);
      return uow.run(async (repo) => {
        if (!(await repo.markNotification(actor.id, noticeScope(actor), id, read, clock())))
          throw notFound();
        return { id, read };
      });
    },
    async updateInbox(context: AuthContext, action: "READ" | "ARCHIVE_READ", before: Date) {
      const actor = await staff(context);
      if (before > clock())
        throw new AppError(422, "SO_INVALID_CUTOFF", "Mốc xử lý không được ở tương lai.");
      return uow.run(async (repo) => ({
        updated: await (action === "READ"
          ? repo.markAllNotifications(actor.id, noticeScope(actor), before, clock())
          : repo.archiveNotifications(actor.id, noticeScope(actor), before, clock())),
      }));
    },
    // Called by the server worker. No endpoint accepts caller-supplied recipients or links.
    async generateAlerts() {
      const now = clock();
      const candidates = await deps.alertCandidates(now);
      const { recipients, settings } = await uow.run(async (repo) => ({
        recipients: await repo.alertRecipients(now),
        settings: notificationSettings.parse((await repo.settings("notifications")).value),
      }));
      if (settings.belowBreakEven && deps.financialAlerts) {
        for (const alert of await deps.financialAlerts())
          candidates.push({
            eventKey: `finance:${alert.branchId}:${alert.month}`,
            category: "system",
            title: "Chi nhánh dưới điểm hòa vốn",
            message: `${alert.code} lỗ theo báo cáo ước tính trong ${alert.months} tháng hoàn chỉnh liên tiếp. Xem báo cáo doanh thu và chi phí.`,
            path: "/reports/profit-loss",
            tone: "danger",
            branchId: alert.branchId,
            warehouseId: null,
          });
      }
      let delivered = 0;
      for (const candidate of candidates) {
        const enabled = candidate.eventKey.startsWith("expiry:")
          ? settings.expiringLots
          : candidate.eventKey.startsWith("stock:")
            ? settings.lowStock
            : candidate.eventKey.startsWith("batch:")
              ? settings.cookedBatch
              : candidate.eventKey.startsWith("finance:")
                ? settings.belowBreakEven
                : settings.pendingOnlineOrders;
        if (!enabled) continue;
        const ids = recipients
          .filter(
            (actor) =>
              canSeeNotice(actor, candidate) &&
              (!candidate.eventKey.startsWith("finance:") || actor.role === "ADMIN"),
          )
          .map((actor) => actor.id);
        if (!ids.length) continue;
        await uow.run(async (repo) => {
          for (const id of ids) await repo.notify(id, candidate, now);
        });
        delivered += ids.length;
      }
      return { candidates: candidates.length, deliveriesAttempted: delivered };
    },
  };
}
export type OperationsService = ReturnType<typeof createOperationsService>;
