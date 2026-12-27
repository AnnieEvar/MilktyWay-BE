import { z } from "zod";
import {
  dataResponse,
  jsonSchema,
  operation,
  schemaRef,
  type ApiSchema,
} from "../../../shared/http/openapi.js";
import {
  cancelReasons,
  orderStatuses,
  staffCancelReasons,
  type OrderStatus,
} from "../domain/order.js";
import * as schemas from "./order.schema.js";

// --- Response shapes (mirror application/views.ts and order-pricing.ts) -------------

const uuid = z.uuid();
const date = z.iso.datetime();
const vnd = z.number().int();
const status = z.enum(orderStatuses);
const channel = z.enum(["COUNTER", "TAKEAWAY", "ONLINE"]);
const paymentMethod = z.enum(["CASH", "CARD", "BANK_TRANSFER", "COD", "MOMO"]);
const orderPaymentStatus = z.enum(["UNPAID", "PAID", "VOIDED", "PARTIALLY_REFUNDED", "REFUNDED"]);
const tier = z.enum(["BRONZE", "SILVER", "GOLD", "VIP"]);
const actorType = z.enum(["STAFF", "CUSTOMER", "SYSTEM"]);
const requestStatus = z.enum(["PENDING", "APPROVED", "REJECTED"]);
const branchRef = z.object({ id: uuid, code: z.string(), name: z.string() });

const item = z.object({
  id: uuid,
  lineNo: z.number().int(),
  variantId: uuid,
  productId: uuid,
  productCode: z.string(),
  productName: z.string(),
  productType: z.enum(["DRINK", "COMBO", "FOOD"]),
  sku: z.string(),
  sizeCode: z.enum(["M", "L", "ONE"]),
  quantity: z.number().int(),
  options: z.array(
    z.object({
      optionValueId: uuid,
      optionGroupCode: z.string(),
      code: z.string(),
      name: z.string(),
      quantity: z.number().int(),
      unitPriceVnd: vnd,
      isDefaultApplied: z.boolean(),
    }),
  ),
  comboItems: z.array(
    z.object({ variantId: uuid, sku: z.string(), productName: z.string(), quantity: z.number() }),
  ),
  note: z.string(),
  basePriceVnd: vnd,
  unitPriceVnd: vnd,
  lineTotalVnd: vnd,
  discountVnd: vnd.describe(
    "Share of member, promotion and manual discounts allocated to this line (integer VND).",
  ),
});

const common = {
  id: uuid,
  code: z.string().describe("{branchCode}-{yyMMdd}-{seq:04}, e.g. CN01-261204-0012."),
  queueNumber: z.number().int(),
  branch: branchRef,
  channel,
  status,
  preparation: z.enum(["WAITING", "PREPARING", "READY"]).nullable(),
  delivery: z.enum(["PICKUP", "WAITING", "DELIVERING", "DELIVERED"]).nullable(),
  cancelReason: z.enum(cancelReasons).nullable(),
  cancelNote: z.string().nullable(),
  paymentMethod,
  paymentStatus: orderPaymentStatus,
  recipient: z
    .object({ name: z.string(), phone: z.string(), address: z.string() })
    .nullable()
    .describe("Online orders only."),
  note: z.string(),
  items: z.array(item),
  subtotalVnd: vnd,
  memberDiscountVnd: vnd,
  promotionDiscountVnd: vnd.describe("Sum of the applied promotion codes (module PM)."),
  manualDiscountVnd: vnd,
  manualDiscountReason: z.string().nullable(),
  promotions: z.array(
    z.object({
      code: z.string(),
      name: z.string(),
      discountType: z.enum(["PERCENT", "FIXED", "BUY_X_GET_Y"]),
      discountVnd: vnd,
      status: z.enum(["APPLIED", "RELEASED"]).describe("RELEASED once the order is cancelled."),
    }),
  ),
  shippingFeeVnd: vnd,
  totalVnd: vnd,
  createdAt: date,
  confirmedAt: date.nullable(),
  readyAt: date.nullable(),
  completedAt: date.nullable(),
  cancelledAt: date.nullable(),
  confirmDueAt: date.nullable(),
  paymentDueAt: date.nullable(),
};
const timelineEvent = {
  fromStatus: status.nullable(),
  toStatus: status,
  actorType,
  reason: z.string().nullable(),
  note: z.string(),
  at: date,
};

