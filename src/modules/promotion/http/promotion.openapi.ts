import { z } from "zod";
import { dataResponse, jsonSchema, operation, schemaRef } from "../../../shared/http/openapi.js";
import * as schemas from "./promotion.schema.js";

// --- Response shapes (mirror application/views.ts) ---------------------------------

const uuid = z.uuid();
const date = z.iso.datetime();
const vnd = z.number().int();
const ref = z.object({ id: uuid, code: z.string(), name: z.string() });

const promotion = z.object({
  id: uuid,
  code: z.string(),
  name: z.string(),
  description: z.string(),
  status: z.enum(["DRAFT", "ACTIVE", "ENDED"]).describe("Stored status, changed by ADMIN."),
  effectiveStatus: z
    .enum(["DRAFT", "SCHEDULED", "ACTIVE", "ENDED"])
    .describe("Derived on read: ACTIVE reads ENDED past its last day, budget or usage capacity."),
  discountType: z.enum(["PERCENT", "FIXED", "BUY_X_GET_Y"]),
  discountValue: z.number().int(),
  buyQuantity: z.number().int().nullable(),
  giftQuantity: z.number().int().nullable(),
  product: ref.nullable(),
  category: ref.nullable(),
  minQuantity: z.number().int(),
  channels: z.array(z.enum(["COUNTER", "TAKEAWAY", "ONLINE"])),
  branchMode: z.enum(["ALL", "INCLUDE", "EXCLUDE"]),
  branches: z.array(ref).describe("Empty when branchMode is ALL."),
  startsOn: z.string().describe("YYYY-MM-DD, Vietnam time."),
  endsOn: z.string(),
  hourFrom: z.string().describe("HH:mm, Vietnam time, every day of the range."),
  hourTo: z.string(),
  budgetVnd: vnd,
  usageLimit: z.number().int(),
  usageScope: z.enum(["CHAIN", "BRANCH", "DAILY"]),
  oncePerMember: z.boolean(),
  stackWithMemberTier: z.boolean(),
  stacking: z.enum(["EXCLUSIVE", "STACKABLE"]),
  priority: z.number().int(),
  usage: z
    .object({
      count: z.number().int(),
      budgetUsedVnd: vnd.optional(),
      budgetRemainingVnd: vnd.optional(),
      todayCount: z.number().int().optional(),
      byBranch: z.array(z.object({ branchId: uuid, count: z.number().int() })).optional(),
    })
    .describe("APPLIED redemptions. Branch staff only get count, at their branches."),
  hasRedemptions: z.boolean().optional().describe("ADMIN only. Locks code, usageScope, …"),
  activatedAt: date.nullable().optional(),
  endedAt: date.nullable().optional(),
  lockVersion: z.number().int(),
  createdAt: date,
  updatedAt: date,
});

const redemption = z.object({
  id: uuid,
  status: z.enum(["APPLIED", "RELEASED"]),
  discountVnd: vnd,
  eligibleSubtotalVnd: vnd,
  promotionVersion: z.number().int(),
  order: z.object({
    id: uuid,
    code: z.string(),
    channel: z.enum(["COUNTER", "TAKEAWAY", "ONLINE"]),
    status: z.string(),
    totalVnd: vnd,
  }),
  branch: ref,
  customer: z.object({ id: uuid, name: z.string().nullable() }).nullable(),
  businessDate: z.string(),
  createdAt: date,
  releasedAt: date.nullable(),
});

const available = z.object({
  code: z.string(),
  name: z.string(),
  description: z.string(),
  discountType: z.enum(["PERCENT", "FIXED", "BUY_X_GET_Y"]),
  discountValue: z.number().int(),
  buyQuantity: z.number().int().nullable(),
  giftQuantity: z.number().int().nullable(),
  minQuantity: z.number().int(),
  product: ref.nullable(),
  category: ref.nullable(),
  hourTo: z.string(),
  endsOn: z.string(),
  oncePerMember: z.boolean(),
});

// --- Operations ---------------------------------------------------------------------

const pmOperation = operation.bind(undefined, "PM - Promotions");
type Options = NonNullable<Parameters<typeof operation>[3]>;
const write = (id: string, summary: string, options: Options = {}) =>
  pmOperation(id, summary, { browser: true, ...options });
const ID = [
  { name: "promotionId", in: "path", required: true, schema: { type: "string", format: "uuid" } },
];
const one = dataResponse(schemaRef("Promotion"));
const LOCK = "Send the lockVersion read last; 409 PM_VERSION_CONFLICT (details.current) otherwise.";

