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
    "Share of the member discount and of the promotion codes allocated to this line (BR-07, BR-P14).",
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
  promotions: z.array(
    z.object({
      code: z.string(),
      name: z.string(),
      discountType: z.enum(["PERCENT", "FIXED", "BUY_X_GET_Y"]),
      discountVnd: vnd,
      status: z.enum(["APPLIED", "RELEASED"]).describe("RELEASED once the order is cancelled."),
    }),
  ),
  manualDiscountVnd: vnd.describe(
    "M01: manual POS discount, after member and promotion discounts.",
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
  manualDiscount: z
    .object({
      percent: z.number().int().nullable(),
      reason: z.string().nullable(),
      byId: uuid.nullable(),
    })
    .nullable()
    .describe("M01: who gave the manual discount, how much and why."),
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
  discountVnd: vnd.describe("Member + promotion discounts, as at issue."),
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

// --- RET-01..06 ---------------------------------------------------------------
const actor = z.object({ id: uuid, name: z.string() });
const stockLine = z.object({ lotId: uuid, quantity: z.string() });
const salesReturn = z.object({
  id: uuid,
  code: z.string().describe("TR-{branch}-{0001}"),
  order: z.object({ id: uuid, code: z.string() }),
  branch: z.object({ id: uuid, code: z.string(), name: z.string() }),
  status: z.enum(["PENDING", "APPROVED", "REJECTED", "COMPLETED"]),
  mode: z.enum(["REFUND", "EXCHANGE"]),
  reason: z.string(),
  refundVnd: vnd.describe("Sum of the line amounts, refunded on completion."),
  refundPlan: z
    .array(
      z.object({
        paymentId: uuid,
        method: z.string(),
        amountVnd: vnd,
        refundedVnd: vnd,
        refundIds: z.array(uuid),
        status: z.enum(["PENDING", "REFUNDED"]),
      }),
    )
    .describe(
      "Reserved on approval: other refunds of these payments only use what is left. Each part shows what was already refunded for this return (refunds carry the return as reference), so a lost response can be reconciled without payments.read.",
    ),
  refundedVnd: vnd,
  pendingRefundVnd: vnd.describe("APPROVED: what completion still has to refund."),
  lines: z.array(
    z.object({
      id: uuid,
      orderItemId: uuid,
      lineNo: z.number().int(),
      productName: z.string(),
      sku: z.string(),
      orderedQuantity: z.number().int(),
      quantity: z.number().int(),
      amountVnd: vnd,
      disposition: z.enum(["DISCARD", "NO_RESTOCK", "RESTOCK"]),
      stockItems: z.array(stockLine),
    }),
  ),
  replacementLines: z
    .array(
      z.object({
        variantId: uuid,
        sku: z.string(),
        productName: z.string(),
        quantity: z.number().int(),
        options: z.array(
          z.object({
            optionValueId: uuid,
            code: z.string(),
            quantity: z.number().int(),
            isDefaultApplied: z.boolean(),
          }),
        ),
        unitPriceVnd: vnd,
        lineTotalVnd: vnd,
        note: z
          .string()
          .nullable()
          .optional()
          .describe("replacementLines[].note as sent; not matched."),
      }),
    )
    .describe(
      "EXCHANGE: the replacement as priced, defaults included; the replacement sale must match it.",
    ),
  replacementSubtotalVnd: vnd.nullable(),
  replacementTotalVnd: vnd.nullable(),
  differenceVnd: z
    .number()
    .int()
    .nullable()
    .describe("EXCHANGE: replacement total − refund; > 0 the customer pays, < 0 the store pays."),
  replacementOrder: z.object({ id: uuid, code: z.string() }).nullable(),
  requestedBy: actor,
  decidedBy: actor.nullable(),
  decidedAt: date.nullable(),
  decisionNote: z.string().nullable(),
  completedBy: actor.nullable(),
  completedAt: date.nullable(),
  refunds: z.array(z.object({ id: uuid, paymentId: uuid, amountVnd: vnd, createdAt: date })),
  history: z.array(
    z.object({
      action: z.enum(["CREATED", "APPROVED", "REJECTED", "COMPLETED"]),
      by: actor.nullable(),
      at: date,
      note: z.string().nullable(),
    }),
  ),
  lockVersion: z.number().int(),
  createdAt: date,
  updatedAt: date,
});
const returnableItems = z.object({
  order: z.object({
    id: uuid,
    code: z.string(),
    status: z.string(),
    paymentStatus: z.string(),
    totalVnd: vnd,
  }),
  eligible: z.boolean(),
  reason: z.string().nullable().describe("Error code when the order cannot be returned."),
  refundableVnd: vnd.describe("What the order's payments can still refund."),
  items: z.array(
    z.object({
      orderItemId: uuid,
      lineNo: z.number().int(),
      productName: z.string(),
      sku: z.string(),
      quantity: z.number().int(),
      netVnd: vnd.describe("Line total − member, promotion and manual discounts."),
      returnedQuantity: z.number().int(),
      heldQuantity: z.number().int().describe("In PENDING or APPROVED returns."),
      returnedVnd: vnd,
      heldVnd: vnd,
      remainingQuantity: z.number().int(),
      maxRefundVnd: vnd.describe(
        "netVnd − returnedVnd − heldVnd: what the remaining units refund.",
      ),
    }),
  ),
  restockableLots: z
    .array(
      z.object({
        lotId: uuid,
        lotCode: z.string(),
        inventoryItemId: uuid,
        itemCode: z.string(),
        itemName: z.string(),
        unitCode: z.string(),
        issuedQuantity: z.string(),
        returnedQuantity: z.string(),
        heldQuantity: z.string().describe("Named by RESTOCK lines of PENDING/APPROVED returns."),
        maxQuantity: z.string(),
      }),
    )
    .describe("Lots issued to this order (stock is issued per order, not per line)."),
  canRestock: z.boolean(),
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
      manualDiscountVnd: vnd.describe("M01: manual discount of the quote (0 without one)."),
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
const returnOperation = operation.bind(undefined, "OR - Returns");
const returnWrite = (id: string, summary: string, options: Options = {}) =>
  returnOperation(id, summary, { browser: true, ...options });
const RETURN = [pathId("returnId")];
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
    SalesReturn: jsonSchema(salesReturn),
    ReturnableItems: jsonSchema(returnableItems),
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
          "Problems are reported per line (isValid=false). Rate limited (120/min/IP).",
          "M01: manualDiscount = { percent 1–100, reason } previews a manual discount on COUNTER/TAKEAWAY for staff with orders.manualDiscount in the branch (403 otherwise): round(percent % × (subtotal − member − promotion discounts)), spread over the lines. POS_STAFF ≤ 10%, BRANCH_MANAGER and ADMIN ≤ 100% (422 OR_MANUAL_DISCOUNT_LIMIT, details.maxPercent).",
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
          "orders.pos at the terminal the staff member is assigned to (409 OR_TERMINAL_MISMATCH), which must have an open shift (409 OR_SHIFT_NOT_OPEN). By default the order starts CONFIRMED and PAID. With payment.defer=true it starts AWAITING_PAYMENT/UNPAID; use PA to create and confirm a payment session before kitchen preparation.",
          "CASH needs tenderedVnd ≥ total (422 OR_PAYMENT_INSUFFICIENT); changeVnd is returned. Same idempotency rules as C1.",
          "M01: draft = { id, lockVersion } sells a held cart: in the same transaction the cart becomes CONVERTED and points to the order. Only whoever holds the claim (POS-05), or the holder of a cart nobody resumed, may sell it (409 OR_DRAFT_CLAIMED, OR_DRAFT_CLOSED, OR_VERSION_CONFLICT; no order is created then). The lines of this body are what is sold. A retry with the same Idempotency-Key returns the same order.",
          "POS-TERM-04: send expectedShiftId = the open shift the cashier confirmed. The shift row is locked for the sale, so a close or handover cannot interleave. 409 OR_SHIFT_NOT_OPEN with details { currentShiftId, handoverPending } when the terminal has no open shift, its shift waits for a handover (always refused, with or without expectedShiftId) or its open shift is not expectedShiftId; nothing is written then (order, payment, redemption, held cart). A retry with the same Idempotency-Key and body returns the order already created, even after the shift changed.",
        ].join("\n\n"),
      }),
    },
    "/api/v1/orders/{orderId}/returnable-items": {
      get: returnOperation("getReturnableItems", "What can still be returned (RET-01)", {
        parameters: ORDER,
        response: data("ReturnableItems"),
        description:
          "orders.read in the order's branch (404 outside). Per line: bought, returned (COMPLETED), held (PENDING/APPROVED), remaining and the refundable amount of the remaining quantity (net value with cumulative rounding, so all returns of a line add up to it). eligible=false with reason OR_RETURN_ORDER_NOT_COMPLETED / OR_RETURN_ORDER_NOT_PAID.",
      }),
    },
    "/api/v1/returns": {
      get: returnOperation("listReturns", "Find returns (RET-03)", {
        query: schemas.returnListQuerySchema,
        response: page("SalesReturn"),
        description:
          "orders.read. Newest first; q matches the return code, order code or customer phone; from/to are Vietnam dates of creation. Branch scope as the order list.",
      }),
      post: returnWrite("createReturn", "Create a return or exchange (RET-02)", {
        parameters: [{ ...IDEMPOTENCY_KEY, required: false }],
        body: schemas.createReturnSchema,
        status: 201,
        response: data("SalesReturn"),
        description: [
          "returns.create (POS_STAFF, BRANCH_MANAGER) in the order's branch. Only COMPLETED orders that are PAID or PARTIALLY_REFUNDED (409 OR_RETURN_ORDER_NOT_COMPLETED / NOT_PAID); an order in progress is cancelled instead. Optional Idempotency-Key per requester: the same key and body return the same return (200), also when both requests arrive at once (never a quantity error), another body 409 OR_IDEMPOTENCY_CONFLICT; without a key, two identical requests are two returns.",
          "RESTOCK lots come from restockableLots of RET-01 and must fit their maxQuantity across the return (422 OR_RETURN_RESTOCK_INVALID, details lotId and maxQuantity).",
          "Each line: orderItemId, quantity ≤ remaining (422 OR_RETURN_QUANTITY_EXCEEDED), disposition DISCARD (thrown away), NO_RESTOCK (kept aside) or RESTOCK with stockItems [{ lotId, quantity }] of lots issued to this order (422 OR_RETURN_DISPOSITION_INVALID otherwise). Prepared drinks never put ingredients back by themselves.",
          "The amount of each line comes from its net value; refundVnd is their sum and must fit what the payments can still refund (422 OR_RETURN_EXCEEDS_PAYMENTS). mode EXCHANGE needs replacementLines, priced at the counter: differenceVnd = replacementTotalVnd − refundVnd. The return starts PENDING and holds its quantities.",
        ].join("\n\n"),
      }),
    },
    "/api/v1/returns/{returnId}": {
      get: returnOperation("getReturn", "Get a return (RET-04)", {
        parameters: RETURN,
        response: data("SalesReturn"),
        description:
          "orders.read in the branch (404 outside). Lines, requester, decider, completer, refunds, replacement order, stock lines, history and lockVersion.",
      }),
    },
    "/api/v1/returns/{returnId}/decision": {
      post: returnWrite("decideReturn", "Approve or reject a return (RET-05)", {
        parameters: RETURN,
        body: schemas.decideReturnSchema,
        response: data("SalesReturn"),
        description:
          "returns.approve (ADMIN, BRANCH_MANAGER) in the branch; stale lockVersion 409 OR_VERSION_CONFLICT (details.current). APPROVE (PENDING only) checks quantities, money and lots again and reserves the refund plan on the payments: other refunds and approvals only use what is left (422 PA_REFUND_EXCEEDS_PAYMENT / OR_RETURN_EXCEEDS_PAYMENTS). REJECT needs a note and frees the quantities; on an APPROVED return that refunded nothing it releases the reservation (audit SALES_RETURN_RELEASED), after a partial refund (refunds of the first RET release included) 409 OR_RETURN_REFUND_STARTED. A rejection and a completion at the same time never both apply: the refund only commits while the return is APPROVED (otherwise the completion gets 409 OR_RETURN_INVALID_STATE with nothing refunded), and a rejection after it gets 409 OR_RETURN_REFUND_STARTED. REJECT also frees a replacement sale the return had claimed.",
      }),
    },
    "/api/v1/returns/{returnId}/complete": {
      post: returnWrite("completeReturn", "Complete a return: refund, stock, points (RET-06)", {
        parameters: RETURN,
        body: schemas.completeReturnSchema,
        response: data("SalesReturn"),
        description: [
          "payments.refund (ADMIN, BRANCH_MANAGER) in the branch. APPROVED only. Everything is checked before money moves: the plan parts still to refund, an open shift of the branch when one of them is cash (422 PA_SHIFT_REQUIRED, 409 PA_SHIFT_CLOSED) and, for EXCHANGE, the replacement. Then the BE refunds each missing part through the PA refund flow with the return as reference (one refund per payment), posts the RESTOCK lots with the first refund, brings the member's points to what the net paid amount earns at the order's own earn rate and writes SALES_RETURN_COMPLETED. A plan that no longer fits (legacy, or a payment that moved) is planned again (audit SALES_RETURN_REPLANNED). The FE must not call /payments/{id}/refunds for a return.",
          "EXCHANGE requires replacementOrderId (422 OR_RETURN_REPLACEMENT_REQUIRED): another PAID order of the same branch, not cancelled, not linked to another return, whose items (variant, quantity, options with defaults) and subtotal match replacementLines (422 OR_RETURN_REPLACEMENT_INVALID with details.reason NOT_FOUND, OTHER_BRANCH, CANCELLED, NOT_PAID, ALREADY_LINKED, ITEMS_MISMATCH or TOTAL_MISMATCH). The sale is claimed by the return before any money moves and one sale serves one return (unique), so a concurrent completion naming it gets ALREADY_LINKED with nothing refunded. Exchanges priced before the configuration was stored (replacementSubtotalVnd null) ignore the free defaults applied on the sale; other options, quantities and surcharges must still match (details.legacy). REFUND returns take no replacementOrderId.",
          "Retrying after a failure, a lost response or a second user at the same time is safe: only the missing parts run, so money, stock and points are written once (refundPlan shows the progress); a COMPLETED return is returned as is.",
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
