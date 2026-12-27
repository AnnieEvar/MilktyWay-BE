import * as returns from "../domain/sales-return.js";
import { z } from "zod";
import { dataResponse, jsonSchema, operation, schemaRef } from "../../../shared/http/openapi.js";
import { paymentMethods } from "../domain/payment.js";
import * as schemas from "./payment.schema.js";

const tag = "PA - Payments (simulated)";
const uuid = z.uuid();
const date = z.iso.datetime();
const money = z.number().int().min(0);
const payment = z.object({
  id: uuid,
  orderId: uuid,
  method: z.enum(paymentMethods),
  status: z.enum(["PENDING", "SUCCEEDED", "FAILED", "CANCELLED", "VOIDED"]),
  amountVnd: money,
  tenderedVnd: money.nullable(),
  changeVnd: money.nullable(),
  shiftId: uuid.nullable(),
  expiresAt: date.nullable(),
  failureReason: z.string().nullable(),
  createdAt: date,
  completedAt: date.nullable(),
  voidedAt: date.nullable(),
  simulated: z.literal(true),
  checkoutUrl: z.string().nullable(),
  qrContent: z.string().nullable(),
  qrDataUrl: z.string().nullable().optional(),
});
const refund = z.object({
  id: uuid,
  paymentId: uuid,
  amountVnd: money,
  reason: z.string(),
  createdAt: date,
  simulated: z.literal(true),
});
const pathId = (name: string) => ({
  name,
  in: "path",
  required: true,
  schema: { type: "string", format: "uuid" },
});
const key = {
  name: "Idempotency-Key",
  in: "header",
  required: true,
  schema: { type: "string", format: "uuid" },
};
const access = {
  name: "X-Order-Token",
  in: "header",
  required: false,
  description:
    "Guest capability returned only when creating/replaying an online order. An owner customer or scoped staff Bearer token may be used instead.",
  schema: { type: "string" },
};
const optionalAuth = [{}, { bearerAuth: [] }];
const data = (name: string) => dataResponse(schemaRef(name));
const op = (id: string, summary: string, options: Parameters<typeof operation>[3]) =>
  operation(tag, id, summary, options);

