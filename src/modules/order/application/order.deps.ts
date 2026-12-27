import { forbidden, notFound } from "../../../shared/application/errors.js";
import type { AuthContext } from "../../../shared/application/auth-context.js";
import { hasPermission, type Permission, type Principal } from "../../auth-users/index.js";
import type { ShippingPolicy } from "../domain/totals.js";
import type { OrderRepository, OrderUnitOfWork } from "./ports/order.repository.js";
import type { InvoiceRepository } from "./ports/invoice.repository.js";
import type { ComplaintRepository } from "./ports/complaint.repository.js";
import type { SalesPolicyReader } from "../../auth-users/index.js";

export interface OrderSettings {
  confirmTimeoutMinutes: number;
  paymentTimeoutMinutes: number;
  paymentMockEnabled: boolean;
  shipping: ShippingPolicy;
  /** M04: COGS% for completed orders without a real cost (same setting as RP, default 40). */
  cogsPercent?: number;
}

export interface OrderDeps {
  repository: OrderRepository;
  unitOfWork: OrderUnitOfWork;
  identity: { me(context: AuthContext): Promise<Principal> };
  clock: () => Date;
  settings: OrderSettings;
  paymentAccess: { issue(kind: "order", id: string): string };
  salesPolicies?: SalesPolicyReader;
  /** OR-3 invoices. */
  invoices: InvoiceRepository;
  /** B05 complaints. */
  complaints: ComplaintRepository;
  /** RET-01..06: line returns (data access + PA refunds). */
  returns?: import("./returns.service.js").ReturnDeps | undefined;
}

export type StaffPrincipal = Extract<Principal, { kind: "STAFF" }>;
/** A customer, or a B01 order-lookup session (read orders, ask to cancel; nothing else). */
export type CustomerPrincipal = Extract<Principal, { kind: "CUSTOMER" | "CUSTOMER_LOOKUP" }>;

/** Resolves the caller and requires one of the permissions (403 otherwise). */
export async function requireStaff(
  deps: OrderDeps,
  context: AuthContext,
  ...permissions: Permission[]
): Promise<StaffPrincipal> {
  const principal = await deps.identity.me(context);
  if (
    principal.kind !== "STAFF" ||
    !permissions.some((permission) => hasPermission(principal, permission))
  )
    throw forbidden();
  return principal;
}

export async function requireCustomer(
  deps: OrderDeps,
  context: AuthContext,
): Promise<CustomerPrincipal> {
  const principal = await deps.identity.me(context);
  if (principal.kind !== "CUSTOMER" && principal.kind !== "CUSTOMER_LOOKUP") throw forbidden();
  return principal;
}

const assignedBranchIds = (principal: StaffPrincipal) => [
  ...new Set(principal.user.assignments.flatMap((a) => (a.branchId ? [a.branchId] : []))),
];

/**
 * BR-21 branch scope of a staff read. ADMIN: the requested branch or every branch (null).
 * Others: the requested branch when assigned to it (403 otherwise), or all their branches.
 */
export function scopeBranchIds(principal: StaffPrincipal, requested?: string): string[] | null {
  if (principal.user.role === "ADMIN") return requested ? [requested] : null;
  const assigned = assignedBranchIds(principal);
  if (requested) {
    if (!assigned.includes(requested)) throw forbidden();
    return [requested];
  }
  return assigned;
}

/** A single branch for screens that work on one branch (KDS): requested or the only assignment. */
export function singleBranchId(principal: StaffPrincipal, requested?: string): string {
  const scope = scopeBranchIds(principal, requested);
  if (scope?.length === 1 && scope[0]) return scope[0];
  throw forbidden();
}

/** Orders outside the caller's branches read as missing (404), not forbidden. */
export function assertOrderInScope(principal: StaffPrincipal, branchId: string) {
  if (principal.user.role === "ADMIN") return;
  if (!assignedBranchIds(principal).includes(branchId)) throw notFound();
}
