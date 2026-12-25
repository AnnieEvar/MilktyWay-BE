export const staffRoles = ["ADMIN", "BRANCH_MANAGER", "POS_STAFF", "INVENTORY_STAFF"] as const;
export type StaffRole = (typeof staffRoles)[number];
export const creatableStaffRoles = ["BRANCH_MANAGER", "POS_STAFF", "INVENTORY_STAFF"] as const;
export type CreatableStaffRole = (typeof creatableStaffRoles)[number];

export interface StaffCreationDestinations {
  branches: { id: string; code: string; name: string }[];
  warehouses: { id: string; code: string; name: string; branchId: string | null }[];
  terminals: { id: string; code: string; branchId: string }[];
}

export interface CreateStaffInput {
  employeeCode: string;
  fullName: string;
  email: string;
  phone: string | null;
  password: string;
  role: CreatableStaffRole;
  branchId: string | null;
  warehouseId: string | null;
  terminalId: string | null;
  reason: string;
}
export type SessionKind = "STAFF" | "CUSTOMER";

export interface Assignment {
  id: string;
  branchId: string | null;
  warehouseId: string | null;
  terminalId: string | null;
  startedAt: Date;
  endedAt: Date | null;
}

export interface Staff {
  id: string;
  employeeCode: string;
  email: string;
  fullName: string;
  phone: string | null;
  passwordHash: string;
  role: StaffRole;
  status: "ACTIVE" | "LOCKED";
  assignments: Assignment[];
  reassignmentBranchId?: string | null;
  permissionOverrides?: Readonly<Record<string, boolean>>;
}

export interface Customer {
  id: string;
  phone: string;
  fullName: string | null;
  email: string | null;
  verifiedAt: Date;
  joinedAt: Date | null;
  consentAt: Date | null;
}

export interface Session {
  id: string;
  kind: SessionKind;
  userId: string | null;
  customerId: string | null;
  csrfToken: string;
  expiresAt: Date;
  idleExpiresAt: Date;
  revokedAt: Date | null;
  /** "FULL" or "LOOKUP" (B01): a lookup session only reads the orders of its verified phone. */
  scope: string;
}

export type SessionScope = "FULL" | "LOOKUP";
export type OtpPurpose = "LOGIN" | "LOOKUP";

/**
 * CUSTOMER_LOOKUP (B01) is a customer proven by OTP for order lookup only. Every check written
 * as `kind === "CUSTOMER"` therefore refuses it; the few lookup routes accept it explicitly.
 */
export type Principal =
  | { kind: "STAFF"; user: Staff }
  | { kind: "CUSTOMER"; customer: Customer }
  | { kind: "CUSTOMER_LOOKUP"; customer: Customer };

export type { AuthContext } from "../../../shared/application/auth-context.js";

export type DataScope =
  | { kind: "CHAIN" }
  | { kind: "BRANCH"; branchIds: string[] }
  | { kind: "WAREHOUSE"; warehouseIds: string[] }
  | { kind: "SELF"; customerId: string };

export function staffScopes(user: Staff): DataScope[] {
  if (user.role === "ADMIN") return [{ kind: "CHAIN" }];
  const branchIds = [...new Set(user.assignments.flatMap((a) => (a.branchId ? [a.branchId] : [])))];
  const warehouseIds = [
    ...new Set(user.assignments.flatMap((a) => (a.warehouseId ? [a.warehouseId] : []))),
  ];
  return [
    ...(branchIds.length ? [{ kind: "BRANCH" as const, branchIds }] : []),
    ...(warehouseIds.length ? [{ kind: "WAREHOUSE" as const, warehouseIds }] : []),
  ];
}
