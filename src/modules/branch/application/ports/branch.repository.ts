import type {
  Branch,
  BranchInput,
  CashShift,
  CashShiftHandover,
  CashShiftRejection,
  HandoverReviewer,
  DeliveryZoneInput,
  Page,
  PageInput,
  PosTerminal,
} from "../../domain/branch.js";

export interface BranchRepository {
  listBranches(input: PageInput & { includeInactive: boolean }): Promise<Page<Branch>>;
  findBranch(id: string): Promise<Branch | null>;
  createBranch(input: BranchInput): Promise<Branch>;
  updateBranch(id: string, input: Partial<BranchInput>): Promise<Branch>;
  replaceDeliveryZones(branchId: string, zones: DeliveryZoneInput[]): Promise<Branch>;
  listTerminals(
    input: PageInput & { branchId: string; terminalIds: string[] | null },
  ): Promise<Page<PosTerminal>>;
  findTerminal(
    id: string,
  ): Promise<(PosTerminal & { branchIsActive: boolean; archivedAt: Date | null }) | null>;
  createTerminal(input: { branchId: string; code: string }): Promise<PosTerminal>;
  /** SHIFT-01: conditional on lock_version and not archived; null when either moved. */
  setTerminalStatus(
    id: string,
    lockVersion: number,
    change: { isActive: boolean; reason: string; actorId: string; at: Date },
  ): Promise<PosTerminal | null>;
  auditTerminal(
    terminal: PosTerminal,
    actorId: string,
    action: string,
    reason: string,
    details: Record<string, unknown>,
  ): Promise<void>;
  hasOpenShift(branchId: string): Promise<boolean>;
  listShifts(
    input: PageInput & {
      branchId: string;
      terminalIds: string[] | null;
      status?: "OPEN" | "CLOSED";
    },
  ): Promise<Page<CashShift>>;
  findShift(id: string): Promise<CashShift | null>;
  findActiveShift(terminalId: string): Promise<CashShift | null>;
  shiftCashFacts(
    id: string,
  ): Promise<{ cashReceivedVnd: number; cashRefundedVnd: number; pendingCount: number }>;
  handoverLots(branchId: string, ids: string[]): Promise<number>;
  /**
   * HANDOVER-01: active BRANCH_MANAGERs assigned to the branch now whose role still has
   * shifts.verifyHandover, without `excludeId`; with `id`, only that user.
   */
  handoverReviewers(input: {
    branchId: string;
    now: Date;
    excludeId: string;
    id?: string;
  }): Promise<HandoverReviewer[]>;
  saveHandover(id: string, handover: CashShiftHandover | null): Promise<CashShift>;
  /** Clears the pending handover only if it is still `handoverId`; null when it changed. */
  rejectHandover(id: string, rejection: CashShiftRejection): Promise<CashShift | null>;
  auditHandover(
    shift: CashShift,
    actorId: string,
    action: string,
    handover: CashShiftHandover,
    reason?: string,
  ): Promise<void>;
  notifyHandoverRejected(shift: CashShift, rejection: CashShiftRejection): Promise<void>;
  openShift(input: {
    terminalId: string;
    openedById: string;
    openedAt: Date;
    openingCashVnd: number;
  }): Promise<CashShift>;
  closeShift(
    id: string,
    input: { closedById: string; closedAt: Date; closingCashVnd: number; note: string | null },
  ): Promise<CashShift>;
}

export interface BranchUnitOfWork {
  run<T>(work: (repository: BranchRepository) => Promise<T>): Promise<T>;
}
