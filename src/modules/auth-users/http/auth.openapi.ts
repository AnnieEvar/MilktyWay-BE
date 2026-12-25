import { z } from "zod";
import { dataResponse, jsonSchema, operation, schemaRef } from "../../../shared/http/openapi.js";
import { staffRoles, creatableStaffRoles } from "../domain/identity.js";
import * as schemas from "./auth.schema.js";

const uuid = z.uuid();
const date = z.iso.datetime();
const assignment = z.object({
  id: uuid,
  branchId: uuid.nullable(),
  warehouseId: uuid.nullable(),
  terminalId: uuid.nullable(),
  startedAt: date,
});
const scope = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("CHAIN") }),
  z.object({ kind: z.literal("BRANCH"), branchIds: z.array(uuid) }),
  z.object({ kind: z.literal("WAREHOUSE"), warehouseIds: z.array(uuid) }),
  z.object({ kind: z.literal("SELF"), customerId: uuid }),
]);
const staff = z.object({
  id: uuid,
  employeeCode: z.string(),
  email: z.email(),
  fullName: z.string(),
  phone: z.string().nullable(),
  role: z.enum(staffRoles),
  status: z.enum(["ACTIVE", "LOCKED"]),
  scopes: z.array(scope),
  reassignmentBranchId: uuid.nullable(),
  assignments: z.array(assignment),
});
const customer = z.object({
  id: uuid,
  phone: z.string(),
  fullName: z.string().nullable(),
  email: z.email().nullable(),
  verifiedAt: date,
  joinedAt: date.nullable(),
  membershipStatus: z.enum(["ACTIVE", "NONE"]),
});
const credentials = dataResponse(schemaRef("SessionCredentials"));
const customerData = dataResponse(schemaRef("Customer"));
const matrixResponse = dataResponse(
  jsonSchema(
    z.object({
      lockVersion: z.number().int(),
      entries: z.array(
        z.object({
          role: z.enum(staffRoles),
          permission: z.string(),
          defaultAllowed: z.boolean(),
          allowed: z.boolean(),
          editable: z.boolean(),
        }),
      ),
    }),
  ),
);
const authOperation = operation.bind(undefined, "AU - Authentication & users");