export const promotionOpenApi = {
  schemas: {
    Promotion: jsonSchema(promotion),
    PromotionRedemption: jsonSchema(redemption),
    AvailablePromotion: jsonSchema(available),
  },
  paths: {
    "/api/v1/promotions": {
      get: pmOperation("listPromotions", "List promotions (P1)", {
        query: schemas.listQuerySchema,
        response: dataResponse(schemaRef("Promotion"), true),
        description:
          "promotions.read. ADMIN sees every promotion with chain usage; branch staff only non-draft promotions that apply at their branches (403 for another branchId). effectiveStatus accepts a comma-separated list.",
      }),
      post: write("createPromotion", "Create a promotion (P3)", {
        body: schemas.createSchema,
        status: 201,
        response: one,
        description: [
          "promotions.manage (ADMIN). Code is upper-cased and unique. activate=true checks the activation rules and creates it ACTIVE.",
          "Errors: 409 PM_CODE_TAKEN, 404 PM_REFERENCE_NOT_FOUND (details.field), 422 PM_NOT_ACTIVATABLE (details.reasons), 422 VALIDATION_ERROR (cross-field rules: discount fields per type, product xor category, branches for INCLUDE/EXCLUDE, dates and hours).",
        ].join("\n\n"),
      }),
    },
    "/api/v1/promotions/available": {
      get: pmOperation("listAvailablePromotions", "Promotions usable now (P10)", {
        public: true,
        security: [{}, { bearerAuth: [] }],
        query: schemas.availableQuerySchema,
        response: dataResponse(schemaRef("AvailablePromotion")),
        description:
          "Active, in scope for the branch and channel, inside today's hours and not out of usage at the branch/day. Without a staff token only channel=ONLINE (403 otherwise). Cart and member are not checked.",
      }),
    },
    "/api/v1/promotions/branch-scope": {
      post: write("setPromotionBranchScope", "Turn promotions on/off at a branch (P8)", {
        body: schemas.branchScopeSchema,
        response: dataResponse({ type: "array", items: schemaRef("Promotion") }),
        description:
          "promotions.manage. Keeps include/exclude meaning (ALL becomes EXCLUDE). One transaction: any 404/409 changes nothing. " +
          LOCK,
      }),
    },
    "/api/v1/promotions/{promotionId}": {
      get: pmOperation("getPromotion", "Get a promotion (P2)", {
        parameters: ID,
        response: one,
        description:
          "promotions.read. Drafts and promotions outside their branches read as 404 for branch staff.",
      }),
      patch: write("updatePromotion", "Update a promotion (P4)", {
        parameters: ID,
        body: schemas.updateSchema,
        response: one,
        description: [
          "promotions.manage. DRAFT and ACTIVE only (409 PM_INVALID_STATE for ENDED). " + LOCK,
          "Once redeemed: code, usageScope, oncePerMember, discountType are locked and budget/limit cannot go below what was used (409 PM_IN_USE, details.field). Applied redemptions keep their amounts.",
        ].join("\n\n"),
      }),
      delete: write("deletePromotion", "Delete a draft promotion (P5)", {
        parameters: ID,
        query: schemas.deleteQuerySchema,
        status: 204,
        description: "promotions.manage. DRAFT only (409 PM_INVALID_STATE). " + LOCK,
      }),
    },
    "/api/v1/promotions/{promotionId}/activate": {
      post: write("activatePromotion", "Activate a draft (P6)", {
        parameters: ID,
        body: schemas.lockVersionSchema,
        response: one,
        description:
          "promotions.manage. DRAFT → ACTIVE. 422 PM_NOT_ACTIVATABLE: no active branch in scope, product still DRAFT, or last day already past. " +
          LOCK,
      }),
    },
    "/api/v1/promotions/{promotionId}/end": {
      post: write("endPromotion", "End a promotion (P7)", {
        parameters: ID,
        body: schemas.endSchema,
        response: one,
        description:
          "promotions.manage. ACTIVE → ENDED, final. Orders already placed keep their discount. " +
          LOCK,
      }),
    },
    "/api/v1/promotions/{promotionId}/redemptions": {
      get: pmOperation("listPromotionRedemptions", "Redemptions of a promotion (P9)", {
        parameters: ID,
        query: schemas.redemptionsQuerySchema,
        response: dataResponse(schemaRef("PromotionRedemption"), true),
        description: "promotions.manage. Newest first; from/to are Vietnam business dates.",
      }),
    },
  },
};
