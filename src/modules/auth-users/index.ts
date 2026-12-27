export { createAuthRouter } from "./http/auth.routes.js";
export { authOpenApi } from "./http/auth.openapi.js";
export { createAuthService, type AuthService } from "./application/auth.service.js";
export type { AuthContext, DataScope, StaffRole, Principal } from "./domain/identity.js";
export {
  hasPermission,
  assertBranchPermission,
  assertWarehousePermission,
  assertCustomerOwnership,
} from "./domain/permissions.js";
export type { Permission } from "./domain/permissions.js";
export {
  createOperationsService,
  type OperationsService,
  createOperationsRouter,
  operationsOpenApi,
  loyaltyExpiresAt,
  type SalesPolicyReader,
  salesSettings,
} from "./staff-operations/index.js";
export type { NotificationDraft } from "./staff-operations/domain/operations.js";
