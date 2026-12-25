import type {
  Assignment,
  Customer,
  Session,
  SessionKind,
  SessionScope,
  Staff,
  StaffRole,
  StaffCreationDestinations,
} from "../../domain/identity.js";

export interface OtpChallenge {
  id: string;
  phone: string;
  purpose: string;
  codeHash: string;
  attempts: number;
  expiresAt: Date;
  consumedAt: Date | null;
}

export interface StaffPasswordReset {
  userId: string;
  id: string;
  codeHash: string;
  expiresAt: Date;
  consumedAt: Date | null;
  attempts: number;
}

export interface PermissionMatrixRecord {
  lockVersion: number;
  overrides: Record<string, boolean>;
}

export interface AssignmentInput {
  userId: string;
  branchId: string | null;
  warehouseId: string | null;
  terminalId: string | null;
}

export interface AuditQuery {
  page: number;
  pageSize: number;
  targetId?: string | undefined;
  targetType?: string | undefined;
  actorId?: string | undefined;
  action?: string | undefined;
  branchId?: string | undefined;
  warehouseId?: string | undefined;
  scope?: "CHAIN" | "BRANCH" | "WAREHOUSE" | undefined;
}

export interface AuditView {
  id: string;
  actorId: string;
  actorName: string | null;
  targetId: string;
  targetType: string | null;
  branchId: string | null;
  warehouseId: string | null;
  action: string;
  reason: string;
  createdAt: Date;
}

export interface AuthRepository {
  listAudit(
    query: AuditQuery,
    allowedBranches: string[] | null,
  ): Promise<{ items: AuditView[]; total: number }>;
  readPermissionMatrix(): Promise<PermissionMatrixRecord>;
  savePermissionMatrix(version: number, overrides: Record<string, boolean>): Promise<void>;
  createStaffPasswordReset(input: StaffPasswordReset): Promise<void>;
  findStaffPasswordReset(userId: string): Promise<StaffPasswordReset | null>;
  finishStaffPasswordReset(id: string, now: Date, success: boolean): Promise<boolean>;
  updateStaffPassword(id: string, passwordHash: string): Promise<void>;
  staffCreationDestinations(branchIds: string[] | null): Promise<StaffCreationDestinations>;
  createStaff(input: {
    employeeCode: string;
    fullName: string;
    email: string;
    phone: string | null;
    passwordHash: string;
    role: StaffRole;
  }): Promise<Staff>;
  findStaffByEmail(email: string, now: Date): Promise<Staff | null>;
  findStaffById(id: string, now: Date): Promise<Staff | null>;
  listStaff(input: {
    branchIds: string[] | null;
    page: number;
    pageSize: number;
    now: Date;
  }): Promise<{ users: Staff[]; total: number }>;
  countActiveAdmins(): Promise<number>;
  updateAccess(
    id: string,
    change: {
      role?: StaffRole;
      status?: "ACTIVE" | "LOCKED";
      reassignmentBranchId?: string | null;
    },
  ): Promise<void>;
  endAssignments(userId: string, now: Date): Promise<void>;
  validateDestination(
    input: Pick<AssignmentInput, "branchId" | "warehouseId" | "terminalId">,
  ): Promise<boolean>;
  replaceAssignment(input: AssignmentInput, now: Date): Promise<Assignment>;
  createSession(input: {
    id: string;
    kind: SessionKind;
    userId: string | null;
    customerId: string | null;
    csrfToken: string;
    expiresAt: Date;
    idleExpiresAt: Date;
    scope: SessionScope;
  }): Promise<Session>;
  findSession(id: string): Promise<Session | null>;
  findRefreshToken(
    hash: string,
  ): Promise<{ id: string; session: Session; consumedAt: Date | null } | null>;
  createRefreshToken(sessionId: string, hash: string): Promise<void>;
  consumeRefreshToken(id: string, now: Date): Promise<boolean>;
  touchSession(id: string, idleExpiresAt: Date): Promise<void>;
  revokeSession(id: string, now: Date): Promise<void>;
  revokeStaffSessions(userId: string, now: Date): Promise<void>;
  findCustomer(id: string): Promise<Customer | null>;
  verifyCustomerPhone(phone: string, now: Date): Promise<Customer>;
  enrollCustomer(id: string, fullName: string, now: Date): Promise<Customer>;
  updateCustomer(
    id: string,
    patch: { fullName?: string; email?: string | null },
  ): Promise<Customer>;
  createOtp(input: OtpChallenge, now: Date): Promise<void>;
  findOtp(id: string): Promise<OtpChallenge | null>;
  failOtp(id: string): Promise<void>;
  consumeOtp(id: string, now: Date, enforceAttemptLimit?: boolean): Promise<boolean>;
  /** Counts one hit; `retryAfterSeconds` is what is left of the window when over the limit. */
  takeRateLimit(
    key: string,
    limit: number,
    windowSeconds: number,
    now: Date,
  ): Promise<{ allowed: boolean; retryAfterSeconds: number }>;
  audit(input: {
    actorId: string;
    targetId: string;
    action: string;
    reason: string;
    details: Record<string, string | null>;
    targetType?: string;
    branchId?: string;
    warehouseId?: string;
  }): Promise<void>;
}

export interface AuthUnitOfWork {
  run<T>(work: (repository: AuthRepository) => Promise<T>): Promise<T>;
}
