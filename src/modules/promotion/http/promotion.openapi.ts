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
  benefit: z.string().describe("M07: benefit text shown to staff and customers; display only."),
  naturalRuleText: z.string().describe("M07: hand-written rules; display only."),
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
  benefit: z.string(),
  naturalRuleText: z.string(),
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

// --- PM-2 members ---------------------------------------------------------------------

const tier = z.enum(["BRONZE", "SILVER", "GOLD", "VIP"]);
const benefit = z.object({ flatDiscountVnd: vnd, discountPercent: z.number().int() });
const member = z.object({
  id: uuid,
  phone: z.string(),
  fullName: z.string().nullable(),
  email: z.string().nullable(),
  isMember: z.boolean(),
  joinedAt: date.nullable(),
  tier: tier.nullable().describe("From the points balance; null for a non-member."),
  points: z.number().int().describe("Balance without expired points."),
  completedOrders: z.number().int(),
  spending12MonthsVnd: vnd.describe(
    "Σ totalVnd of COMPLETED orders in the last 365 business days.",
  ),
  lastOrderAt: date.nullable(),
});
const loyaltyStatus = z.object({
  points: z.number().int(),
  tier,
  nextTier: z
    .object({ tier, minPoints: z.number().int(), pointsNeeded: z.number().int() })
    .nullable()
    .describe("null at VIP."),
  progressPercent: z.number().int().describe("0–100 through the current tier; 100 at VIP."),
  benefit,
});
const tierRow = z.object({
  tier,
  minPoints: z.number().int(),
  maxPoints: z.number().int().nullable(),
  flatDiscountVnd: vnd,
  discountPercent: z.number().int(),
});
const loyaltyEntry = z.object({
  id: uuid,
  type: z.enum(["EARN", "REVOKE", "REDEEM", "ADJUST"]),
  points: z.number().int().describe("Negative for REVOKE."),
  balanceAfter: z.number().int().describe("Running sum up to this entry; expiry not applied."),
  note: z.string(),
  expiresAt: date.nullable(),
  createdAt: date,
  order: z.object({ id: uuid, code: z.string(), totalVnd: vnd }).nullable(),
});

