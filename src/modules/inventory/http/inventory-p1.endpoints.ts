import { z } from "zod";
import * as p from "../domain/p1.js";
import { guardSchema } from "../domain/workflows.js";
import type { InventoryEndpoint } from "./stock.endpoints.js";

const id = z.uuid();
const timestamp = z.iso.datetime();
const shortage = z.object({
  id,
  clientRequestId: id,
  branchId: id.nullable(),
  warehouseId: id.nullable(),
  inventoryItemId: id.nullable(),
  productId: id.nullable(),
  quantityNeeded: z.string().nullable(),
  reason: z.string(),
  priority: z.enum(["NORMAL", "URGENT"]),
  status: z.enum(["OPEN", "ACKNOWLEDGED", "RESOLVED", "REJECTED"]),
  resolution: z.string(),
  reportedBy: id,
  handledBy: id.nullable(),
  createdAt: timestamp,
  updatedAt: timestamp,
  lockVersion: z.number().int(),
});
const supplierReturn = z.object({
  id,
  code: z.string(),
  purchaseOrderId: id,
  warehouseId: id,
  settlement: z.enum(["REPLACEMENT", "CREDIT", "RETURN_ONLY"]),
  reason: z.string(),
  status: z.enum(["DRAFT", "CONFIRMED", "CANCELLED"]),
  creditVnd: z.string(),
  createdBy: id,
  confirmedBy: id.nullable(),
  createdAt: timestamp,
  confirmedAt: timestamp.nullable(),
  lockVersion: z.number().int(),
  lines: z.array(
    z.object({ id, receiptLineId: id, lotId: id, quantity: z.string(), creditVnd: z.string() }),
  ),
});
const refund = z.object({
  id,
  code: z.string(),
  purchaseOrderId: id,
  amount: z.string(),
  reason: z.string(),
  recordedBy: id,
  createdAt: timestamp,
});
const period = z.object({
  warehouseId: id,
  inventoryItemId: id,
  code: z.string(),
  name: z.string(),
  baseUnit: z.string(),
  lotId: id.nullable(),
  lotCode: z.string().nullable(),
  warehouseName: z.string(),
  opening: z.string(),
  received: z.string(),
  produced: z.string(),
  transferIn: z.string(),
  transferOut: z.string(),
  used: z.string(),
  wasted: z.string(),
  returned: z.string(),
  adjustment: z.string(),
  closing: z.string(),
  closingValueVnd: z.string(),
});
const receiptReport = z.object({
  receiptId: id,
  code: z.string(),
  receivedAt: timestamp,
  warehouseId: id,
  purchaseOrderId: id.nullable(),
  supplierId: id.nullable(),
  receivedLines: z.number().int(),
  passedLines: z.number().int(),
  quarantinedLines: z.number().int(),
  unassessedLines: z.number().int(),
  receivedValueVnd: z.string(),
});
const scorecard = z.object({
  supplierId: id,
  code: z.string(),
  name: z.string(),
  category: z.string(),
  foodSafetyStandard: z.string(),
  deliveryCount: z.number().int(),
  inspectedLines: z.number().int(),
  unassessedLines: z.number().int(),
  onTimeRate: z.number().nullable(),
  qualityPassRate: z.number().nullable(),
  averageLeadTimeDays: z.number().nullable(),
  score: z.number().nullable(),
  tier: z.enum(["A+", "A", "B", "C"]).nullable(),
});
async function data<T>(promise: Promise<T>) {
  return { data: await promise };
}
async function paged<T>(
  promise: Promise<{ items: T[]; total: number }>,
  input: { page: number; pageSize: number },
) {
  const result = await promise;
  return {
    data: result.items,
    meta: { page: input.page, pageSize: input.pageSize, total: result.total },
  };
}
export const inventoryP1Endpoints: InventoryEndpoint[] = [
  {
    method: "post",
    path: "/inventory/shortages",
    operationId: "reportInventoryShortage",
    summary: "Report a shortage from assigned POS/KDS branch or warehouse",
    body: p.shortageCreate,
    response: shortage,
    status: 201,
    description:
      "clientRequestId is unique; duplicate submissions return 409. Reporting does not change stock or lock menu items automatically.",
    run: (service, auth, req) =>
      data(service.createShortage(auth, p.shortageCreate.parse(req.body))),
  },
  {
    method: "get",
    path: "/inventory/shortages",
    operationId: "listInventoryShortages",
    summary: "Read shortage inbox within staff branch/warehouse scope",
    query: p.shortageQuery,
    response: shortage,
    paginated: true,
    run: (service, auth, req) => {
      const input = p.shortageQuery.parse(req.query);
      return paged(service.listShortages(auth, input), input);
    },
  },
  {
    method: "patch",
    path: "/inventory/shortages/:id",
    operationId: "handleInventoryShortage",
    summary: "Acknowledge, resolve or reject a shortage with a response",
    body: p.shortageUpdate,
    response: shortage,
    run: (service, auth, req) =>
      data(service.handleShortage(auth, id.parse(req.params.id), p.shortageUpdate.parse(req.body))),
  },
  {
    method: "post",
    path: "/inventory/supplier-returns",
    operationId: "createInventorySupplierReturn",
    summary: "Create a supplier-return draft from original receipt lines",
    body: p.supplierReturnCreate,
    response: supplierReturn,
    status: 201,
    run: (service, auth, req) =>
      data(service.createSupplierReturn(auth, p.supplierReturnCreate.parse(req.body))),
  },
  {
    method: "get",
    path: "/inventory/supplier-returns",
    operationId: "listInventorySupplierReturns",
    summary: "Read supplier-return documents within warehouse scope",
    query: p.p1Query.omit({ inventoryItemId: true, supplierId: true }),
    response: supplierReturn,
    paginated: true,
    run: (service, auth, req) => {
      const input = p.p1Query.omit({ inventoryItemId: true, supplierId: true }).parse(req.query);
      return paged(service.listSupplierReturns(auth, input), input);
    },
  },
  {
    method: "get",
    path: "/inventory/supplier-returns/:id",
    operationId: "getInventorySupplierReturn",
    summary: "Read supplier-return lines and credit amounts",
    response: supplierReturn,
    run: (service, auth, req) => data(service.getSupplierReturn(auth, id.parse(req.params.id))),
  },
  {
    method: "post",
    path: "/inventory/supplier-returns/:id/confirm",
    operationId: "confirmInventorySupplierReturn",
    summary: "Confirm stock return and replacement/credit settlement atomically",
    body: guardSchema,
    response: supplierReturn,
    description:
      "CREDIT allocates discount and tax to returned merchandise; freight is retained. REPLACEMENT reopens accepted quantities for delivery. RETURN_ONLY physically returns quarantined intake without changing PO quantities or credit.",
    run: (service, auth, req) =>
      data(
        service.confirmSupplierReturn(auth, id.parse(req.params.id), guardSchema.parse(req.body)),
      ),
  },
  {
    method: "post",
    path: "/inventory/supplier-returns/:id/cancel",
    operationId: "cancelInventorySupplierReturn",
    summary: "Cancel an unconfirmed return without changing stock",
    body: guardSchema,
    response: supplierReturn,
    run: (service, auth, req) =>
      data(
        service.cancelSupplierReturn(auth, id.parse(req.params.id), guardSchema.parse(req.body)),
      ),
  },
  {
    method: "post",
    path: "/inventory/purchase-orders/:id/refunds",
    operationId: "recordInventorySupplierRefund",
    summary: "Record money already refunded by a supplier against an overpaid credited PO",
    body: p.supplierRefundCreate,
    response: refund,
    status: 201,
    run: (service, auth, req) =>
      data(
        service.recordSupplierRefund(
          auth,
          id.parse(req.params.id),
          p.supplierRefundCreate.parse(req.body),
        ),
      ),
  },
  {
    method: "get",
    path: "/inventory/purchase-orders/:id/refunds",
    operationId: "listInventorySupplierRefunds",
    summary: "Read recorded supplier refunds",
    response: z.array(refund),
    run: (service, auth, req) => data(service.listSupplierRefunds(auth, id.parse(req.params.id))),
  },
  {
    method: "get",
    path: "/inventory/reports/stock",
    operationId: "getInventoryPeriodReport",
    summary: "Read opening, movements and closing stock for a Vietnam date period",
    query: p.stockPeriodQuery,
    response: period,
    paginated: true,
    run: (service, auth, req) => {
      const input = p.stockPeriodQuery.parse(req.query);
      return paged(service.inventoryPeriodReport(auth, input), input);
    },
  },
  {
    method: "get",
    path: "/inventory/reports/receipts",
    operationId: "getInventoryReceiptReport",
    summary: "Report actual receipts and original inspection quality by received date",
    query: p.reportQuery,
    response: receiptReport,
    paginated: true,
    run: (service, auth, req) => {
      const input = p.reportQuery.parse(req.query);
      return paged(service.receiptsReport(auth, input), input);
    },
  },
  {
    method: "get",
    path: "/inventory/reports/suppliers",
    operationId: "getInventorySupplierScorecards",
    summary: "Report supplier delivery, QC and lead-time scorecards",
    query: p.reportQuery.omit({ inventoryItemId: true }),
    response: scorecard,
    paginated: true,
    description:
      "Score = 30% on-time rate + 70% receipt QC pass rate. A+ >=95, A >=85, B >=70, otherwise C. No score is assigned with missing delivery/QC evidence. foodSafetyStandard is a declared description, not independent certification.",
    run: (service, auth, req) => {
      const input = p.reportQuery.omit({ inventoryItemId: true }).parse(req.query);
      return paged(service.supplierScorecards(auth, input), input);
    },
  },
];