const staffOrder = z.object({
  ...common,
  customer: z
    .object({
      id: uuid.nullable(),
      name: z.string().nullable(),
      phone: z.string().nullable(),
      tier: tier.nullable(),
    })
    .nullable(),
  payments: z.array(
    z.object({
      id: uuid,
      method: paymentMethod,
      status: z.enum(["PENDING", "SUCCEEDED", "FAILED", "CANCELLED", "VOIDED"]),
      amountVnd: vnd,
      tenderedVnd: vnd.nullable(),
      changeVnd: vnd.nullable(),
      shiftId: uuid.nullable(),
      createdAt: date,
      completedAt: date.nullable(),
      voidedAt: date.nullable(),
    }),
  ),
  pendingCancelRequest: z.object({ id: uuid, reason: z.string(), createdAt: date }).nullable(),
  timeline: z.array(z.object({ ...timelineEvent, actorId: uuid.nullable() })),
  terminalId: uuid.nullable(),
  shiftId: uuid.nullable(),
  createdById: uuid.nullable(),
});

const customerOrder = z.object({
  ...common,
  customer: z.object({ tier }).nullable(),
  payments: z.array(
    z.object({
      method: paymentMethod,
      status: z.enum(["PENDING", "SUCCEEDED", "FAILED", "CANCELLED", "VOIDED"]),
      amountVnd: vnd,
      createdAt: date,
      completedAt: date.nullable(),
    }),
  ),
  cancelRequest: z
    .object({
      id: uuid,
      status: requestStatus,
      reason: z.string(),
      reviewNote: z.string().nullable(),
      createdAt: date,
      reviewedAt: date.nullable(),
    })
    .nullable()
    .describe("Latest cancel request of the order."),
  canRequestCancel: z.boolean(),
  timeline: z.array(z.object(timelineEvent)),
});

const staffSummary = z.object({
  id: uuid,
  code: z.string(),
  queueNumber: z.number().int(),
  branch: branchRef,
  channel,
  status,
  preparation: common.preparation,
  delivery: common.delivery,
  paymentMethod,
  paymentStatus: orderPaymentStatus,
  customerName: z.string().nullable(),
  customerPhone: z.string().nullable(),
  recipientName: z.string().nullable(),
  totalVnd: vnd,
  promotionDiscountVnd: vnd,
  shiftId: uuid.nullable().describe("Cash shift of a POS order; null for online orders."),
  itemCount: z.number().int(),
  hasPendingCancelRequest: z.boolean(),
  createdAt: date,
});

const customerSummary = z.object({
  id: uuid,
  code: z.string(),
  branch: branchRef,
  status,
  paymentMethod,
  paymentStatus: orderPaymentStatus,
  totalVnd: vnd,
  itemCount: z.number().int(),
  firstItemName: z.string().nullable(),
  createdAt: date,
  hasPendingCancelRequest: z.boolean(),
});

const kitchenCard = z.object({
  id: uuid,
  code: z.string(),
  queueNumber: z.number().int(),
  channel,
  status: z.enum(["CONFIRMED", "PREPARING", "READY"]),
  confirmedAt: date.nullable(),
  waitingMinutes: z.number().int(),
  note: z.string(),
  items: z.array(
    z.object({
      id: uuid,
      productName: z.string(),
      sizeCode: z.enum(["M", "L", "ONE"]),
      quantity: z.number().int(),
      optionSummary: z.string().describe('e.g. "50% · Vừa đá · Trân châu đen".'),
      note: z.string(),
      variantId: uuid,
      options: z.array(z.object({ optionValueId: uuid, quantity: z.number().int() })),
      recipe: z
        .object({
          perCup: z.array(
            z.object({
              inventoryItemId: uuid,
              code: z.string(),
              name: z.string(),
              kind: z
                .enum(["RAW", "PREPARED", "PACKAGING"])
                .describe("RAW = F0 (used as bought), PREPARED = F1 (made in store)."),
              unitCode: z.string(),
              quantity: z
                .string()
                .describe('One serving, sugar/ice factors and toppings applied, e.g. "37.500".'),
            }),
          ),
          steps: z.array(z.string()),
          complete: z
            .boolean()
            .describe("false when the drink or a topping has no APPROVED recipe."),
        })
        .describe("Measuring guide for ONE cup; multiply by the number of cups being made."),
    }),
  ),
});

const counts = z.object({
  PENDING_CONFIRMATION: z.number().int(),
  CONFIRMED: z.number().int(),
  PREPARING: z.number().int(),
  READY: z.number().int(),
  DELIVERING: z.number().int(),
  pendingCancelRequests: z.number().int(),
});

const cancelRequest = z.object({
  id: uuid,
  order: z.object({ id: uuid, code: z.string(), status, totalVnd: vnd }),
  reason: z.string(),
  status: requestStatus,
  createdAt: date,
  reviewedById: uuid.nullable(),
  reviewedAt: date.nullable(),
  reviewNote: z.string().nullable(),
});

