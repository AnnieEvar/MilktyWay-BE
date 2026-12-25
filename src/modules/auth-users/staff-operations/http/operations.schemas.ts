import { z } from "zod";
export { generalSettings, salesSettings, notificationSettings } from "../domain/operations.js";
export const id = z.uuid();
export const reason = z.string().trim().min(5).max(500);
export const version = z.number().int().min(0);
const date = z.iso.datetime({ offset: true }).transform((value) => new Date(value));
const timestamp = z.iso.datetime({ offset: true });
export const page = {
  page: z.coerce.number().int().min(1).max(100000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
};
export const profilePatch = z
  .object({
    profileVersion: version,
    avatarFileId: id.nullable().optional(),
    fullName: z.string().trim().min(2).max(150).optional(),
    phone: z
      .string()
      .regex(/^0\d{9}$/)
      .nullable()
      .optional(),
    address: z.string().trim().max(500).optional(),
  })
  .strict()
  .refine(
    (value) =>
      value.fullName !== undefined ||
      value.phone !== undefined ||
      value.address !== undefined ||
      value.avatarFileId !== undefined,
    "Provide at least one profile field.",
  );
export const managedProfilePatch = profilePatch.safeExtend({ reason });
export const passwordChange = z
  .object({
    currentPassword: z.string().min(1).max(128),
    newPassword: z
      .string()
      .min(12)
      .max(128)
      .refine((value) => value.trim().length >= 12),
  })
  .strict();
export const profileView = z.object({
  id,
  employeeCode: z.string(),
  email: z.string(),
  fullName: z.string(),
  phone: z.string().nullable(),
  address: z.string(),
  role: z.string(),
  status: z.string(),
  createdAt: timestamp,
  profileVersion: version,
  avatarFileId: id.nullable(),
});
export const sessionView = z.object({
  id,
  createdAt: timestamp,
  expiresAt: timestamp,
  idleExpiresAt: timestamp,
  revokedAt: timestamp.nullable(),
  current: z.boolean(),
});
export const rosterQuery = z
  .object({ ...page, branchId: id.optional(), userId: id.optional(), from: date, to: date })
  .strict()
  .refine(
    (v) => v.to > v.from && v.to.getTime() - v.from.getTime() <= 93 * 86400000,
    "Query at most 93 days.",
  );
export const shiftCreate = z
  .object({
    userId: id,
    branchId: id,
    startsAt: date,
    endsAt: date,
    note: z.string().trim().max(500).default(""),
  })
  .strict();
export const shiftGuard = z.object({ lockVersion: version, reason }).strict();
export const shiftView = z.object({
  id,
  userId: id,
  branchId: id,
  startsAt: timestamp,
  endsAt: timestamp,
  note: z.string(),
  status: z.enum(["SCHEDULED", "CANCELLED"]),
  lockVersion: version,
  createdBy: id,
  createdAt: timestamp,
});
export const changeStates = [
  "PENDING_ACCEPTANCE",
  "PENDING_APPROVAL",
  "APPROVED",
  "REJECTED",
  "CANCELLED",
] as const;
export const changesQuery = z
  .object({ ...page, branchId: id.optional(), status: z.enum(changeStates).optional() })
  .strict();
export const replacementQuery = z.object({ shiftId: id }).strict();
export const replacementView = z.object({
  id,
  employeeCode: z.string(),
  fullName: z.string(),
  role: z.string(),
});
export const changeCreate = z
  .object({ clientRequestId: id, shiftId: id, replacementId: id, reason, shiftVersion: version })
  .strict();
export const changeDecision = z
  .object({
    lockVersion: version,
    action: z.enum(["ACCEPT", "DECLINE", "APPROVE", "REJECT", "CANCEL"]),
    reason,
  })
  .strict();
export const changeView = z.object({
  id,
  clientRequestId: id,
  shiftId: id,
  requesterId: id,
  replacementId: id,
  reason: z.string(),
  status: z.enum(changeStates),
  shiftVersion: version,
  lockVersion: version,
  decisionReason: z.string(),
  decidedBy: id.nullable(),
  acceptedAt: timestamp.nullable(),
  decidedAt: timestamp.nullable(),
  createdAt: timestamp,
  shift: shiftView,
});
export const noticeQuery = z
  .object({
    ...page,
    category: z.enum(["inventory", "sales", "shifts", "system"]).optional(),
    unreadOnly: z
      .enum(["true", "false"])
      .default("false")
      .transform((value) => value === "true"),
  })
  .strict();
export const noticeRead = z.object({ read: z.boolean() }).strict();
export const inboxUpdate = z
  .object({ action: z.enum(["READ", "ARCHIVE_READ"]), before: date })
  .strict();
export const noticeView = z.object({
  id,
  category: z.enum(["inventory", "sales", "shifts", "system"]),
  title: z.string(),
  message: z.string(),
  path: z.string(),
  tone: z.enum(["warning", "success", "info", "danger", "primary"]),
  branchId: id.nullable(),
  warehouseId: id.nullable(),
  readAt: timestamp.nullable(),
  archivedAt: timestamp.nullable(),
  createdAt: timestamp,
});