export const authOpenApi = {
  schemas: {
    Staff: jsonSchema(staff),
    StaffCreationOptions: jsonSchema(
      z.object({
        roles: z.array(z.enum(creatableStaffRoles)),
        branches: z.array(z.object({ id: uuid, code: z.string(), name: z.string() })),
        warehouses: z.array(
          z.object({ id: uuid, code: z.string(), name: z.string(), branchId: uuid.nullable() }),
        ),
        terminals: z.array(z.object({ id: uuid, code: z.string(), branchId: uuid })),
      }),
    ),
    Customer: jsonSchema(customer),
    StaffAssignment: jsonSchema(assignment.extend({ userId: uuid, endedAt: date.nullable() })),
    Principal: jsonSchema(
      z.union([
        staff.extend({ kind: z.literal("STAFF"), permissions: z.array(z.string()) }),
        customer.extend({
          kind: z.literal("CUSTOMER"),
          role: z.literal("CUSTOMER"),
          scopes: z.array(scope),
        }),
      ]),
    ),
    SessionCredentials: jsonSchema(
      z.object({
        accessToken: z.string(),
        tokenType: z.literal("Bearer"),
        expiresIn: z.number().int(),
        permissions: z.array(z.string()).optional(),
        csrfToken: z.string(),
        sessionKind: schemas.sessionKindSchema,
        scope: z
          .enum(["FULL", "LOOKUP"])
          .describe("LOOKUP: order-lookup session of a customer (B01), no refresh cookie."),
      }),
    ),
  },
  paths: {
    "/api/v1/auth/login": {
      post: authOperation("loginStaff", "Log in as staff", {
        public: true,
        browser: true,
        body: schemas.loginSchema,
        response: credentials,
        description:
          "Sets an HttpOnly staff refresh cookie. Copy data.accessToken into Bearer authentication and data.csrfToken into the refresh request header.",
      }),
    },
    "/api/v1/auth/refresh": {
      post: authOperation("refreshSession", "Rotate a refresh session", {
        browser: true,
        body: schemas.refreshSchema,
        response: credentials,
        security: [{ staffRefresh: [] }, { customerRefresh: [] }],
        parameters: [
          { name: "X-CSRF-Token", in: "header", required: true, schema: { type: "string" } },
        ],
        description:
          "Requires the matching STAFF/CUSTOMER refresh cookie and CSRF token. Browser cookies are sent automatically from the same origin.",
      }),
    },
    "/api/v1/auth/password-reset/request": {
      post: authOperation("requestStaffPasswordReset", "Request staff password recovery by email", {
        public: true,
        browser: true,
        body: schemas.passwordResetRequestSchema,
        status: 202,
        response: dataResponse(
          jsonSchema(
            z.object({ expiresIn: z.number().int(), resendAfterSeconds: z.number().int() }),
          ),
        ),
      }),
    },
    "/api/v1/auth/password-reset/confirm": {
      post: authOperation("confirmStaffPasswordReset", "Confirm staff password recovery", {
        public: true,
        browser: true,
        body: schemas.passwordResetConfirmSchema,
        status: 204,
      }),
    },
    "/api/v1/audit-logs": {
      get: authOperation("listAuditLogs", "List audit events in the actor's scope", {
        query: schemas.auditQuerySchema,
        response: dataResponse(
          jsonSchema(
            z.object({
              id: uuid,
              actorId: uuid,
              actorName: z.string().nullable(),
              targetId: uuid,
              targetType: z.string().nullable(),
              branchId: uuid.nullable(),
              warehouseId: uuid.nullable(),
              action: z.string(),
              reason: z.string(),
              createdAt: date,
            }),
          ),
          true,
        ),
      }),
    },
    "/api/v1/permissions/matrix": {
      get: authOperation("getPermissionMatrix", "Read the staff permission matrix (ADMIN)", {
        response: matrixResponse,
      }),
      patch: authOperation("updatePermissionMatrix", "Update staff permission entries (ADMIN)", {
        browser: true,
        body: schemas.matrixPatchSchema,
        response: matrixResponse,
      }),
    },
    "/api/v1/permissions/matrix/reset": {
      post: authOperation("resetPermissionMatrix", "Reset staff permissions (ADMIN)", {
        browser: true,
        body: schemas.matrixVersionSchema,
        response: matrixResponse,
      }),
    },
    "/api/v1/auth/csrf": {
      get: authOperation("getCsrfToken", "Get the current session CSRF token", {
        browser: true,
        query: schemas.csrfQuerySchema,
        security: [{ staffRefresh: [] }, { customerRefresh: [] }],
        response: dataResponse(jsonSchema(z.object({ csrfToken: z.string() }))),
      }),
    },
    "/api/v1/auth/logout": {
      post: authOperation("logout", "Revoke the current session", { browser: true, status: 204 }),
    },
    "/api/v1/auth/me": {
      get: authOperation("getPrincipal", "Get the current authenticated principal", {
        response: dataResponse(schemaRef("Principal")),
      }),
    },
    "/api/v1/users": {
      post: authOperation("createStaff", "Create a manager or subordinate staff account", {
        browser: true,
        body: schemas.createStaffSchema,
        status: 201,
        response: dataResponse(schemaRef("Staff")),
        description:
          "ADMIN creates branch managers or operational staff. BRANCH_MANAGER creates POS_STAFF/INVENTORY_STAFF only in assigned branches. Account, initial assignment and audit commit together. ADMIN accounts are provisioned internally. Passwords are hashed, never returned or audited.",
      }),
      get: authOperation("listStaff", "List staff visible to the current user", {
        query: schemas.listUsersSchema,
        response: dataResponse(schemaRef("Staff"), true),
      }),
    },
    "/api/v1/users/{id}/access": {
      patch: authOperation("updateStaffAccess", "Update staff role or status", {
        id: true,
        browser: true,
        body: schemas.accessSchema,
        response: dataResponse(schemaRef("Staff")),
        description:
          "Supply role and/or status plus a reason. Role and scope policies prevent self-elevation and changes outside the actor's scope. Elevation to ADMIN is reserved for internal provisioning.",
      }),
    },
    "/api/v1/users/creation-options": {
      get: authOperation(
        "staffCreationOptions",
        "Get allowed roles and active assignment destinations for the create-staff form",
        {
          response: dataResponse(schemaRef("StaffCreationOptions")),
          description:
            "ADMIN sees all active destinations, including central warehouses. Managers see only their active assigned branches, warehouses and terminals. POS, inventory staff and customers are denied.",
        },
      ),
    },
    "/api/v1/staff-assignments": {
      post: authOperation("assignStaff", "Assign staff to a branch or warehouse", {
        browser: true,
        body: schemas.assignmentSchema,
        status: 201,
        response: dataResponse(schemaRef("StaffAssignment")),
        description:
          "Supply branchId or warehouseId. terminalId can restrict a branch assignment to a POS terminal.",
      }),
    },
    "/api/v1/customers/otp/request": {
      post: authOperation("requestCustomerOtp", "Request a customer OTP (login or order lookup)", {
        public: true,
        browser: true,
        body: schemas.otpRequestSchema,
        status: 202,
        response: dataResponse(
          jsonSchema(
            z.object({
              challengeId: uuid,
              expiresIn: z.number().int(),
              purpose: z.enum(["LOGIN", "LOOKUP"]),
              resendAfterSeconds: z
                .number()
                .int()
                .describe("Seconds before this phone may ask again (0 when limits are off)."),
            }),
          ),
        ),
        description: [
          "purpose (default LOGIN): LOGIN gives a full customer session; LOOKUP gives a short read-only session for the orders of this phone (B01).",
          "Fixed OTP mode uses the code configured on the server without sending an SMS. Otherwise, OTP delivery uses the configured gateway (local mailbox or SMS webhook). The API does not return the code.",
          "429 AUTH_RATE_LIMITED: error.details.retryAfterSeconds and the Retry-After header give the real time left (60 s cooldown, 5 per hour per phone).",
        ].join("\n\n"),
      }),
    },
    "/api/v1/customers/otp/verify": {
      post: authOperation("verifyCustomerOtp", "Verify an OTP and log in as a customer", {
        public: true,
        browser: true,
        body: schemas.otpVerifySchema,
        response: credentials,
        description: [
          "LOGIN challenge: sets an HttpOnly customer refresh cookie and returns access/CSRF tokens (scope FULL).",
          "LOOKUP challenge (B01): returns only an access token (scope LOOKUP, about 15 minutes, never refreshed, no cookie, so a member signed in on the same browser keeps their session). It may only read GET /customers/me/orders[/:id] and POST …/cancel-requests of this phone; every other customer route answers 403. POST /auth/logout revokes it without clearing the member cookie.",
        ].join("\n\n"),
      }),
    },
    "/api/v1/customers/membership": {
      post: authOperation("enrollMembership", "Enroll the authenticated customer as a member", {
        browser: true,
        body: schemas.membershipSchema,
        status: 201,
        response: customerData,
      }),
    },
    "/api/v1/customers/me": {
      get: authOperation("getCustomerProfile", "Get the authenticated customer profile", {
        response: customerData,
      }),
      patch: authOperation("updateCustomerProfile", "Update the authenticated customer profile", {
        browser: true,
        body: schemas.profileSchema,
        response: customerData,
        description: "Supply at least one profile field. Set email to null to clear it.",
      }),
    },
  },
};