/** Quote lines are the catalog's priced lines (CA PriceQuote.lines). */
const invoice = z.object({
  id: uuid,
  code: z.string().describe("HD-{branch code}-{000001}, numbered per branch."),
  orderId: uuid,
  orderCode: z.string(),
  branch: branchRef.extend({ address: z.string(), phone: z.string().nullable() }),
  issuedAt: date,
  issuedBy: z.object({ id: uuid, fullName: z.string() }),
  buyer: z.object({
    name: z.string().nullable(),
    taxCode: z.string().nullable(),
    address: z.string().nullable(),
    email: z.string().nullable(),
  }),
  customer: z.object({
    name: z.string().nullable(),
    phone: z.string().nullable(),
    tier: tier.nullable(),
  }),
  subtotalVnd: vnd,
  discountVnd: vnd.describe("Member + promotion + manual discounts, as at issue."),
  shippingFeeVnd: vnd,
  totalVnd: vnd,
  refundedVnd: vnd.describe("Live: refunds of the order's payments (PA)."),
  netTotalVnd: vnd,
  paymentStatus: orderPaymentStatus,
});

const draftActor = z.object({ id: uuid, fullName: z.string() });
const posDraft = z.object({
  id: uuid,
  code: z.string().describe("GH-{branch}-{0001}, numbered per branch."),
  branch: branchRef,
  terminal: z.object({ id: uuid, code: z.string() }),
  shiftId: uuid.nullable(),
  channel: z.enum(["COUNTER", "TAKEAWAY"]),
  label: z.string(),
  customerPhone: z.string().nullable(),
  promotionCodes: z.array(z.string()),
  note: z.string(),
  lines: z.array(
    z.object({
      variantId: uuid,
      quantity: z.number().int(),
      options: z.array(z.object({ optionValueId: uuid, quantity: z.number().int().optional() })),
      note: z.string(),
      display: z
        .object({
          productName: z.string(),
          sku: z.string(),
          sizeCode: z.string(),
          options: z.array(
            z.object({ optionValueId: uuid, name: z.string(), quantity: z.number().int() }),
          ),
        })
        .nullable()
        .describe("Names quoted when the cart was saved; null when the line did not quote."),
    }),
  ),
  lineCount: z.number().int(),
  cupCount: z.number().int(),
  subtotalVnd: vnd.nullable(),
  status: z.enum(["HELD", "CLAIMED", "CONVERTED", "DISCARDED"]),
  heldBy: draftActor,
  heldAt: date,
  claimedBy: draftActor.nullable(),
  claimedTerminalId: uuid.nullable(),
  claimExpiresAt: date.nullable(),
  convertedOrderId: uuid.nullable(),
  convertedAt: date.nullable(),
  discardedAt: date.nullable(),
  discardReason: z.string().nullable(),
  lockVersion: z.number().int(),
  createdAt: date,
  updatedAt: date,
});

const complaintCategory = z.enum([
  "PRODUCT_QUALITY",
  "WRONG_ITEM",
  "MISSING_ITEM",
  "DELIVERY",
  "SERVICE",
  "PAYMENT",
  "OTHER",
]);
const customerComplaint = z.object({
  id: uuid,
  order: z.object({ id: uuid, code: z.string() }),
  branch: branchRef,
  category: complaintCategory,
  content: z.string(),
  status: z.enum(["OPEN", "RESOLVED", "REJECTED"]),
  response: z.string().nullable().describe("The branch's answer once handled."),
  respondedAt: date.nullable(),
  createdAt: date,
});
const staffComplaint = customerComplaint.extend({
  order: z.object({ id: uuid, code: z.string(), status }),
  customer: z.object({ name: z.string().nullable(), phone: z.string() }),
  respondedBy: z.object({ id: uuid, fullName: z.string() }).nullable(),
  lockVersion: z.number().int(),
  updatedAt: date,
});

const orderQuote: ApiSchema = (() => {
  const schema = jsonSchema(
    z.object({
      branchId: uuid,
      channel,
      pricedAt: date,
      isValid: z.boolean(),
      lines: z.array(z.unknown()),
      member: z
        .object({ customerId: uuid, name: z.string().nullable(), tier, points: z.number().int() })
        .nullable(),
      subtotalVnd: vnd,
      memberDiscountVnd: vnd,
      memberDiscountSuppressed: z
        .boolean()
        .describe("A member's tier discount was switched off by an applied promotion code."),
      promotionDiscountVnd: vnd,
      manualDiscountVnd: vnd,
      manualDiscountReason: z.string().nullable(),
      promotions: z
        .array(
          z.object({
            code: z.string(),
            promotionId: uuid.nullable(),
            name: z.string().nullable(),
            result: z.enum(["APPLIED", "NOT_SELECTED", "REJECTED"]),
            discountVnd: vnd,
            eligibleSubtotalVnd: vnd,
            reason: z.object({ code: z.string(), message: z.string() }).nullable(),
          }),
        )
        .describe("One entry per normalised promotion code, request order."),
      shippingFeeVnd: vnd,
      totalVnd: vnd,
    }),
  ) as { properties: Record<string, unknown> };
  schema.properties.lines = { $ref: "#/components/schemas/PriceQuote/properties/lines" };
  return schema;
})();