const customerAddress = z.object({
  id: uuid,
  label: z.string(),
  recipientName: z.string(),
  phone: z.string(),
  address: z.string(),
  isDefault: z.boolean(),
  createdAt: date,
  updatedAt: date,
});
const favorite = z.object({
  productId: uuid,
  code: z.string(),
  name: z.string(),
  imageUrl: z.string().nullable(),
  availability: z
    .enum(["AVAILABLE", "UNAVAILABLE_AT_BRANCH", "DISCONTINUED"])
    .describe("UNAVAILABLE_AT_BRANCH only when branchId is given and the product is locked there."),
  addedAt: date,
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
const memberOperation = operation.bind(undefined, "PM - Members");
const accountOperation = operation.bind(undefined, "PM - Customer account");
const accountWrite = (id: string, summary: string, options: Options = {}) =>
  accountOperation(id, summary, { browser: true, ...options });
const pathParam = (name: string) => ({
  name,
  in: "path",
  required: true,
  schema: { type: "string", format: "uuid" },
});
const memberWrite = (id: string, summary: string, options: Options = {}) =>
  memberOperation(id, summary, { browser: true, ...options });
const CUSTOMER = [
  { name: "customerId", in: "path", required: true, schema: { type: "string", format: "uuid" } },
];
const LOCK = "Send the lockVersion read last; 409 PM_VERSION_CONFLICT (details.current) otherwise.";

export const promotionOpenApi = {
  schemas: {
    Promotion: jsonSchema(promotion),
    PromotionRedemption: jsonSchema(redemption),
    AvailablePromotion: jsonSchema(available),
    Member: jsonSchema(member),
    MemberDetail: jsonSchema(member.extend({ loyalty: loyaltyStatus })),
    MemberLookup: jsonSchema(
      z.object({
        id: uuid,
        phone: z.string(),
        fullName: z.string().nullable(),
        tier,
        points: z.number().int(),
        benefit,
      }),
    ),
    MyLoyalty: jsonSchema(loyaltyStatus.extend({ tiers: z.array(tierRow), asOf: date })),
    LoyaltyTransaction: jsonSchema(loyaltyEntry),
    CustomerAddress: jsonSchema(customerAddress),
    FavoriteProduct: jsonSchema(favorite),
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
    "/api/v1/customers": {
      get: memberOperation("listMembers", "List members (M1)", {
        query: schemas.memberListQuerySchema,
        response: dataResponse(schemaRef("Member"), true),
        description:
          "members.read (ADMIN). Enrolled customers only. q matches phone, name or email. tier filters on the points balance (expired points excluded).",
      }),
      post: memberWrite("enrollMember", "Enrol a member at the store (M5)", {
        body: schemas.enrollMemberSchema,
        status: 201,
        response: dataResponse(schemaRef("Member")),
        description: [
          "members.enroll (ADMIN, BRANCH_MANAGER, POS_STAFF). consent must be true: the staff member confirms the customer agreed in person.",
          "Creates the customer (201), or enrols an existing non-member customer such as an online guest (200). 409 PM_ALREADY_MEMBER when the phone is already a member. Audited.",
        ].join("\n\n"),
      }),
    },
    "/api/v1/customers/lookup": {
      get: memberOperation("lookupMember", "Find a member by phone at the POS (M2)", {
        query: schemas.memberLookupQuerySchema,
        response: dataResponse(schemaRef("MemberLookup")),
        description:
          "members.lookup (ADMIN, BRANCH_MANAGER, POS_STAFF). 404 PM_MEMBER_NOT_FOUND for an unknown phone or a non-member. The cart discount still comes from POST /orders/quote.",
      }),
    },
    "/api/v1/customers/{customerId}": {
      get: memberOperation("getMember", "Get a member (M3)", {
        parameters: CUSTOMER,
        response: dataResponse(schemaRef("MemberDetail")),
        description: "members.read (ADMIN). 404 PM_MEMBER_NOT_FOUND for a non-member.",
      }),
    },
    "/api/v1/customers/{customerId}/loyalty-transactions": {
      get: memberOperation("listMemberLoyaltyTransactions", "Points history of a member (M4)", {
        parameters: CUSTOMER,
        query: schemas.loyaltyPageQuerySchema,
        response: dataResponse(schemaRef("LoyaltyTransaction"), true),
        description: "members.read (ADMIN). Newest first.",
      }),
    },
    "/api/v1/customers/me/addresses": {
      get: accountOperation("listMyAddresses", "My address book (A1)", {
        response: dataResponse({ type: "array", items: schemaRef("CustomerAddress") }),
        description:
          "Member, full session (403 PM_NOT_MEMBER / AUTH_FORBIDDEN otherwise). Default first.",
      }),
      post: accountWrite("addMyAddress", "Add an address (A2)", {
        body: schemas.createAddressSchema,
        status: 201,
        response: dataResponse(schemaRef("CustomerAddress")),
        description: `The first address, or isDefault=true, becomes the only default. At most 10 (422 PM_ADDRESS_LIMIT). Orders keep the address they were placed with.`,
      }),
    },
    "/api/v1/customers/me/addresses/{addressId}": {
      patch: accountWrite("updateMyAddress", "Edit an address or make it the default (A3)", {
        parameters: [pathParam("addressId")],
        body: schemas.updateAddressSchema,
        response: dataResponse(schemaRef("CustomerAddress")),
        description:
          "isDefault accepts only true. 404 PM_ADDRESS_NOT_FOUND for another member's address.",
      }),
      delete: accountWrite("deleteMyAddress", "Delete an address (A4)", {
        parameters: [pathParam("addressId")],
        status: 204,
        description: "Deleting the default makes the most recent remaining address the default.",
      }),
    },
    "/api/v1/customers/me/favorites": {
      get: accountOperation("listMyFavorites", "My favourite products (F1)", {
        query: schemas.favoritesQuerySchema,
        response: dataResponse({ type: "array", items: schemaRef("FavoriteProduct") }),
        description:
          "Member, full session. Saved chain-wide; pass branchId to see whether each product is sold at that branch. Newest first.",
      }),
    },
    "/api/v1/customers/me/favorites/{productId}": {
      put: accountWrite("addMyFavorite", "Add a favourite (F2)", {
        parameters: [pathParam("productId")],
        status: 204,
        description:
          "Idempotent. 404 PM_REFERENCE_NOT_FOUND for an unknown or draft product, 422 PM_PRODUCT_INACTIVE for a discontinued one, 422 PM_FAVORITE_LIMIT past 100.",
      }),
      delete: accountWrite("removeMyFavorite", "Remove a favourite (F3)", {
        parameters: [pathParam("productId")],
        status: 204,
        description: "Idempotent.",
      }),
    },
    "/api/v1/customers/me/loyalty": {
      get: memberOperation("getMyLoyalty", "My points and tier (M6)", {
        response: dataResponse(schemaRef("MyLoyalty")),
        description:
          "Customer session of a member; 403 PM_NOT_MEMBER before enrolment. tiers lists every tier from the lowest.",
      }),
    },
    "/api/v1/customers/me/loyalty/transactions": {
      get: memberOperation("listMyLoyaltyTransactions", "My points history (M7)", {
        query: schemas.loyaltyPageQuerySchema,
        response: dataResponse(schemaRef("LoyaltyTransaction"), true),
        description:
          "Customer session of a member; 403 PM_NOT_MEMBER before enrolment. Newest first.",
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
