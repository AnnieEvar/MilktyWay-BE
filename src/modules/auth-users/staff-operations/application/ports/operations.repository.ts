import type { Staff } from "../../../domain/identity.js";
import type {
  SettingsGroup,
  SettingsRecord,
  SettingsValue,
  StaffProfile,
  SessionView,
  WorkShift,
  ShiftChange,
  ShiftInput,
  RosterQuery,
  ChangeQuery,
  NoticeQuery,
  NoticeScope,
  Notification,
  NotificationDraft,
  Page,
} from "../../domain/operations.js";

export interface OperationsRepository {
  staff(id: string, now: Date): Promise<Staff | null>;
  profile(id: string): Promise<StaffProfile | null>;
  updateProfile(
    id: string,
    version: number,
    value: {
      fullName: string;
      phone: string | null;
      address: string;
      avatarFileId?: string | null;
    },
    actorId: string,
  ): Promise<StaffProfile>;
  replacePassword(id: string, expectedHash: string, hash: string, now: Date): Promise<void>;
  sessions(userId: string, now: Date): Promise<SessionView[]>;
  revokeSession(userId: string, sessionId: string, now: Date): Promise<boolean>;
  branchActive(id: string): Promise<boolean>;
  replacements(
    branchId: string,
    role: Staff["role"],
    shift: WorkShift,
    now: Date,
  ): Promise<Array<{ id: string; employeeCode: string; fullName: string; role: string }>>;
  roster(
    branchIds: string[] | null,
    selfId: string | null,
    query: RosterQuery,
  ): Promise<Page<WorkShift>>;
  shift(id: string): Promise<WorkShift | null>;
  overlappingShift(
    userId: string,
    startsAt: Date,
    endsAt: Date,
    exceptId?: string,
  ): Promise<boolean>;
  createShift(input: ShiftInput & { createdBy: string }): Promise<WorkShift>;
  updateShift(
    id: string,
    version: number,
    patch: { userId?: string; status?: string },
  ): Promise<WorkShift>;
  change(id: string): Promise<ShiftChange | null>;
  changeByRequest(id: string): Promise<ShiftChange | null>;
  pendingChange(shiftId: string): Promise<boolean>;
  changes(
    branchIds: string[] | null,
    selfId: string | null,
    query: ChangeQuery,
  ): Promise<Page<ShiftChange>>;
  createChange(input: {
    clientRequestId: string;
    shiftId: string;
    requesterId: string;
    replacementId: string;
    reason: string;
    shiftVersion: number;
  }): Promise<ShiftChange>;
  updateChange(
    id: string,
    version: number,
    patch: {
      status: string;
      acceptedAt?: Date;
      decidedAt?: Date;
      decidedBy?: string;
      decisionReason?: string;
    },
  ): Promise<ShiftChange>;
  settings(group: SettingsGroup): Promise<SettingsRecord>;
  saveSettings(
    group: SettingsGroup,
    version: number | null,
    value: SettingsValue,
    userId: string,
  ): Promise<SettingsRecord>;
  notifications(
    userId: string,
    scope: NoticeScope,
    query: NoticeQuery,
  ): Promise<Page<Notification> & { unreadCount: number }>;
  markNotification(
    userId: string,
    scope: NoticeScope,
    id: string,
    read: boolean,
    now: Date,
  ): Promise<boolean>;
  markAllNotifications(
    userId: string,
    scope: NoticeScope,
    before: Date,
    now: Date,
  ): Promise<number>;
  archiveNotifications(
    userId: string,
    scope: NoticeScope,
    before: Date,
    now: Date,
  ): Promise<number>;
  notify(userId: string, draft: NotificationDraft, now: Date): Promise<void>;
  branchManagers(branchId: string, now: Date): Promise<string[]>;
  alertRecipients(now: Date): Promise<Staff[]>;
  audit(
    actorId: string,
    targetId: string,
    action: string,
    reason: string,
    details?: Record<string, string | number | null>,
  ): Promise<void>;
}
export interface OperationsUnitOfWork {
  run<T>(work: (repo: OperationsRepository) => Promise<T>): Promise<T>;
}