// --- Operation helpers ----------------------------------------------------------

const pathId = (name: string): ApiSchema => ({
  name,
  in: "path",
  required: true,
  schema: { type: "string", format: "uuid" },
});
const IDEMPOTENCY_KEY: ApiSchema = {
  name: "Idempotency-Key",
  in: "header",
  required: true,
  description: "One UUID per click on “place order”, reused on every retry of that click.",
  schema: { type: "string", format: "uuid" },
};
const data = (name: string) => dataResponse(schemaRef(name));
const page = (name: string) => dataResponse(schemaRef(name), true);

const orderOperation = operation.bind(undefined, "OR - Orders");
type Options = NonNullable<Parameters<typeof operation>[3]>;
/** Write: Bearer, X-Requested-With and an allowlisted Origin. */
const write = (id: string, summary: string, options: Options = {}) =>
  orderOperation(id, summary, { browser: true, ...options });
/** Public route that also accepts an optional customer or staff token. */
const optionalAuth = [{}, { bearerAuth: [] }];
const complaintOperation = operation.bind(undefined, "OR - Complaints");
const draftOperation = operation.bind(undefined, "OR - POS drafts");
const draftWrite = (id: string, summary: string, options: Options = {}) =>
  draftOperation(id, summary, { browser: true, ...options });
const complaintWrite = (id: string, summary: string, options: Options = {}) =>
  complaintOperation(id, summary, { browser: true, ...options });

const ORDER = [pathId("orderId")];
const REQUEST = [pathId("requestId")];
const expected = (from: OrderStatus) => `expectedStatus must equal the current status (${from}).`;

