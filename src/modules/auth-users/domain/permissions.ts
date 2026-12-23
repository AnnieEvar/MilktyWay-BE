import { forbidden } from "../../../shared/application/errors.js";
import type { Principal, StaffRole } from "./identity.js";

const permissions = {
  "users.read": ["ADMIN", "BRANCH_MANAGER"],
  "users.create": ["ADMIN", "BRANCH_MANAGER"],
  "users.updateAccess": ["ADMIN", "BRANCH_MANAGER"],
  "users.updateProfile": ["ADMIN", "BRANCH_MANAGER"],
  "staffRoster.read": ["ADMIN", "BRANCH_MANAGER", "POS_STAFF", "INVENTORY_STAFF"],
  "staffRoster.manage": ["ADMIN", "BRANCH_MANAGER"],
  "staffShiftChanges.request": ["ADMIN", "BRANCH_MANAGER", "POS_STAFF", "INVENTORY_STAFF"],
  "staffShiftChanges.approve": ["ADMIN", "BRANCH_MANAGER"],
  "notifications.read": ["ADMIN", "BRANCH_MANAGER", "POS_STAFF", "INVENTORY_STAFF"],
  "settings.read": ["ADMIN", "BRANCH_MANAGER", "POS_STAFF", "INVENTORY_STAFF"],
  "settings.manage": ["ADMIN"],
  "staffAssignments.create": ["ADMIN", "BRANCH_MANAGER"],
  "branches.manage": ["ADMIN"],
  "terminals.create": ["BRANCH_MANAGER"],
  "shifts.open": ["BRANCH_MANAGER"],
  "shifts.close": ["POS_STAFF", "BRANCH_MANAGER"],
  "shifts.summary": ["ADMIN", "BRANCH_MANAGER"],
  "catalog.read": ["ADMIN", "BRANCH_MANAGER", "POS_STAFF", "INVENTORY_STAFF"],
  "catalog.manage": ["ADMIN"],
  "catalog.approve": ["ADMIN"],
  "catalog.branchAvailability": ["ADMIN", "BRANCH_MANAGER"],
  "inventory.read": ["ADMIN", "BRANCH_MANAGER", "INVENTORY_STAFF"],
  "inventory.manageItems": ["ADMIN", "BRANCH_MANAGER"],
  "inventory.receive": ["INVENTORY_STAFF"],
  "inventory.approveCount": ["ADMIN", "BRANCH_MANAGER"],
  "inventory.reportShortage": ["POS_STAFF", "INVENTORY_STAFF"],
  "orders.pos": ["POS_STAFF"],
  "orders.read": ["ADMIN", "BRANCH_MANAGER", "POS_STAFF"],
  "orders.kitchen": ["BRANCH_MANAGER", "POS_STAFF"],
  "orders.online": ["POS_STAFF"],
  "orders.cancel": ["BRANCH_MANAGER", "POS_STAFF"],
  "invoices.issue": ["ADMIN", "BRANCH_MANAGER", "POS_STAFF"],
  "complaints.handle": ["ADMIN", "BRANCH_MANAGER"],
  "payments.verify": ["BRANCH_MANAGER"],
  "payments.read": ["ADMIN", "BRANCH_MANAGER", "POS_STAFF"],
  "payments.collect": ["BRANCH_MANAGER", "POS_STAFF"],
  "payments.refund": ["ADMIN", "BRANCH_MANAGER"],
  "promotions.manage": ["ADMIN"],
  "promotions.read": ["ADMIN", "BRANCH_MANAGER", "POS_STAFF"],
  "members.read": ["ADMIN"],
  "members.lookup": ["ADMIN", "BRANCH_MANAGER", "POS_STAFF"],
  "members.enroll": ["ADMIN", "BRANCH_MANAGER", "POS_STAFF"],
  "reports.read": ["ADMIN", "BRANCH_MANAGER"],
  "expenses.create": ["ADMIN", "BRANCH_MANAGER"],
  "expenses.approve": ["ADMIN"],
  "reports.inventory": ["ADMIN", "BRANCH_MANAGER", "INVENTORY_STAFF"],
} as const satisfies Record<string, readonly StaffRole[]>;

export type Permission = keyof typeof permissions;

export function hasPermission(principal: Principal, permission: Permission): boolean {
  const roles: readonly StaffRole[] = permissions[permission];
  return (
    principal.kind === "STAFF" &&
    principal.user.status === "ACTIVE" &&
    roles.includes(principal.user.role)
  );
}

export function permissionsFor(principal: Principal): Permission[] {
  return (Object.keys(permissions) as Permission[]).filter((permission) =>
    hasPermission(principal, permission),
  );
}

export function assertBranchPermission(
  principal: Principal,
  permission: Permission,
  branchId: string,
): void {
  if (!branchId || !hasPermission(principal, permission) || principal.kind !== "STAFF")
    throw forbidden();
  if (principal.user.role === "ADMIN") return;
  if (!principal.user.assignments.some((assignment) => assignment.branchId === branchId))
    throw forbidden();
}

export function assertWarehousePermission(
  principal: Principal,
  permission: Permission,
  warehouseId: string,
): void {
  if (!warehouseId || !hasPermission(principal, permission) || principal.kind !== "STAFF")
    throw forbidden();
  if (principal.user.role === "ADMIN") return;
  if (!principal.user.assignments.some((assignment) => assignment.warehouseId === warehouseId))
    throw forbidden();
}

export function assertCustomerOwnership(principal: Principal, customerId: string): void {
  if (!customerId || principal.kind !== "CUSTOMER" || principal.customer.id !== customerId)
    throw forbidden();
}
