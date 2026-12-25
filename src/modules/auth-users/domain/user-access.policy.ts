import { forbidden, notFound } from "../../../shared/application/errors.js";
import type { Staff, StaffRole } from "./identity.js";
import { hasPermission } from "./permissions.js";

const subordinateRoles: readonly StaffRole[] = ["POS_STAFF", "INVENTORY_STAFF"];

export function managedBranchIds(actor: Staff): string[] | null {
  if (actor.role === "ADMIN") return null;
  if (actor.role !== "BRANCH_MANAGER") throw forbidden();
  const ids = actor.assignments.flatMap((a) => (a.branchId ? [a.branchId] : []));
  if (!ids.length) throw forbidden();
  return [...new Set(ids)];
}

export function assertCanManageStaff(
  actor: Staff,
  target: Staff,
  proposedRole = target.role,
): void {
  // ADMIN accounts are provisioned internally, never minted via a role change.
  if (proposedRole === "ADMIN" && target.role !== "ADMIN") throw forbidden();
  const branches = managedBranchIds(actor);
  if (actor.id === target.id) throw forbidden();
  if (branches === null) return;
  if (!subordinateRoles.includes(target.role) || !subordinateRoles.includes(proposedRole)) {
    throw forbidden();
  }
  if (
    target.assignments.length
      ? target.assignments.some((a) => !a.branchId || !branches.includes(a.branchId))
      : !target.reassignmentBranchId || !branches.includes(target.reassignmentBranchId)
  ) {
    throw notFound();
  }
}

export function assertAssignmentScope(
  actor: Staff,
  target: Staff,
  destination: { branchId: string | null; warehouseId: string | null; terminalId: string | null },
): void {
  assertCanManageStaff(actor, target);
  const branches = managedBranchIds(actor);
  if (branches && (!destination.branchId || !branches.includes(destination.branchId))) {
    throw forbidden();
  }
  assertRoleDestination(target.role, destination);
}

type Destination = {
  branchId: string | null;
  warehouseId: string | null;
  terminalId: string | null;
};

export function assertCanCreateStaff(
  actor: Staff,
  role: StaffRole,
  destination: Destination,
): void {
  if (!hasPermission({ kind: "STAFF", user: actor }, "users.create") || role === "ADMIN")
    throw forbidden();
  const branches = managedBranchIds(actor);
  if (
    branches !== null &&
    (!subordinateRoles.includes(role) ||
      !destination.branchId ||
      !branches.includes(destination.branchId))
  )
    throw forbidden();
  assertRoleDestination(role, destination);
}

function assertRoleDestination(role: StaffRole, destination: Destination): void {
  if (role === "ADMIN") throw forbidden();
  if (role === "INVENTORY_STAFF") {
    if (!destination.warehouseId || destination.terminalId) throw forbidden();
  } else if (!destination.branchId || destination.warehouseId) {
    throw forbidden();
  }
  if (role !== "POS_STAFF" && destination.terminalId) throw forbidden();
}