export const orderOpenApi = {
  schemas: {
    OrderQuote: orderQuote,
    Order: jsonSchema(staffOrder),
    CustomerOrder: jsonSchema(customerOrder),
    OrderSummary: jsonSchema(staffSummary),
    CustomerOrderSummary: jsonSchema(customerSummary),
    KitchenCard: jsonSchema(kitchenCard),
    OrderCounts: jsonSchema(counts),
    OrderCancelRequest: jsonSchema(cancelRequest),
    Invoice: jsonSchema(invoice),
    InvoiceDetail: jsonSchema(invoice.extend({ order: staffOrder })),
    PosDraft: jsonSchema(posDraft),
    CustomerComplaint: jsonSchema(customerComplaint),
    Complaint: jsonSchema(staffComplaint),
  },
  paths: {
    // --- Public / customer (Q1, C1–C4) ---------------------------------------------
    "/api/v1/orders/quote": {
      post: orderOperation("quoteOrder", "Quote an order (Q1)", {
        public: true,
        security: optionalAuth,
        body: schemas.quoteSchema,
        response: data("OrderQuote"),
        description: [
          "Prices the lines with the catalog, then applies the member discount (BRONZE −2.000, SILVER −5.000, GOLD −5%, VIP −10%) and, for ONLINE, the delivery fee (15.000, free from 150.000). VAT included.",
          "promotionCodes (≤ 5, module PM) are checked and applied after the member discount; each code comes back in promotions[] as APPLIED, NOT_SELECTED (not stackable) or REJECTED with a reason. Rejected codes never fail the quote, but S1/C1 answer 422 PM_PROMOTION_REJECTED.",
          "A logged-in customer gets their own tier on ONLINE quotes. customerPhone (member lookup at the counter) is for POS staff only: 403 otherwise.",
          "M01 manualDiscount = { amountVnd, reason } is staff-only for COUNTER/TAKEAWAY and needs orders.manualDiscount in the branch. Sales settings must enable it and set both limits. It is allocated after member/promotion discounts, excludes shipping, and is revalidated when the POS sale is committed.",
          "Problems are reported per line (isValid=false). Rate limited (120/min/IP).",
        ].join("\n\n"),
      }),
    },
    "/api/v1/orders": {
      post: orderOperation("createOnlineOrder", "Place an online order (C1)", {
        public: true,
        browser: true,
        security: optionalAuth,
        parameters: [IDEMPOTENCY_KEY],
        body: schemas.onlineOrderSchema,
        status: 201,
        response: dataResponse(
          jsonSchema(customerOrder.extend({ paymentAccessToken: z.string() })),
        ),
        description: [
          "Guest or logged-in customer (staff tokens: 403). COD starts PENDING_CONFIRMATION; BANK_TRANSFER/MOMO (simulated) start AWAITING_PAYMENT when PAYMENT_MOCK_ENABLED=true. Creation/replay includes paymentAccessToken for guest payment access. After successful payment, the confirmation timer begins.",
          "Replaying the same key and body returns the existing order with 200; the same key with another body is 409 OR_IDEMPOTENCY_CONFLICT.",
          "Errors: 400 OR_IDEMPOTENCY_KEY_REQUIRED, 409 OR_BRANCH_NOT_ACCEPTING_ONLINE, 409 OR_BRANCH_BUSY, 409 OR_TOTAL_CHANGED (details.quote), 422 OR_LINES_INVALID (details.lines), 422 OR_PAYMENT_METHOD_INVALID (prepaid simulation disabled). Rate limited (30/min/IP).",
        ].join("\n\n"),
      }),
      get: orderOperation("listOrders", "List orders (S2)", {
        query: schemas.orderListQuerySchema,
        response: page("OrderSummary"),
        description:
          "orders.read. ADMIN sees every branch; others only their assigned branches (403 for another branchId). status accepts a comma-separated list; from/to are Vietnam business dates; q searches code, name and phone.\n\nM04: staff with reports.read also get meta.summary over the whole filter (every page) for its COMPLETED orders: completedOrderCount, grossSalesVnd, discountVnd, refundedVnd, netSalesVnd (= gross − discount − refunds, shipping excluded), cogsVnd (real cost where stock was issued at completion, cogsPercent of the rest), actualCogsVnd, grossProfitVnd (= net − COGS; a gross profit, operating expenses are not included). basis = COMPLETED.",
      }),
    },
    "/api/v1/customers/me/orders": {
      get: orderOperation("listMyOrders", "List my orders (C2)", {
        query: schemas.customerOrdersQuerySchema,
        response: {
          type: "object",
          required: ["data", "meta"],
          properties: {
            data: { type: "array", items: schemaRef("CustomerOrderSummary") },
            meta: {
              allOf: [
                schemaRef("Pagination"),
                {
                  type: "object",
                  properties: {
                    counts: {
                      type: "object",
                      properties: {
                        ACTIVE: { type: "integer" },
                        COMPLETED: { type: "integer" },
                        CANCELLED: { type: "integer" },
                      },
                    },
                  },
                },
              ],
            },
          },
        },
        description:
          "Customer session (OTP). Includes orders of the customer and guest orders delivered to the same phone.",
      }),
    },
    "/api/v1/customers/me/orders/{orderId}": {
      get: orderOperation("getMyOrder", "Get one of my orders (C3)", {
        parameters: ORDER,
        response: data("CustomerOrder"),
        description: "404 for an order of someone else. No staff, terminal or shift identifiers.",
      }),
    },
    "/api/v1/customers/me/orders/{orderId}/cancel-requests": {
      post: write("requestOrderCancel", "Ask to cancel one of my orders (C4)", {
        parameters: ORDER,
        body: schemas.cancelRequestSchema,
        status: 201,
        response: data("CustomerOrder"),
        description:
          "Only while PENDING_CONFIRMATION or CONFIRMED (409 OR_CANCEL_NOT_ALLOWED), one pending request at a time (409 OR_CANCEL_REQUEST_PENDING). Allowed again after a rejection.",
      }),
    },

    // --- Staff (S1–S12) --------------------------------------------------------------
    "/api/v1/pos/orders": {
      post: write("createPosOrder", "Sell at the counter (S1)", {
        parameters: [IDEMPOTENCY_KEY],
        body: schemas.posOrderSchema,
        status: 201,
        response: data("Order"),
        description: [
          "orders.pos at an assigned terminal, or the current terminal of an assigned branch (409 OR_TERMINAL_MISMATCH otherwise). Send expectedShiftId from terminal status: a replaced, closed or pending-handover shift returns 409 OR_SHIFT_NOT_OPEN. Same-actor/body/key replay returns the original order even after a shift change. By default the order starts CONFIRMED and PAID. With payment.defer=true it starts AWAITING_PAYMENT/UNPAID; use PA to create and confirm a payment session before kitchen preparation.",
          "CASH needs tenderedVnd ≥ total (422 OR_PAYMENT_INSUFFICIENT); changeVnd is returned. Same idempotency rules as C1.",
          "manualDiscount = { amountVnd, reason } additionally needs orders.manualDiscount and an enabled Sales policy. The server rechecks both percentage/fixed caps inside the sale transaction, allocates the discount to lines, snapshots the reason and writes an audit entry. It is disabled by default.",
          "M01: draft = { id, lockVersion } sells a held cart: in the same transaction the cart becomes CONVERTED and points to the order. Only whoever holds the claim (POS-05), or the holder of a cart nobody resumed, may sell it (409 OR_DRAFT_CLAIMED, OR_DRAFT_CLOSED, OR_VERSION_CONFLICT; no order is created then). The lines of this body are what is sold. A retry with the same Idempotency-Key returns the same order.",
          "POS-TERM-04: send expectedShiftId = the open shift the cashier confirmed. The shift row is locked for the sale, so a close or handover cannot interleave. 409 OR_SHIFT_NOT_OPEN with details { currentShiftId, handoverPending } when the terminal has no open shift, its shift waits for a handover (always refused, with or without expectedShiftId) or its open shift is not expectedShiftId; nothing is written then (order, payment, redemption, held cart). A retry with the same Idempotency-Key and body returns the order already created, even after the shift changed.",
        ].join("\n\n"),
      }),
    },
    "/api/v1/pos/drafts": {
      get: draftOperation("listPosDrafts", "List held carts (POS-02)", {
        query: schemas.draftListQuerySchema,
        response: page("PosDraft"),
        description:
          "orders.pos or orders.read in the caller's branches. status ACTIVE (default) = HELD + CLAIMED; a CLAIMED cart whose claim expired reads as HELD. q matches the code, label, phone or a product name. meta.total feeds the POS badge; each item has cupCount and subtotalVnd.",
      }),
      post: draftWrite("holdPosDraft", "Hold the current cart (POS-01)", {
        parameters: [{ ...IDEMPOTENCY_KEY, required: false }],
        body: schemas.createDraftSchema,
        status: 201,
        response: data("PosDraft"),
        description:
          "orders.pos at an assigned, active terminal (the open shift is recorded if there is one). Nothing is sold: no revenue, stock, points or kitchen ticket. The cart is quoted to store product names and a subtotal (null when a line does not quote), but holding never fails on prices. With an Idempotency-Key a retry returns the same cart (200).",
      }),
    },
    "/api/v1/pos/drafts/{draftId}": {
      get: draftOperation("getPosDraft", "Get a held cart (POS-03)", {
        parameters: [pathId("draftId")],
        response: data("PosDraft"),
        description: "orders.pos or orders.read in scope; another branch reads as 404.",
      }),
      patch: draftWrite("updatePosDraft", "Edit and hold again (POS-04)", {
        parameters: [pathId("draftId")],
        body: schemas.updateDraftSchema,
        response: data("PosDraft"),
        description:
          "orders.pos. A HELD cart by its holder, a CLAIMED one by whoever resumed it (409 OR_DRAFT_NOT_OWNER / OR_DRAFT_CLAIMED). Omitted fields keep their value; promotionCodes: [] removes every code, an omitted promotionCodes keeps them. Saving holds it again under the editor and releases the claim. 409 OR_VERSION_CONFLICT (details.current), OR_DRAFT_CLOSED.",
      }),
    },
    "/api/v1/pos/drafts/{draftId}/resume": {
      post: draftWrite("resumePosDraft", "Take a held cart to a counter (POS-05)", {
        parameters: [pathId("draftId")],
        body: schemas.resumeDraftSchema,
        response: dataResponse({
          type: "object",
          properties: { draft: schemaRef("PosDraft"), quote: schemaRef("OrderQuote") },
        }),
        description:
          "orders.pos at a counter of the same branch. Atomically claims the cart for 15 minutes (claimExpiresAt) and returns it with a fresh quote (prices, menu locks, promotions, line errors). 409 OR_DRAFT_CLAIMED with details.claimedBy / claimExpiresAt when another staff member holds the claim; OR_VERSION_CONFLICT; OR_DRAFT_CLOSED. Nothing is overwritten on failure.",
      }),
    },
    "/api/v1/pos/drafts/{draftId}/discard": {
      post: draftWrite("discardPosDraft", "Discard a held cart (POS-06)", {
        parameters: [pathId("draftId")],
        body: schemas.discardDraftSchema,
        response: data("PosDraft"),
        description:
          "The holder, whoever resumed it, or a branch manager. A sold cart cannot be discarded (409 OR_DRAFT_CONVERTED). Audited with the reason.",
      }),
    },
    "/api/v1/orders/counts": {
      get: orderOperation("countOrders", "Count orders by status (S9)", {
        query: schemas.branchQuerySchema,
        response: data("OrderCounts"),
        description: "orders.read. Badge for pending online orders; poll every 15 seconds.",
      }),
    },
    "/api/v1/orders/{idOrCode}": {
      get: orderOperation("getOrder", "Get an order by id or code (S3)", {
        parameters: [{ name: "idOrCode", in: "path", required: true, schema: { type: "string" } }],
        response: data("Order"),
        description: "orders.read. 404 outside the caller's branches.",
      }),
    },
    "/api/v1/orders/{orderId}/accept": {
      post: write("acceptOrder", "Accept an online order (S4)", {
        parameters: ORDER,
        body: schemas.acceptSchema,
        response: data("Order"),
        description: `orders.online (POS staff). ${expected("PENDING_CONFIRMATION")} 409 OR_STATUS_CHANGED, 409 OR_CONFIRMATION_EXPIRED after confirmDueAt.`,
      }),
    },
    "/api/v1/orders/{orderId}/reject": {
      post: write("rejectOrder", "Reject an online order (S5)", {
        parameters: ORDER,
        body: schemas.rejectSchema,
        response: data("Order"),
        description: `orders.online. ${expected("PENDING_CONFIRMATION")} The order becomes CANCELLED with STORE_REJECTED; audited.`,
      }),
    },
    "/api/v1/orders/{orderId}/progress": {
      post: write("progressOrder", "Move an order through the kitchen and delivery (S6)", {
        parameters: ORDER,
        body: schemas.progressSchema,
        response: data("Order"),
        description: [
          "orders.kitchen. START: CONFIRMED→PREPARING; READY: PREPARING→READY; COMPLETE: READY→COMPLETED (counter/takeaway) or DELIVERING→COMPLETED (online); DISPATCH: READY→DELIVERING (online).",
          "Completing a COD order records the cash payment in a cash shift of the order's branch: `shiftId` when given, else the open shift of the actor's own terminal, else the branch's only open shift. A completed, paid order of a member earns floor(total/10.000) points once.",
          "COMPLETE also issues the ingredients of the approved recipes from the branch warehouses, FEFO (OR-3). Missing stock never blocks: it opens an URGENT inventory shortage. The real cost of goods is stored when every ingredient was issued.",
          "409 OR_STATUS_CHANGED, 409 OR_INVALID_TRANSITION. COD completion: 409 OR_SHIFT_NOT_OPEN (no open shift at the branch, or `shiftId` is not one), 409 OR_SHIFT_REQUIRED (several open shifts; `details.shifts` lists `{ id, terminalCode }`).",
        ].join("\n\n"),
      }),
    },
    "/api/v1/orders/{orderId}/cancel": {
      post: write("cancelOrder", "Cancel an order (S7)", {
        parameters: ORDER,
        body: schemas.cancelSchema,
        response: data("Order"),
        description: [
          `orders.cancel. reason: ${staffCancelReasons.join(", ")}.`,
          "POS staff: CONFIRMED only, or DELIVERING with DELIVERY_FAILED. Branch manager: any status before completion. Otherwise 403 OR_CANCEL_FORBIDDEN.",
          "A paid order is voided while its payment's shift is open (paymentStatus VOIDED, audit ORDER_PAYMENT_VOIDED); once the shift is closed: 409 OR_REFUND_REQUIRED. A pending customer request is closed.",
        ].join("\n\n"),
      }),
    },
    "/api/v1/kitchen/queue": {
      get: orderOperation("getKitchenQueue", "Kitchen queue of a branch (S8)", {
        query: schemas.branchQuerySchema,
        response: {
          type: "object",
          required: ["data", "meta"],
          properties: {
            data: { type: "array", items: schemaRef("KitchenCard") },
            meta: {
              type: "object",
              properties: { generatedAt: { type: "string", format: "date-time" } },
            },
          },
        },
        description:
          "orders.kitchen. CONFIRMED, PREPARING and READY orders, oldest confirmation first; one card per order. branchId is required when the caller has several branches. Poll every 15 seconds.",
      }),
    },
    "/api/v1/order-cancel-requests": {
      get: orderOperation("listOrderCancelRequests", "List customer cancel requests (S10)", {
        query: schemas.cancelRequestListQuerySchema,
        response: page("OrderCancelRequest"),
        description: "orders.cancel, scoped to the caller's branches. Oldest first.",
      }),
    },
    "/api/v1/order-cancel-requests/{requestId}/approve": {
      post: write("approveOrderCancelRequest", "Approve a cancel request (S11)", {
        parameters: REQUEST,
        body: schemas.approveCancelRequestSchema,
        response: data("Order"),
        description:
          "orders.cancel. The order becomes CANCELLED with CUSTOMER_REQUEST (payments as in S7). 409 OR_CANCEL_NOT_ALLOWED once preparation started; 409 OR_INVALID_STATE if the request is no longer PENDING.",
      }),
    },
    "/api/v1/orders/{orderId}/invoice": {
      post: write("issueInvoice", "Issue the invoice of a paid order (I1)", {
        parameters: ORDER,
        body: schemas.issueInvoiceSchema,
        status: 201,
        response: data("Invoice"),
        description: [
          "invoices.issue (ADMIN, BRANCH_MANAGER, POS_STAFF in scope). One invoice per order: a second call returns the same invoice with 200 and ignores the body.",
          "The order must not be CANCELLED and its payment must be PAID, PARTIALLY_REFUNDED or REFUNDED (409 OR_NOT_INVOICEABLE). buyer is optional (VAT invoice details); taxCode has 10 or 13 digits. Amounts are a snapshot of the order; no VAT is computed.",
        ].join("\n\n"),
      }),
      get: orderOperation("getOrderInvoice", "The invoice of an order (I4)", {
        parameters: ORDER,
        response: data("Invoice"),
        description: "orders.read in scope. 404 when the order has no invoice yet.",
      }),
    },
    "/api/v1/customers/me/complaints": {
      get: complaintOperation("listMyComplaints", "My complaints (K2)", {
        query: schemas.complaintPageSchema,
        response: page("CustomerComplaint"),
        description: "Full customer session (an order-lookup session gets 403). Newest first.",
      }),
      post: complaintWrite("createComplaint", "Complain about an order (K1)", {
        body: schemas.createComplaintSchema,
        status: 201,
        response: data("CustomerComplaint"),
        description:
          "The order must be the customer's (404 otherwise) and COMPLETED or CANCELLED (409 OR_COMPLAINT_NOT_ALLOWED). One OPEN complaint per order (409 OR_COMPLAINT_OPEN). A cancel request is not a complaint.",
      }),
    },
    "/api/v1/customers/me/complaints/{complaintId}": {
      get: complaintOperation("getMyComplaint", "One of my complaints (K3)", {
        parameters: [pathId("complaintId")],
        response: data("CustomerComplaint"),
        description: "404 for another customer's complaint.",
      }),
    },
    "/api/v1/complaints": {
      get: complaintOperation("listComplaints", "Complaints of my branches (K4)", {
        query: schemas.complaintListQuerySchema,
        response: page("Complaint"),
        description:
          "complaints.handle (ADMIN, BRANCH_MANAGER). Branch managers see their branches only.",
      }),
    },
    "/api/v1/complaints/{complaintId}": {
      get: complaintOperation("getComplaint", "Get a complaint (K5)", {
        parameters: [pathId("complaintId")],
        response: data("Complaint"),
        description: "complaints.handle in scope (another branch reads as 404).",
      }),
    },
    "/api/v1/complaints/{complaintId}/respond": {
      post: complaintWrite("respondComplaint", "Answer a complaint (K6)", {
        parameters: [pathId("complaintId")],
        body: schemas.respondComplaintSchema,
        response: data("Complaint"),
        description:
          "complaints.handle in scope. OPEN → RESOLVED or REJECTED with a response the customer sees; final. 409 OR_COMPLAINT_CLOSED, 409 OR_VERSION_CONFLICT (details.current).",
      }),
    },
    "/api/v1/invoices": {
      get: orderOperation("listInvoices", "List invoices (I2)", {
        query: schemas.invoiceListQuerySchema,
        response: page("Invoice"),
        description:
          "orders.read; branch staff see their branches. from/to are Vietnam dates of issue. q matches the invoice or order code, buyer name or phone. Newest first.",
      }),
    },
    "/api/v1/invoices/{invoiceId}": {
      get: orderOperation("getInvoice", "Get an invoice with its order, for printing (I3)", {
        parameters: [
          {
            name: "invoiceId",
            in: "path",
            required: true,
            description: "Invoice id or code (HD-…).",
            schema: { type: "string" },
          },
        ],
        response: data("InvoiceDetail"),
        description:
          "orders.read in scope. Includes the full order (lines, options, payments, timeline) for the K80/K57 bill.",
      }),
    },
    "/api/v1/order-cancel-requests/{requestId}/reject": {
      post: write("rejectOrderCancelRequest", "Reject a cancel request (S12)", {
        parameters: REQUEST,
        body: schemas.rejectCancelRequestSchema,
        response: data("Order"),
        description: "orders.cancel. The order is unchanged; the customer may ask again.",
      }),
    },
  },
};
