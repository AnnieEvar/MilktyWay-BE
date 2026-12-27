import { forbidden } from "../../../shared/application/errors.js";
import type { Principal } from "../../auth-users/index.js";

export interface DeliveryZoneInput {
  name: string;
  areaCode: string;
  feeVnd: number;
  isActive: boolean;
}

export interface BranchInput {
  code: string;
  name: string;
  address: string;
  phone: string | null;
  operatingHours: string;
  isActive: boolean;
  acceptsOnline: boolean;
  maxPendingOnline: number;
}

export interface Branch extends BranchInput {
  id: string;
  deliveryZones: (DeliveryZoneInput & { id: string; branchId: string })[];
}

export interface PosTerminal {
  id: string;
  branchId: string;
  code: string;
  isActive: boolean;
  /** SHIFT-01: send back with PATCH; the last suspend/resume reason, time and author. */
  lockVersion: number;
  statusReason: string | null;
  statusChangedAt: Date | null;
  statusChangedById: string | null;
}

export interface HandoverCheck {
  lotId: string;
  countedQuantity: string;
}

export interface CashShiftHandover {
  id: string;
  requesterId: string;
  requesterName: string;
  requestedAt: string;
  reviewerId: string;
  reviewerName: string;
  /** HANDOVER-01: absent on handovers requested before it was recorded. */
  reviewerEmployeeCode?: string;
  confirmedAt: string | null;
  expectedCashVnd: number;
  cashReceivedVnd: number;
  cashRefundedVnd: number;
  closingCashVnd: number;
  note: string | null;
  inventory: HandoverCheck[];
}

/** HANDOVER-01: a manager the requester may choose to confirm the handover. */
export interface HandoverReviewer {
  id: string;
  fullName: string;
  employeeCode: string;
}

/** HANDOVER-02: the reviewer sent the handover back for a recount; the shift stays open. */
export interface CashShiftRejection {
  handoverId: string;
  requesterId: string;
  reviewerId: string;
  reviewerName: string;
  rejectedAt: string;
  reason: string;
}

export interface CashShift {
  id: string;
  terminalId: string;
  branchId: string;
  terminalCode: string;
  openedById: string;
  openedByName: string;
  handover: CashShiftHandover | null;
  lastRejection: CashShiftRejection | null;
  closedById: string | null;
  openedAt: Date;
  closedAt: Date | null;
  openingCashVnd: number;
  closingCashVnd: number | null;
  note: string | null;
}

export interface PageInput {
  page: number;
  pageSize: number;
}

export interface Page<T> {
  items: T[];
  total: number;
}

// A branch-level POS assignment permits every terminal in that branch.
export function visibleTerminalIds(principal: Principal, branchId: string): string[] | null {
  if (principal.kind !== "STAFF" || principal.user.status !== "ACTIVE") throw forbidden();
  if (principal.user.role === "ADMIN") return null;
  if (!["BRANCH_MANAGER", "POS_STAFF"].includes(principal.user.role)) throw forbidden();
  const assignments = principal.user.assignments.filter((item) => item.branchId === branchId);
  if (!assignments.length) throw forbidden();
  if (principal.user.role === "BRANCH_MANAGER" || assignments.some((item) => !item.terminalId))
    return null;
  return assignments.flatMap((item) => (item.terminalId ? [item.terminalId] : []));
}
