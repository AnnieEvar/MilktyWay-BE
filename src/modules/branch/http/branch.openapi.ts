import { z } from "zod";
import { dataResponse, jsonSchema, operation, schemaRef } from "../../../shared/http/openapi.js";
import * as schemas from "./branch.schema.js";

const uuid = z.uuid();
const zone = z.object({
  id: uuid,
  branchId: uuid,
  name: z.string(),
  areaCode: z.string(),
  feeVnd: z.number().int(),
  isActive: z.boolean(),
});
const branch = schemas.createBranchSchema
  .extend({ id: uuid, deliveryZones: z.array(zone) })
  .required();
const terminal = schemas.createTerminalSchema.extend({
  id: uuid,
  isActive: z.boolean(),
  lockVersion: z.number().int().describe("SHIFT-01: send it back with PATCH /pos-terminals/{id}."),
  statusReason: z.string().nullable(),
  statusChangedAt: z.iso.datetime().nullable(),
  statusChangedById: uuid.nullable(),
});
const shift = z.object({
  id: uuid,
  terminalId: uuid,
  branchId: uuid,
  terminalCode: z.string(),
  openedById: uuid,
  openedByName: z.string(),
  handover: z
    .object({
      id: uuid,
      requesterId: uuid,
      requesterName: z.string(),
      requestedAt: z.iso.datetime(),
      reviewerId: uuid,
      reviewerName: z.string(),
      reviewerEmployeeCode: z
        .string()
        .optional()
        .describe("HANDOVER-01: absent on handovers requested before it was recorded."),
      confirmedAt: z.iso.datetime().nullable(),
      expectedCashVnd: z.number().int(),
      cashReceivedVnd: z.number().int(),
      cashRefundedVnd: z.number().int(),
      closingCashVnd: z.number().int(),
      note: z.string().nullable(),
      inventory: z.array(z.object({ lotId: uuid, countedQuantity: z.string() })),
    })
    .nullable(),
  lastRejection: z
    .object({
      handoverId: uuid,
      requesterId: uuid,
      reviewerId: uuid,
      reviewerName: z.string(),
      rejectedAt: z.iso.datetime(),
      reason: z.string(),
    })
    .nullable()
    .describe("Last handover sent back for a recount; cleared when a new handover is requested."),
  closedById: uuid.nullable(),
  openedAt: z.iso.datetime(),
  closedAt: z.iso.datetime().nullable(),
  openingCashVnd: z.number().int(),
  closingCashVnd: z.number().int().nullable(),
  note: z.string().nullable(),
  status: z.enum(["OPEN", "HANDOVER_PENDING", "CLOSED"]),
});
const branchData = dataResponse(schemaRef("Branch"));
const shiftData = dataResponse(schemaRef("CashShift"));
const branchOperation = operation.bind(undefined, "BR - Branch operations");

