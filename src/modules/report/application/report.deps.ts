import { forbidden } from "../../../shared/application/errors.js";
import type { AuthContext } from "../../../shared/application/auth-context.js";
import { hasPermission, type Permission, type Principal } from "../../auth-users/index.js";
import { businessDate } from "../../order/domain/identity.js";
import type { Estimates } from "../domain/metrics.js";
import type { ReportRepository, ReportUnitOfWork } from "./ports/report.repository.js";

export interface ReportSettings {
  cogsPercent: number;
  taxPercent: number;
  lowMarginMonths: number;
}

export interface ReportDeps {
  repository: ReportRepository;
  unitOfWork: ReportUnitOfWork;
  identity: { me(context: AuthContext): Promise<Principal> };
  clock: () => Date;
  settings: ReportSettings;
}

export type StaffPrincipal = Extract<Principal, { kind: "STAFF" }>;

export async function requireStaff(
  deps: ReportDeps,
  context: AuthContext,
  permission: Permission,
): Promise<StaffPrincipal> {
  const principal = await deps.identity.me(context);
  if (principal.kind !== "STAFF" || !hasPermission(principal, permission)) throw forbidden();
  return principal;
}

export const assignedBranchIds = (principal: StaffPrincipal) => [
  ...new Set(principal.user.assignments.flatMap((a) => (a.branchId ? [a.branchId] : []))),
];

/** BR-R11: ADMIN sees every branch (null) or the requested one; others only their own. */
export function scopeBranchIds(principal: StaffPrincipal, requested?: string): string[] | null {
  if (principal.user.role === "ADMIN") return requested ? [requested] : null;
  const assigned = assignedBranchIds(principal);
  if (requested) {
    if (!assigned.includes(requested)) throw forbidden();
    return [requested];
  }
  return assigned;
}

export const estimatesOf = (settings: ReportSettings): Estimates => ({
  cogsSource: "ACTUAL_OR_ESTIMATED",
  cogsPercent: settings.cogsPercent,
  taxPercent: settings.taxPercent,
});

/** Today as a Vietnam business date. */
export const todayOf = (deps: ReportDeps) => businessDate(deps.clock());