export const paymentOpenApi = {
  schemas: {
    SalesReturn: jsonSchema(
      z.object({
        code: z.string(),
        differenceVnd: z.int(),
        pendingSteps: z.array(z.enum(["DECISION", "SETTLEMENT"])),
        createdBy: z
          .object({ id: uuid, fullName: z.string(), employeeCode: z.string() })
          .optional(),
        decidedBy: z
          .object({ id: uuid, fullName: z.string(), employeeCode: z.string() })
          .nullable()
          .optional(),
        completedBy: z
          .object({ id: uuid, fullName: z.string(), employeeCode: z.string() })
          .nullable()
          .optional(),
        history: z
          .array(
            z.object({
              id: uuid,
              action: z.string(),
              reason: z.string(),
              actorId: uuid,
              createdAt: date,
              details: z.unknown(),
            }),
          )
          .optional(),
        stockMovements: z
          .array(z.object({ id: uuid, lotId: uuid, quantity: z.string() }))
          .optional(),
        id: uuid,
        orderId: uuid,
        status: z.enum(["PENDING", "APPROVED", "REJECTED", "COMPLETED"]),
        mode: z.enum(["REFUND", "EXCHANGE"]),
        reason: z.string(),
        lines: z.array(returns.returnLine.extend({ amountVnd: money })),
        replacementLines: z.array(
          z.object({
            variantId: uuid,
            quantity: money,
            options: z.array(z.object({ optionValueId: uuid, quantity: money.optional() })),
          }),
        ),
        returnValueVnd: money,
        replacementValueVnd: money,
        replacementOrderId: uuid.nullable(),
        refundIds: z.array(uuid),
        createdById: uuid,
        decidedById: uuid.nullable(),
        completedById: uuid.nullable(),
        decisionReason: z.string().nullable(),
        createdAt: date,
        decidedAt: date.nullable(),
        completedAt: date.nullable(),
        lockVersion: money,
      }),
    ),
    Payment: jsonSchema(payment),
    Refund: jsonSchema(refund),
    PaymentWithRefunds: jsonSchema(payment.extend({ refunds: z.array(refund) })),
    MockPayment: jsonSchema(payment.extend({ orderCode: z.string() })),
    PaymentReconciliation: jsonSchema(
      z.object({
        shiftId: uuid,
        openingCashVnd: money,
        closingCashVnd: money.nullable(),
        expectedCashVnd: z.number().int(),
        differenceVnd: z.number().int().nullable(),
        methods: z.array(
          z.object({
            method: z.enum(paymentMethods),
            succeededVnd: money,
            refundedVnd: money,
            netVnd: z.number().int(),
            voidedVnd: money,
            pendingCount: money,
          }),
        ),
      }),
    ),
  },
  paths: {
    "/api/v1/orders/{id}/returnable-items": {
      get: op("returnableItems", "Read remaining quantities and refundable amounts", {
        id: true,
        response: dataResponse(
          jsonSchema(
            z.array(
              z.object({
                orderItemId: uuid,
                productName: z.string(),
                sku: z.string(),
                purchasedQuantity: money,
                returnedQuantity: money,
                reservedQuantity: money,
                remainingQuantity: money,
                lineBalance: money,
                maxRefundVnd: money,
              }),
            ),
          ),
        ),
      }),
    },
    "/api/v1/returns": {
      get: op("listSalesReturns", "List returns in assigned branches", {
        query: returns.returnList,
        response: dataResponse(schemaRef("SalesReturn"), true),
      }),
      post: op("createSalesReturn", "Quote a line-item return or exchange", {
        browser: true,
        parameters: [key],
        body: returns.createReturn,
        status: 201,
        response: data("SalesReturn"),
        description:
          "Requires payments.collect in the order branch and a UUID Idempotency-Key. Repeating the same actor/key/body returns the original return with HTTP 200, even after settlement. Reusing the key for a different actor or body returns 409 PA_RETURN_IDEMPOTENCY_CONFLICT. No financial or stock posting occurs until an approved return is completed.",
      }),
    },
    "/api/v1/returns/{id}": {
      get: op("getSalesReturn", "Read return lines, decision and settlement", {
        id: true,
        response: data("SalesReturn"),
      }),
    },
    "/api/v1/returns/{id}/decision": {
      post: op("decideSalesReturn", "Approve or reject the quoted return", {
        browser: true,
        id: true,
        body: returns.decision,
        response: data("SalesReturn"),
      }),
    },
    "/api/v1/returns/{id}/complete": {
      post: op(
        "completeSalesReturn",
        "Settle the approved return and issue any replacement order",
        {
          browser: true,
          id: true,
          body: returns.complete,
          response: data("SalesReturn"),
          description:
            "Requires payments.refund. An exchange also requires payments.collect, shiftId and replacementPayment for the full replacementValueVnd. differenceVnd is the replacement value minus the original refund. For RESTOCK, supply inspected stockItems from lots issued to this order. Retrying a completed return returns the original settlement.",
        },
      ),
    },
    "/api/v1/orders/{orderId}/payments": {
      post: op("createPayment", "Create a simulated payment session", {
        body: schemas.createPaymentSchema,
        browser: true,
        parameters: [pathId("orderId"), access, key],
        security: optionalAuth,
        status: 201,
        response: data("Payment"),
        description:
          "Uses the server order total; method must match the order (COD may collect CASH). One pending session per order. Replaying the same key/input/actor returns 200. Staff need payments.collect and an assigned open shift (shiftId or the POS order shift). Cash/COD is confirmed separately by staff. Electronic methods return checkoutUrl, qrContent and a PNG qrDataUrl; every electronic method is simulated. A guest uses X-Order-Token. No real provider is called.",
      }),
      get: op("listOrderPayments", "List payment attempts and refunds", {
        parameters: [pathId("orderId"), access],
        security: optionalAuth,
        response: dataResponse({ type: "array", items: schemaRef("PaymentWithRefunds") }),
      }),
    },
    "/api/v1/payments/{paymentId}": {
      get: op("getPayment", "Poll a payment status", {
        parameters: [pathId("paymentId"), access],
        security: optionalAuth,
        response: data("PaymentWithRefunds"),
        description:
          "Owner customer, order capability, or payments.read in the branch. Poll every 3–5 seconds; inspect status, not just HTTP 200. Expired pending attempts are finalized as FAILED/PAYMENT_EXPIRED.",
      }),
    },
    "/api/v1/payments/{paymentId}/confirm": {
      post: op("confirmPayment", "Staff confirms collection", {
        body: schemas.confirmPaymentSchema,
        browser: true,
        parameters: [pathId("paymentId")],
        response: data("Payment"),
        description:
          "POS_STAFF or BRANCH_MANAGER with payments.collect in the order branch. POS must be assigned to the payment terminal. CASH/COD success requires tenderedVnd >= amountVnd; change is computed by the server. Repeating the final outcome is safe; changing a final outcome is 409. Success updates the order atomically.",
      }),
    },
    "/api/v1/payments/{paymentId}/verify": {
      post: op("verifyPayment", "Manager verifies a pending payment", {
        body: schemas.confirmPaymentSchema,
        browser: true,
        parameters: [pathId("paymentId")],
        response: data("Payment"),
        description:
          "BRANCH_MANAGER only, in branch; note is required. Same settlement rules as confirm. Records an audit event.",
      }),
    },
    "/api/v1/payments/{paymentId}/cancel": {
      post: op("cancelPayment", "Cancel a pending payment attempt", {
        browser: true,
        parameters: [pathId("paymentId"), access],
        security: optionalAuth,
        response: data("Payment"),
        description:
          "Closes this attempt. The order stays unpaid and can retry with a new Idempotency-Key before its original payment deadline. Does not cancel a succeeded payment.",
      }),
    },
    "/api/v1/payments/{paymentId}/mock": {
      post: op("simulatePayment", "Read or simulate a checkout result", {
        body: schemas.mockSchema,
        browser: true,
        public: true,
        parameters: [pathId("paymentId")],
        response: data("MockPayment"),
        description:
          "Requires PAYMENT_MOCK_ENABLED, an allowlisted frontend or PAYMENT_PUBLIC_URL Origin, and the payment capability from the checkout URL fragment. Omitting outcome only reads status. The hosted page is GET /payments/mock/{paymentId}#token. Valid outcomes are SUCCEEDED, FAILED, CANCELLED. Expired attempts return FAILED, never success. A request with no/invalid token cannot settle the payment.",
      }),
    },
    "/api/v1/payments/{paymentId}/refunds": {
      post: op("refundPayment", "Simulate a partial or full refund", {
        body: schemas.refundSchema,
        browser: true,
        parameters: [pathId("paymentId"), key],
        status: 201,
        response: data("Refund"),
        description:
          "Requires payments.refund at the branch. A cashier assigned to the branch can use its current terminal if granted this permission. A succeeded payment only. Active orders require a full refund, which atomically cancels the order and releases promotions; completed orders may be refunded partially. Cash refunds require a current open shiftId. Total refunds cannot exceed the payment, including concurrent requests. Replay returns 200. Order payment status becomes PARTIALLY_REFUNDED/REFUNDED. Full refund revokes earned loyalty points once. All refunds are simulated, with no provider payout.",
      }),
    },
    "/api/v1/cash-shifts/{shiftId}/reconciliation": {
      get: op("reconcilePaymentShift", "Reconcile a cash shift", {
        parameters: [pathId("shiftId")],
        response: data("PaymentReconciliation"),
        description:
          "ADMIN, assigned manager, or POS staff at the terminal. Groups collected, voided, refunded and pending payments by method. Expected cash = opening cash + succeeded CASH/COD minus cash refunds paid out in this shift. Does not count card or transfers as cash.",
      }),
    },
  },
};
