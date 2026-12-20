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
          "ADMIN or BRANCH_MANAGER in scope. A succeeded payment only. Active orders require a full refund, which atomically cancels the order and releases promotions; completed orders may be refunded partially. Cash refunds require a current open shiftId. Total refunds cannot exceed the payment, including concurrent requests. Replay returns 200. Order payment status becomes PARTIALLY_REFUNDED/REFUNDED. Full refund revokes earned loyalty points once. All refunds are simulated, with no provider payout.",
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
