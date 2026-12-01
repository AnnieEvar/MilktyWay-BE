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
const terminal = schemas.createTerminalSchema.extend({ id: uuid, isActive: z.boolean() });
const shift = z.object({
  id: uuid,
  terminalId: uuid,
  branchId: uuid,
  terminalCode: z.string(),
  openedById: uuid,
  closedById: uuid.nullable(),
  openedAt: z.iso.datetime(),
  closedAt: z.iso.datetime().nullable(),
  openingCashVnd: z.number().int(),
  closingCashVnd: z.number().int().nullable(),
  note: z.string().nullable(),
  status: z.enum(["OPEN", "CLOSED"]),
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
          status: 201,
          response: dataResponse(schemaRef("PosTerminal")),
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
    "/api/v1/cash-shifts/{id}/close": {
      post: branchOperation(
        "closeCashShift",
        "Close a cash shift (assigned manager or POS staff)",
        {
          id: true,
          browser: true,
          body: schemas.closeShiftSchema,
          response: shiftData,
        },
      ),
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
