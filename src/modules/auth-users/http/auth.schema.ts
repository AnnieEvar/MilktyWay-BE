import { z } from "zod";
import { staffRoles, creatableStaffRoles } from "../domain/identity.js";

import { defaultPermissions, type Permission } from "../domain/permissions.js";

const name = z.string().trim().min(1).max(120);
const email = z.string().trim().toLowerCase().email().max(254);
const reason = z.string().trim().min(5).max(500);
export const sessionKindSchema = z.enum(["STAFF", "CUSTOMER"]);
export const loginSchema = z
  .object({ email, password: z.string().min(1).max(256), remember: z.boolean().default(false) })
  .strict();
export const passwordResetRequestSchema = z.object({ email }).strict();
export const passwordResetConfirmSchema = z
  .object({
    email,
    code: z.string().regex(/^[0-9]{6}$/),
    password: z.string().min(12).max(256),
  })
  .strict();
export const matrixVersionSchema = z
  .object({ lockVersion: z.number().int().nonnegative(), reason })
  .strict();
export const matrixPatchSchema = matrixVersionSchema
  .extend({
    changes: z
      .array(
        z
          .object({
            role: z.enum(staffRoles),
            permission: z.enum(Object.keys(defaultPermissions) as Permission[]),
            allowed: z.boolean(),
          })
          .strict(),
      )
      .min(1)
      .max(Object.keys(defaultPermissions).length * staffRoles.length),
  })
  .refine(
    ({ changes }) =>
      new Set(changes.map(({ role, permission }) => `${role}:${permission}`)).size ===
      changes.length,
  );
export const refreshSchema = z.object({ kind: sessionKindSchema }).strict();
export const csrfQuerySchema = z.object({ kind: sessionKindSchema }).strict();
export const listUsersSchema = z
  .object({
    page: z.coerce.number().int().min(1).max(100_000).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(20),
  })
  .strict();
export const idSchema = z.uuid();
export const auditQuerySchema = listUsersSchema.extend({
  actorId: idSchema.optional(),
  targetId: idSchema.optional(),
  targetType: z.string().trim().min(1).max(80).optional(),
  action: z.string().trim().min(1).max(120).optional(),
  branchId: idSchema.optional(),
  warehouseId: idSchema.optional(),
  scope: z.enum(["CHAIN", "BRANCH", "WAREHOUSE"]).optional(),
});
export const createStaffSchema = z
  .object({
    employeeCode: z
      .string()
      .trim()
      .toUpperCase()
      .min(1)
      .max(40)
      .regex(/^[A-Z0-9_-]+$/),
    fullName: name,
    email,
    phone: z
      .string()
      .trim()
      .regex(/^0[0-9]{9}$/)
      .nullable()
      .default(null),
    password: z.string().min(12).max(256),
    role: z.enum(creatableStaffRoles),
    branchId: idSchema.nullable().default(null),
    warehouseId: idSchema.nullable().default(null),
    terminalId: idSchema.nullable().default(null),
    reason: reason.default("Tạo tài khoản nhân viên"),
  })
  .strict();
export const accessSchema = z
  .object({
    role: z.enum(staffRoles).optional(),
    status: z.enum(["ACTIVE", "LOCKED"]).optional(),
    reason,
  })
  .strict()
  .refine((value) => value.role || value.status, { message: "Supply role or status." });
export const assignmentSchema = z
  .object({
    userId: idSchema,
    branchId: idSchema.nullable().default(null),
    warehouseId: idSchema.nullable().default(null),
    terminalId: idSchema.nullable().default(null),
    reason,
  })
  .strict()
  .refine((value) => value.branchId || value.warehouseId, {
    message: "Supply a branch or warehouse.",
  });
export const otpRequestSchema = z
  .object({
    phone: z.string().regex(/^0[0-9]{9}$/),
    /** B01: LOOKUP yields a short read-only session for the orders of this phone. */
    purpose: z.enum(["LOGIN", "LOOKUP"]).default("LOGIN"),
  })
  .strict();
export const otpVerifySchema = z
  .object({
    challengeId: idSchema,
    code: z.string().regex(/^[0-9]{6}$/),
    remember: z.boolean().default(false),
  })
  .strict();
export const membershipSchema = z.object({ fullName: name, consent: z.literal(true) }).strict();
export const profileSchema = z
  .object({ fullName: name.optional(), email: email.nullable().optional() })
  .strict()
  .refine((value) => value.fullName !== undefined || value.email !== undefined, {
    message: "Supply at least one profile field.",
  });