export const branchOpenApi = {
  schemas: {
    Branch: jsonSchema(branch),
    DeliveryZone: jsonSchema(zone),
    PosTerminal: jsonSchema(terminal),
    CashShift: jsonSchema(shift),
  },
  paths: {
    "/api/v1/branches": {
      get: branchOperation("listBranches", "List branches and delivery zones", {
        public: true,
        security: [{}, { bearerAuth: [] }],
        query: schemas.branchListSchema,
        response: dataResponse(schemaRef("Branch"), true),
        description:
          "Public requests return active branches/zones. ADMIN may use includeInactive=true with a Bearer token.",
      }),
      post: branchOperation("createBranch", "Create a branch (ADMIN)", {
        browser: true,
        body: schemas.createBranchSchema,
        status: 201,
        response: branchData,
      }),
    },
    "/api/v1/branches/{id}": {
      patch: branchOperation("updateBranch", "Update a branch (ADMIN)", {
        id: true,
        browser: true,
        body: schemas.updateBranchSchema,
        response: branchData,
        description:
          "Supply at least one branch field. Close open cash shifts before deactivating the branch.",
      }),
    },
    "/api/v1/branches/{id}/delivery-zones": {
      put: branchOperation("replaceDeliveryZones", "Replace all delivery zones (ADMIN)", {
        id: true,
        browser: true,
        body: schemas.deliveryZonesSchema,
        response: branchData,
        description:
          "An empty zones array clears the list. Each areaCode must be unique within the branch.",
      }),
    },
    "/api/v1/pos-terminals": {
      get: branchOperation("listPosTerminals", "List visible POS terminals for a branch", {
        query: schemas.terminalListSchema,
        response: dataResponse(schemaRef("PosTerminal"), true),
        description:
          "ADMIN, assigned BRANCH_MANAGER, or assigned POS_STAFF. Terminal restrictions apply.",
      }),
      post: branchOperation(
        "createPosTerminal",
        "Create a POS terminal (assigned BRANCH_MANAGER)",
        {
          browser: true,
          body: schemas.createTerminalSchema,
          description:
            "Each branch has at most one POS terminal. If one exists, creation returns 409.",
          status: 201,
          response: dataResponse(schemaRef("PosTerminal")),
        },
      ),
    },
    "/api/v1/pos-terminals/{id}": {
      patch: branchOperation(
        "setPosTerminalStatus",
        "Suspend or resume a POS terminal (SHIFT-01)",
        {
          id: true,
          browser: true,
          body: schemas.terminalStatusSchema,
          response: dataResponse(schemaRef("PosTerminal")),
          description:
            "terminals.manage (ADMIN, BRANCH_MANAGER of the branch). Saves the reason, time and author and writes an audit row POS_TERMINAL_SUSPENDED or POS_TERMINAL_RESUMED. 409 BR_TERMINAL_HAS_OPEN_SHIFT when suspending a terminal with an open shift or pending handover; 409 BR_TERMINAL_INACTIVE when resuming in an inactive branch; 409 BR_TERMINAL_STATUS_UNCHANGED; 409 BR_VERSION_CONFLICT for a stale lockVersion; 404 for an archived terminal. Held carts stay held. A suspended terminal opens no shift and takes no POS sale.",
        },
      ),
    },
    "/api/v1/cash-shifts": {
      get: branchOperation("listCashShifts", "List visible cash shifts for a branch", {
        query: schemas.shiftListSchema,
        response: dataResponse(schemaRef("CashShift"), true),
      }),
    },
    "/api/v1/cash-shifts/open": {
      post: branchOperation("openCashShift", "Open a cash shift (assigned BRANCH_MANAGER)", {
        browser: true,
        body: schemas.openShiftSchema,
        status: 201,
        response: shiftData,
        description:
          "Only one open shift is allowed per active terminal. Cash amounts are integer VND.",
      }),
    },
    "/api/v1/pos-terminals/{id}/status": {
      get: branchOperation("getTerminalStatus", "Read a POS terminal and its active shift", {
        id: true,
        response: dataResponse(
          jsonSchema(
            z.object({
              terminal: terminal.extend({ branchIsActive: z.boolean() }),
              status: z.enum(["INACTIVE", "AVAILABLE", "OPEN", "HANDOVER_PENDING"]),
              shift: shift.nullable(),
            }),
          ),
        ),
      }),
    },
    "/api/v1/cash-shifts/{id}/handover-preview": {
      get: branchOperation("getCashHandoverPreview", "Preview cash counts from the shift ledger", {
        id: true,
        response: dataResponse(
          jsonSchema(
            z.object({
              shift,
              expectedCashVnd: z.number().int(),
              cashReceivedVnd: z.number().int(),
              cashRefundedVnd: z.number().int(),
              pendingCount: z.number().int(),
              eligibleReviewers: z
                .array(z.object({ id: uuid, fullName: z.string(), employeeCode: z.string() }))
                .describe(
                  "HANDOVER-01: active managers assigned to the shift's branch, with shifts.verifyHandover, other than the caller. Send one id as reviewerId; [] means nobody can confirm now.",
                ),
            }),
          ),
        ),
      }),
    },
    "/api/v1/cash-shifts/{id}/handover/request": {
      post: branchOperation("requestCashHandover", "Request cash shift handover", {
        id: true,
        browser: true,
        body: schemas.closeShiftSchema,
        response: shiftData,
      }),
    },
    "/api/v1/cash-shifts/{id}/handover/confirm": {
      post: branchOperation(
        "confirmCashHandover",
        "Confirm cash shift handover as designated reviewer",
        {
          id: true,
          browser: true,
          body: schemas.confirmHandoverSchema,
          response: shiftData,
        },
      ),
    },
    "/api/v1/cash-shifts/{id}/handover/reject": {
      post: branchOperation("rejectCashHandover", "Send a cash handover back for a recount", {
        id: true,
        browser: true,
        body: schemas.rejectHandoverSchema,
        response: shiftData,
        description:
          "HANDOVER-02. Only the designated reviewer (BRANCH_MANAGER with shifts.verifyHandover, not the requester). The shift goes back to OPEN with lastRejection { reason, reviewerName, rejectedAt }; the requester gets a notification and can count again and send a new handover. 409 when the handover is no longer pending (already confirmed, withdrawn or rejected).",
      }),
    },
    "/api/v1/cash-shifts/{id}/handover/withdraw": {
      post: branchOperation("withdrawCashHandover", "Withdraw a pending cash shift handover", {
        id: true,
        browser: true,
        body: schemas.withdrawHandoverSchema,
        response: shiftData,
      }),
    },
    "/api/v1/cash-shifts/{id}/close": {
      post: branchOperation("closeCashShift", "Request handover through the existing close route", {
        id: true,
        browser: true,
        body: schemas.closeShiftSchema,
        response: shiftData,
      }),
    },
    "/api/v1/cash-shifts/{id}/summary": {
      get: branchOperation(
        "getCashShiftSummary",
        "Get a cash shift summary (ADMIN or assigned manager)",
        {
          id: true,
          response: shiftData,
          description:
            "Returns recorded cash counts. Sales totals and payment reconciliation are not implemented.",
        },
      ),
    },
  },
};
