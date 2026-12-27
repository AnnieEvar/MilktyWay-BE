import { randomUUID } from "node:crypto";
import { AppError, forbidden, notFound } from "../../../shared/application/errors.js";
import type { AuthContext } from "../../../shared/application/auth-context.js";
import { assertBranchPermission, hasPermission, type Principal } from "../../auth-users/index.js";
import {
  visibleTerminalIds,
  type BranchInput,
  type CashShift,
  type HandoverCheck,
  type DeliveryZoneInput,
  type PageInput,
} from "../domain/branch.js";
import type { BranchRepository, BranchUnitOfWork } from "./ports/branch.repository.js";
import type { SalesPolicyReader } from "../../auth-users/index.js";

export function createBranchService(deps: {
  repository: BranchRepository;
  unitOfWork: BranchUnitOfWork;
  identity: { me(context: AuthContext): Promise<Principal> };
  clock: () => Date;
  salesPolicies?: SalesPolicyReader;
}) {
  const { repository, unitOfWork, identity, clock } = deps;
  async function administrator(context: AuthContext) {
    const principal = await identity.me(context);
    if (!hasPermission(principal, "branches.manage")) throw forbidden();
    return principal;
  }
  async function activeBranch(repo: BranchRepository, id: string) {
    const branch = await repo.findBranch(id);
    if (!branch) throw notFound();
    if (!branch.isActive) throw new AppError(409, "BR_BRANCH_INACTIVE", "The branch is inactive.");
    return branch;
  }

  function assertTerminalScope(principal: Principal, branchId: string, terminalId: string) {
    const terminalIds = visibleTerminalIds(principal, branchId);
    if (terminalIds && !terminalIds.includes(terminalId)) throw forbidden();
  }

  async function scopedShift(repo: BranchRepository, principal: Principal, id: string) {
    const shift = await repo.findShift(id);
    if (!shift) throw notFound();
    assertTerminalScope(principal, shift.branchId, shift.terminalId);
    return shift;
  }

  async function cashPreview(repo: BranchRepository, shift: CashShift) {
    const facts = await repo.shiftCashFacts(shift.id);
    return {
      ...facts,
      expectedCashVnd: shift.openingCashVnd + facts.cashReceivedVnd - facts.cashRefundedVnd,
    };
  }

  function conflict() {
    return new AppError(
      409,
      "BR_HANDOVER_CONFLICT",
      "Refresh the shift and its handover before continuing.",
    );
  }

  return {
    async listBranches(
      context: AuthContext | undefined,
      input: PageInput & { includeInactive: boolean },
    ) {
      if (input.includeInactive) {
        if (!context) throw forbidden();
        await administrator(context);
      }
      return unitOfWork.run((repo) => repo.listBranches(input));
    },
    async createBranch(context: AuthContext, input: BranchInput) {
      await administrator(context);
      return unitOfWork.run((repo) => repo.createBranch(input));
    },
    async updateBranch(context: AuthContext, id: string, input: Partial<BranchInput>) {
      await administrator(context);
      return unitOfWork.run(async (repo) => {
        if (!(await repo.findBranch(id))) throw notFound();
        if (input.isActive === false && (await repo.hasOpenShift(id))) {
          throw new AppError(
            409,
            "BR_OPEN_SHIFT_EXISTS",
            "Close the branch's open shifts before deactivating it.",
          );
        }
        return repo.updateBranch(id, input);
      });
    },
    async replaceDeliveryZones(context: AuthContext, branchId: string, zones: DeliveryZoneInput[]) {
      await administrator(context);
      return unitOfWork.run(async (repo) => {
        if (!(await repo.findBranch(branchId))) throw notFound();
        return repo.replaceDeliveryZones(branchId, zones);
      });
    },
    async listTerminals(context: AuthContext, input: PageInput & { branchId: string }) {
      const principal = await identity.me(context);
      const terminalIds = visibleTerminalIds(principal, input.branchId);
      return unitOfWork.run(async (repo) => {
        if (!(await repo.findBranch(input.branchId))) throw notFound();
        return repo.listTerminals({ ...input, terminalIds });
      });
    },
    async createTerminal(context: AuthContext, input: { branchId: string; code: string }) {
      const principal = await identity.me(context);
      assertBranchPermission(principal, "terminals.create", input.branchId);
      return unitOfWork.run(async (repo) => {
        await activeBranch(repo, input.branchId);
        return repo.createTerminal(input);
      });
    },
    /**
     * SHIFT-01: suspend or resume the branch's terminal. A terminal with an open shift (or a
     * pending handover) cannot be suspended; resuming needs an active branch. Held carts stay
     * held and can be resumed once the terminal is active again.
     */
    async setTerminalStatus(
      context: AuthContext,
      id: string,
      input: { isActive: boolean; reason: string; lockVersion: number },
    ) {
      const principal = await identity.me(context);
      if (principal.kind !== "STAFF") throw forbidden();
      return unitOfWork.run(async (repo) => {
        const terminal = await repo.findTerminal(id);
        if (!terminal || terminal.archivedAt) throw notFound();
        assertBranchPermission(principal, "terminals.manage", terminal.branchId);
        if (terminal.lockVersion !== input.lockVersion)
          throw new AppError(409, "BR_VERSION_CONFLICT", "Reload the terminal and retry.", {
            lockVersion: terminal.lockVersion,
          });
        if (terminal.isActive === input.isActive)
          throw new AppError(
            409,
            "BR_TERMINAL_STATUS_UNCHANGED",
            input.isActive
              ? "The terminal is already active."
              : "The terminal is already suspended.",
          );
        if (input.isActive && !terminal.branchIsActive)
          throw new AppError(409, "BR_TERMINAL_INACTIVE", "Activate the branch first.");
        if (!input.isActive && (await repo.findActiveShift(id)))
          throw new AppError(
            409,
            "BR_TERMINAL_HAS_OPEN_SHIFT",
            "Close the open shift (and its handover) before suspending the terminal.",
          );
        const updated = await repo.setTerminalStatus(id, input.lockVersion, {
          isActive: input.isActive,
          reason: input.reason,
          actorId: principal.user.id,
          at: clock(),
        });
        if (!updated)
          throw new AppError(409, "BR_VERSION_CONFLICT", "Reload the terminal and retry.");
        await repo.auditTerminal(
          updated,
          principal.user.id,
          input.isActive ? "POS_TERMINAL_RESUMED" : "POS_TERMINAL_SUSPENDED",
          input.reason,
          { isActive: input.isActive, lockVersion: updated.lockVersion },
        );
        return updated;
      });
    },
    async listShifts(
      context: AuthContext,
      input: PageInput & { branchId: string; status?: "OPEN" | "CLOSED" },
    ) {
      const principal = await identity.me(context);
      const terminalIds = visibleTerminalIds(principal, input.branchId);
      return unitOfWork.run((repo) => repo.listShifts({ ...input, terminalIds }));
    },
    async openShift(
      context: AuthContext,
      input: { terminalId: string; openingCashVnd?: number | undefined },
    ) {
      const principal = await identity.me(context);
      if (!hasPermission(principal, "shifts.open") || principal.kind !== "STAFF") throw forbidden();
      return unitOfWork.run(async (repo) => {
        const terminal = await repo.findTerminal(input.terminalId);
        if (!terminal) throw notFound();
        assertBranchPermission(principal, "shifts.open", terminal.branchId);
        if (!terminal.isActive || !terminal.branchIsActive) {
          throw new AppError(
            409,
            "BR_TERMINAL_INACTIVE",
            "The terminal and its branch must be active.",
          );
        }
        const policy = await deps.salesPolicies?.sales();
        if (input.openingCashVnd === undefined && policy?.requireCashDeclaration !== false)
          throw new AppError(422, "BR_OPENING_CASH_REQUIRED", "Phải khai báo tiền mặt đầu ca.");
        return repo.openShift({
          ...input,
          openingCashVnd: input.openingCashVnd ?? 0,
          openedById: principal.user.id,
          openedAt: clock(),
        });
      });
    },
    async closeShift(
      context: AuthContext,
      id: string,
      input: {
        closingCashVnd: number;
        reviewerId: string;
        note: string | null;
        inventory: HandoverCheck[];
      },
    ) {
      const principal = await identity.me(context);
      if (!hasPermission(principal, "shifts.close") || principal.kind !== "STAFF")
        throw forbidden();
      return unitOfWork.run(async (repo) => {
        const shift = await scopedShift(repo, principal, id);
        assertBranchPermission(principal, "shifts.close", shift.branchId);
        if (shift.closedAt || shift.handover) throw conflict();
        if (input.reviewerId === principal.user.id) throw forbidden();
        if (shift.openedById !== principal.user.id && !input.note)
          throw new AppError(
            422,
            "BR_HANDOVER_REASON_REQUIRED",
            "A different closer must give a reason.",
          );
        const now = clock();
        const [reviewer] = await repo.handoverReviewers({
          branchId: shift.branchId,
          now,
          excludeId: principal.user.id,
          id: input.reviewerId,
        });
        if (!reviewer)
          throw new AppError(
            422,
            "BR_INVALID_REVIEWER",
            "Choose an active manager at this branch.",
          );
        const preview = await cashPreview(repo, shift);
        if (preview.pendingCount) throw conflict();
        if (
          input.inventory.length !==
          (await repo.handoverLots(
            shift.branchId,
            input.inventory.map((line) => line.lotId),
          ))
        )
          throw new AppError(
            422,
            "BR_INVALID_HANDOVER_LOTS",
            "Check the inventory lots for this branch.",
          );
        const handover = {
          ...input,
          expectedCashVnd: preview.expectedCashVnd,
          cashReceivedVnd: preview.cashReceivedVnd,
          cashRefundedVnd: preview.cashRefundedVnd,
          id: randomUUID(),
          requesterId: principal.user.id,
          requesterName: principal.user.fullName,
          requestedAt: now.toISOString(),
          reviewerName: reviewer.fullName,
          reviewerEmployeeCode: reviewer.employeeCode,
          confirmedAt: null,
        };
        const updated = await repo.saveHandover(id, handover);
        await repo.auditHandover(shift, principal.user.id, "CASH_HANDOVER_REQUESTED", handover);
        return updated;
      });
    },
    async terminalStatus(context: AuthContext, id: string) {
      const principal = await identity.me(context);
      return unitOfWork.run(async (repo) => {
        const terminal = await repo.findTerminal(id);
        if (!terminal) throw notFound();
        assertTerminalScope(principal, terminal.branchId, id);
        const shift = await repo.findActiveShift(id);
        const status =
          !terminal.isActive || !terminal.branchIsActive
            ? "INACTIVE"
            : shift?.handover
              ? "HANDOVER_PENDING"
              : shift
                ? "OPEN"
                : "AVAILABLE";
        return { terminal, status, shift };
      });
    },
    async handoverPreview(context: AuthContext, id: string) {
      const principal = await identity.me(context);
      return unitOfWork.run(async (repo) => {
        const shift = await scopedShift(repo, principal, id);
        if (principal.kind !== "STAFF") throw forbidden();
        // HANDOVER-01: who the caller may send the handover to, without needing users.read.
        const eligibleReviewers = await repo.handoverReviewers({
          branchId: shift.branchId,
          now: clock(),
          excludeId: principal.user.id,
        });
        return { shift, ...(await cashPreview(repo, shift)), eligibleReviewers };
      });
    },
    async confirmHandover(
      context: AuthContext,
      id: string,
      input: {
        handoverId: string;
        confirmCash: true;
        confirmInventory: true;
        confirmRecount: boolean;
      },
    ) {
      const principal = await identity.me(context);
      if (principal.kind !== "STAFF" || principal.user.role !== "BRANCH_MANAGER") throw forbidden();
      return unitOfWork.run(async (repo) => {
        const shift = await scopedShift(repo, principal, id);
        assertBranchPermission(principal, "shifts.verifyHandover", shift.branchId);
        const handover = shift.handover;
        if (shift.closedAt || !handover || handover.id !== input.handoverId) throw conflict();
        if (handover.reviewerId !== principal.user.id || handover.requesterId === principal.user.id)
          throw forbidden();
        const preview = await cashPreview(repo, shift);
        if (
          preview.pendingCount ||
          preview.cashReceivedVnd !== handover.cashReceivedVnd ||
          preview.cashRefundedVnd !== handover.cashRefundedVnd
        )
          throw conflict();
        if (
          Math.abs(preview.expectedCashVnd - handover.closingCashVnd) > 20_000 &&
          !input.confirmRecount
        )
          throw new AppError(422, "BR_HANDOVER_RECOUNT_REQUIRED", "Confirm the cash recount.");
        const now = clock();
        const confirmed = { ...handover, confirmedAt: now.toISOString() };
        await repo.saveHandover(id, confirmed);
        const closed = await repo.closeShift(id, {
          closedAt: now,
          closedById: principal.user.id,
          closingCashVnd: handover.closingCashVnd,
          note: handover.note,
        });
        await repo.auditHandover(shift, principal.user.id, "CASH_HANDOVER_CONFIRMED", confirmed);
        return closed;
      });
    },
    /** HANDOVER-02: the designated reviewer sends the count back; the shift stays open. */
    async rejectHandover(
      context: AuthContext,
      id: string,
      input: { handoverId: string; reason: string },
    ) {
      const principal = await identity.me(context);
      if (principal.kind !== "STAFF" || principal.user.role !== "BRANCH_MANAGER") throw forbidden();
      return unitOfWork.run(async (repo) => {
        const shift = await scopedShift(repo, principal, id);
        assertBranchPermission(principal, "shifts.verifyHandover", shift.branchId);
        const handover = shift.handover;
        if (shift.closedAt || !handover || handover.id !== input.handoverId) throw conflict();
        if (handover.reviewerId !== principal.user.id || handover.requesterId === principal.user.id)
          throw forbidden();
        const rejection = {
          handoverId: handover.id,
          requesterId: handover.requesterId,
          reviewerId: principal.user.id,
          reviewerName: principal.user.fullName,
          rejectedAt: clock().toISOString(),
          reason: input.reason,
        };
        // A confirm or withdraw that won the race leaves nothing to reject.
        const updated = await repo.rejectHandover(id, rejection);
        if (!updated) throw conflict();
        await repo.auditHandover(
          shift,
          principal.user.id,
          "CASH_HANDOVER_REJECTED",
          handover,
          input.reason,
        );
        await repo.notifyHandoverRejected(shift, rejection);
        return updated;
      });
    },
    async withdrawHandover(context: AuthContext, id: string, handoverId: string) {
      const principal = await identity.me(context);
      if (principal.kind !== "STAFF") throw forbidden();
      return unitOfWork.run(async (repo) => {
        const shift = await scopedShift(repo, principal, id);
        const handover = shift.handover;
        if (shift.closedAt || !handover || handover.id !== handoverId) throw conflict();
        if (handover.requesterId !== principal.user.id) throw forbidden();
        const updated = await repo.saveHandover(id, null);
        await repo.auditHandover(shift, principal.user.id, "CASH_HANDOVER_WITHDRAWN", handover);
        return updated;
      });
    },
    async shiftSummary(context: AuthContext, id: string) {
      const principal = await identity.me(context);
      if (!hasPermission(principal, "shifts.summary")) throw forbidden();
      const shift = await repository.findShift(id);
      if (!shift) throw notFound();
      assertBranchPermission(principal, "shifts.summary", shift.branchId);
      return shift;
    },
  };
}

export type BranchService = ReturnType<typeof createBranchService>;
