import type {
  Branch,
  BranchInput,
  CashShift,
  CashShiftHandover,
  CashShiftRejection,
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
  updateTerminal(
    id: string,
    input: { isActive: boolean; lockVersion: number },
  ): Promise<PosTerminal | null>;
  terminalBlockers(
    id: string,
  ): Promise<{ draftCount: number; pendingPaymentCount: number; unpaidOrderCount: number }>;
  auditTerminal(
    before: PosTerminal,
    after: PosTerminal,
    actorId: string,
    reason: string,
  ): Promise<void>;
  eligibleReviewers(
    branchId: string,
    excludeId: string,
    now: Date,
  ): Promise<{ id: string; fullName: string; employeeCode: string }[]>;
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
