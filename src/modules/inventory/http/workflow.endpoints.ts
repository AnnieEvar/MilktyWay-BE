import { z } from "zod";
import type { Request } from "express";
import type { InventoryService } from "../application/inventory.service.js";
import type { AuthContext } from "../../../shared/application/auth-context.js";
import * as w from "../domain/workflows.js";
import * as s from "./stock.schema.js";
import type { InventoryEndpoint } from "./stock.endpoints.js";

const id = (req: Request) => z.uuid().parse(req.params.id);
const data = async (promise: Promise<unknown>) => ({ data: await promise });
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
const timestamp = z.iso.datetime();
const guard = w.guardSchema;
const reason = guard.extend({ reason: z.string().trim().min(1).max(1000) });
const payment = reason.extend({ paid: z.string().regex(/^(?:0|[1-9]\d{0,11})(?:\.\d{1,2})?$/) });
const supplier = w.supplierFields.extend({
  code: z.string(),
  id: z.uuid(),
  lockVersion: s.version,
});
const purchase = z.object({
  id: z.uuid(),
  code: z.string(),
  supplierId: z.uuid(),
  warehouseId: z.uuid(),
  orderDate: z.iso.date(),
  expectedDelivery: z.iso.date(),
  paymentTerm: z.string(),
  discount: z.string(),
  shipping: z.string(),
  tax: z.string(),
  paid: z.string(),
  subtotal: z.string(),
  total: z.string(),
  creditVnd: z.string(),
  refundedVnd: z.string(),
  netTotalVnd: z.string(),
  netPaidVnd: z.string(),
  debtVnd: z.string(),
  refundDueVnd: z.string(),
  note: z.string(),
  status: z.enum(["DRAFT", "PLACED", "PARTIAL", "RECEIVED", "CANCELLED"]),
  lockVersion: s.version,
  createdBy: z.uuid(),
  createdAt: timestamp,
  lines: z.array(
    z.object({
      id: z.uuid(),
      inventoryItemId: z.uuid(),
      orderedQuantity: z.string(),
      receivedQuantity: z.string(),
      remainingQuantity: z.string(),
      unitPrice: z.string(),
    }),
  ),
});
const batch = z.object({
  id: z.uuid(),
  code: z.string(),
  warehouseId: z.uuid(),
  recipeId: z.uuid(),
  shift: z.string(),
  plannedQuantity: z.string(),
  actualQuantity: z.string().nullable(),
  wasteQuantity: z.string().nullable(),
  expiryDate: z.iso.date().nullable(),
  status: z.enum(["PROCESSING", "HELD", "COMPLETED", "FAILED", "CANCELLED"]),
  quality: z.enum(["UNCHECKED", "PASS", "FAIL"]),
  operatorId: z.uuid(),
  operatorName: z.string().nullable(),
  approverName: z.string().nullable(),
  approverId: z.uuid().nullable(),
  lockVersion: s.version,
  outputLotId: z.uuid().nullable(),
  startedAt: timestamp,
  completedAt: timestamp.nullable(),
  recipeSnapshot: z.object({
    id: z.uuid(),
    code: z.string(),
    versionNo: z.number().int(),
    outputItemId: z.uuid(),
    yieldQuantity: z.string(),
    items: z.array(z.object({ inventoryItemId: z.uuid(), quantity: z.string() })),
  }),
  inputs: z.array(
    z.object({
      id: z.uuid(),
      lotId: z.uuid(),
      plannedQuantity: z.string(),
      actualQuantity: z.string().nullable(),
    }),
  ),
});
const transfer = z.object({
  id: z.uuid(),
  code: z.string(),
  sourceId: z.uuid(),
  destinationId: z.uuid(),
  planId: z.uuid().nullable(),
  date: z.iso.date(),
  shift: z.string(),
  senderId: z.uuid(),
  senderName: z.string().nullable(),
  receiverName: z.string().nullable(),
  resolverName: z.string().nullable(),
  receiverId: z.uuid().nullable(),
  status: z.enum(["DRAFT", "PENDING_DISPATCH", "IN_TRANSIT", "RECEIVED", "DISCREPANCY"]),
  discrepancyReason: z.string(),
  discrepancyResolution: z.string().nullable(),
  resolvedAt: timestamp.nullable(),
  resolvedBy: z.uuid().nullable(),
  lockVersion: s.version,
  sentAt: timestamp.nullable(),
  receivedAt: timestamp.nullable(),
  lines: z.array(
    z.object({
      id: z.uuid(),
      lotId: z.uuid(),
      proposedQuantity: z.string(),
      sentQuantity: z.string(),
      receivedQuantity: z.string().nullable(),
      shortQuantity: z.string().nullable(),
      destinationLotId: z.uuid().nullable(),
    }),
  ),
});
const plan = z.object({
  id: z.uuid(),
  code: z.string(),
  warehouseId: z.uuid(),
  date: z.iso.date(),
  shift: z.string(),
  expectedCups: z.number().int(),
  note: z.string(),
  status: z.enum(["DRAFT", "PENDING", "APPROVED"]),
  createdBy: z.uuid(),
  approvedBy: z.uuid().nullable(),
  lockVersion: s.version,
  lines: z.array(
    z.object({
      id: z.uuid(),
      inventoryItemId: z.uuid(),
      quantity: z.string(),
      approvedQuantity: z.string().nullable(),
    }),
  ),
});
const fixed = w.fixedPlan.extend({ id: z.uuid(), updatedBy: z.uuid() });
const override = w.overrideCreate.safeExtend({
  id: z.uuid(),
  createdBy: z.uuid(),
  status: z.enum(["ACTIVE", "EXPIRED", "PROMOTED"]),
  lockVersion: s.version,
});
const settings = z.object({
  id: z.string(),
  value: w.settingsValue,
  receivingWindow: z.object({ opensAt: z.string(), closesAt: z.string() }).nullable().optional(),
  receivingException: z.boolean().optional(),
  lockVersion: s.version.nullable(),
});
const reconciliation = z.object({
  id: z.uuid(),
  warehouseId: z.uuid(),
  date: z.iso.date(),
  shift: z.string(),
  openerId: z.uuid(),
  openerName: z.string().nullable(),
  countedByName: z.string().nullable(),
  approvedByName: z.string().nullable(),
  countedBy: z.uuid(),
  approvedBy: z.uuid().nullable(),
  status: z.enum(["DRAFT", "PENDING", "APPROVED"]),
  note: z.string(),
  handoverReason: z.string(),
  lockVersion: s.version,
  countIds: z.array(z.uuid()),
});
const workflowQuery = s.stockQuery.extend({
  dateFrom: z.iso.date().optional(),
  dateTo: z.iso.date().optional(),
});
const purchaseQuery = workflowQuery.extend({
  status: z.enum(["DRAFT", "PLACED", "PARTIAL", "RECEIVED", "CANCELLED"]).optional(),
  supplierId: z.uuid().optional(),
});
const batchQuery = workflowQuery.extend({
  status: z.enum(["PROCESSING", "HELD", "COMPLETED", "FAILED", "CANCELLED"]).optional(),
});
const transferQuery = workflowQuery.extend({
  status: z.enum(["DRAFT", "PENDING_DISPATCH", "IN_TRANSIT", "RECEIVED", "DISCREPANCY"]).optional(),
});
const planQuery = workflowQuery.extend({
  status: z.enum(["DRAFT", "PENDING", "APPROVED"]).optional(),
});
const overrideQuery = s.stockQuery.extend({
  status: z.enum(["ACTIVE", "EXPIRED", "PROMOTED"]).optional(),
});
const supplierQuery = s.stockQuery.pick({ page: true, pageSize: true, q: true });

function transition(
  path: string,
  operationId: string,
  summary: string,
  response: z.ZodType,
  action: (
    service: InventoryService,
    auth: AuthContext,
    id: string,
    input: z.infer<typeof guard>,
  ) => Promise<unknown>,
): InventoryEndpoint {
  return {
    method: "post",
    path,
    operationId,
    summary,
    body: guard,
    response,
    run: (service, auth, req) => data(action(service, auth, id(req), guard.parse(req.body))),
  };
}
export const workflowEndpoints: InventoryEndpoint[] = [
  {
    method: "get",
    path: "/inventory/batches/:id/trace",
    operationId: "traceInventoryBatch",
    summary: "Trace reserved input lots, output lot and downstream deliveries within staff scope",
    response: z.object({
      inputLots: z.array(s.lotView),
      outputLot: s.lotView.nullable(),
      transfers: z.array(transfer),
    }),
    run: (service, auth, req) => data(service.traceBatch(auth, id(req))),
  },
  {
    method: "get",
    path: "/inventory/distribution-matrix",
    operationId: "getInventoryDistributionMatrix",
    summary: "Read daily fixed plus effective temporary quantities for up to 31 days",
    query: s.stockQuery.extend({ dateFrom: z.iso.date(), dateTo: z.iso.date() }),
    response: z.object({
      warehouseId: z.uuid(),
      inventoryItemId: z.uuid(),
      date: z.iso.date(),
      fixedQuantity: z.string(),
      extraQuantity: z.string(),
      totalQuantity: z.string(),
      expectedCups: z.number().int(),
    }),
    paginated: true,
    run: (service, auth, req) => {
      const input = s.stockQuery
        .extend({ dateFrom: z.iso.date(), dateTo: z.iso.date() })
        .parse(req.query);
      return paged(service.distributionMatrix(auth, input), input);
    },
  },
  {
    method: "patch",
    path: "/inventory/reconciliations/:id",
    operationId: "updateInventoryReconciliation",
    summary: "Edit an owned draft reconciliation and refresh count snapshots",
    body: w.reconciliationCreate.safeExtend(guard.shape),
    response: reconciliation,
    run: (service, auth, req) =>
      data(
        service.updateReconciliation(
          auth,
          id(req),
          w.reconciliationCreate.safeExtend(guard.shape).parse(req.body),
        ),
      ),
  },
  {
    method: "delete",
    path: "/inventory/reconciliations/:id",
    operationId: "deleteInventoryReconciliation",
    summary: "Delete an owned unapproved reconciliation, preserving its audit trail",
    body: guard,
    response: z.object({ id: z.uuid(), deleted: z.literal(true) }),
    run: (service, auth, req) =>
      data(service.deleteReconciliation(auth, id(req), guard.parse(req.body))),
  },
  transition(
    "/inventory/reconciliations/:id/withdraw",
    "withdrawInventoryReconciliation",
    "Withdraw a pending reconciliation to edit the draft",
    reconciliation,
    (service, auth, id, input) => service.withdrawReconciliation(auth, id, input),
  ),
  {
    method: "get",
    path: "/inventory/suppliers",
    operationId: "listInventorySuppliers",
    summary: "Search suppliers",
    query: supplierQuery,
    response: supplier,
    paginated: true,
    run: (service, auth, req) => {
      const input = supplierQuery.parse(req.query);
      return paged(service.listSuppliers(auth, input), input);
    },
  },
  {
    method: "get",
    path: "/inventory/suppliers/:id",
    operationId: "getInventorySupplier",
    summary: "Read supplier details",
    response: supplier,
    run: (service, auth, req) => data(service.getSupplier(auth, id(req))),
  },
  {
    method: "post",
    path: "/inventory/suppliers",
    operationId: "createInventorySupplier",
    summary: "Create a supplier (ADMIN)",
    body: w.supplierFields,
    response: supplier,
    status: 201,
    run: (service, auth, req) =>
      data(service.createSupplier(auth, w.supplierFields.parse(req.body))),
  },
  {
    method: "patch",
    path: "/inventory/suppliers/:id",
    operationId: "updateInventorySupplier",
    summary: "Edit or deactivate a supplier (ADMIN)",
    body: w.supplierPatch,
    response: supplier,
    run: (service, auth, req) =>
      data(service.updateSupplier(auth, id(req), w.supplierPatch.parse(req.body))),
  },
  {
    method: "get",
    path: "/inventory/purchase-orders",
    operationId: "listInventoryPurchaseOrders",
    summary: "Read scoped purchase orders",
    query: purchaseQuery,
    response: purchase,
    paginated: true,
    run: (service, auth, req) => {
      const input = purchaseQuery.parse(req.query);
      return paged(service.listPurchases(auth, input), input);
    },
  },
  {
    method: "get",
    path: "/inventory/purchase-orders/:id",
    operationId: "getInventoryPurchaseOrder",
    summary: "Read scoped purchase order",
    response: purchase,
    run: (service, auth, req) => data(service.getPurchase(auth, id(req))),
  },
  {
    method: "post",
    path: "/inventory/purchase-orders",
    operationId: "createInventoryPurchaseOrder",
    summary: "Create a draft PO without changing stock",
    body: w.purchaseFields,
    response: purchase,
    status: 201,
    run: (service, auth, req) =>
      data(service.createPurchase(auth, w.purchaseFields.parse(req.body))),
  },
  transition(
    "/inventory/purchase-orders/:id/place",
    "placeInventoryPurchaseOrder",
    "Confirm a draft purchase order",
    purchase,
    (service, auth, id, input) => service.placePurchase(auth, id, input),
  ),
  {
    method: "post",
    path: "/inventory/purchase-orders/:id/cancel",
    operationId: "cancelInventoryPurchaseOrder",
    summary: "Cancel an unreceived, unpaid PO",
    body: reason,
    response: purchase,
    run: (service, auth, req) =>
      data(service.cancelPurchase(auth, id(req), reason.parse(req.body))),
  },
  {
    method: "post",
    path: "/inventory/purchase-orders/:id/payments",
    operationId: "recordInventoryPurchasePayment",
    summary: "Record cumulative payment and update debt",
    body: payment,
    response: purchase,
    run: (service, auth, req) => data(service.payPurchase(auth, id(req), payment.parse(req.body))),
  },
  {
    method: "post",
    path: "/inventory/purchase-orders/:id/receipts",
    operationId: "receiveInventoryPurchaseOrder",
    summary: "Receive PO quantities, lots and quality atomically",
    body: w.purchaseReceive,
    response: s.receiptView,
    status: 201,
    run: (service, auth, req) =>
      data(service.receivePurchase(auth, id(req), w.purchaseReceive.parse(req.body))),
  },
  {
    method: "get",
    path: "/inventory/batches",
    operationId: "listInventoryBatches",
    summary: "Read scoped F0 to F1 batches",
    query: batchQuery,
    response: batch,
    paginated: true,
    run: (service, auth, req) => {
      const input = batchQuery.parse(req.query);
      return paged(service.listBatches(auth, input), input);
    },
  },
  {
    method: "get",
    path: "/inventory/batches/:id",
    operationId: "getInventoryBatch",
    summary: "Read recipe snapshot and lot traceability",
    response: batch,
    run: (service, auth, req) => data(service.getBatch(auth, id(req))),
  },
  {
    method: "post",
    path: "/inventory/batches",
    operationId: "createInventoryBatch",
    summary: "Reserve FEFO inputs using an approved PREP recipe",
    body: w.batchCreate,
    response: batch,
    status: 201,
    run: (service, auth, req) => data(service.createBatch(auth, w.batchCreate.parse(req.body))),
  },
  {
    method: "post",
    path: "/inventory/batches/:id/hold",
    operationId: "holdInventoryBatch",
    summary: "Hold or resume an unfinished batch",
    body: reason.extend({ hold: z.boolean() }),
    response: batch,
    run: (service, auth, req) =>
      data(service.holdBatch(auth, id(req), reason.extend({ hold: z.boolean() }).parse(req.body))),
  },
  {
    method: "post",
    path: "/inventory/batches/:id/cancel",
    operationId: "cancelInventoryBatch",
    summary: "Cancel an unfinished batch and release reservations",
    body: reason,
    response: batch,
    run: (service, auth, req) => data(service.cancelBatch(auth, id(req), reason.parse(req.body))),
  },
  {
    method: "post",
    path: "/inventory/batches/:id/complete",
    operationId: "completeInventoryBatch",
    summary: "Consume reserved inputs and record output and QC",
    body: w.batchComplete,
    response: batch,
    run: (service, auth, req) =>
      data(service.completeBatch(auth, id(req), w.batchComplete.parse(req.body))),
  },
  {
    method: "get",
    path: "/inventory/transfers",
    operationId: "listInventoryTransfers",
    summary: "Read transfers visible at source or destination",
    query: transferQuery,
    response: transfer,
    paginated: true,
    run: (service, auth, req) => {
      const input = transferQuery.parse(req.query);
      return paged(service.listTransfers(auth, input), input);
    },
  },
  {
    method: "get",
    path: "/inventory/transfers/:id",
    operationId: "getInventoryTransfer",
    summary: "Read an allocation ticket",
    response: transfer,
    run: (service, auth, req) => data(service.getTransfer(auth, id(req))),
  },
  {
    method: "post",
    path: "/inventory/transfers",
    operationId: "createInventoryTransfer",
    summary: "Create a draft allocation to a branch counter",
    body: w.transferCreate,
    response: transfer,
    status: 201,
    run: (service, auth, req) =>
      data(service.createTransfer(auth, w.transferCreate.parse(req.body))),
  },
  transition(
    "/inventory/transfers/:id/request-dispatch",
    "requestInventoryTransferDispatch",
    "Request source warehouse dispatch",
    transfer,
    (service, auth, id, input) => service.requestTransfer(auth, id, input),
  ),
  transition(
    "/inventory/transfers/:id/dispatch",
    "dispatchInventoryTransfer",
    "Deduct source stock once and mark in transit",
    transfer,
    (service, auth, id, input) => service.dispatchTransfer(auth, id, input),
  ),
  {
    method: "post",
    path: "/inventory/transfers/:id/receive",
    operationId: "receiveInventoryTransfer",
    summary: "Receive actual quantities at destination with discrepancy reasons",
    body: w.transferReceiveCommand,
    response: transfer,
    run: (service, auth, req) =>
      data(service.receiveTransfer(auth, id(req), w.transferReceiveCommand.parse(req.body))),
  },
  {
    method: "get",
    path: "/inventory/plans",
    operationId: "listInventoryPlans",
    summary: "Read scoped shift distribution plans",
    query: planQuery,
    response: plan,
    paginated: true,
    run: (service, auth, req) => {
      const input = planQuery.parse(req.query);
      return paged(service.listPlans(auth, input), input);
    },
  },
  {
    method: "post",
    path: "/inventory/plans",
    operationId: "createInventoryPlan",
    summary: "Create a distribution plan",
    body: w.planCreate,
    response: plan,
    status: 201,
    run: (service, auth, req) => data(service.createPlan(auth, w.planCreate.parse(req.body))),
  },
  transition(
    "/inventory/plans/:id/submit",
    "submitInventoryPlan",
    "Submit a draft distribution plan",
    plan,
    (service, auth, id, input) => service.submitPlan(auth, id, input),
  ),
  {
    method: "post",
    path: "/inventory/plans/:id/approve",
    operationId: "approveInventoryPlan",
    summary: "Approve another staff member's plan quantities",
    body: w.planApproval,
    response: plan,
    run: (service, auth, req) =>
      data(service.approvePlan(auth, id(req), w.planApproval.parse(req.body))),
  },
  {
    method: "get",
    path: "/inventory/fixed-plans",
    operationId: "listInventoryFixedPlans",
    summary: "Read fixed daily distribution quantities",
    query: s.stockQuery,
    response: fixed,
    paginated: true,
    run: (service, auth, req) => {
      const input = s.stockQuery.parse(req.query);
      return paged(service.listFixedPlans(auth, input), input);
    },
  },
  {
    method: "put",
    path: "/inventory/fixed-plans",
    operationId: "saveInventoryFixedPlan",
    summary: "Set fixed daily distribution quantities",
    body: w.fixedPlan,
    response: fixed,
    run: (service, auth, req) => data(service.saveFixedPlan(auth, w.fixedPlan.parse(req.body))),
  },
  {
    method: "get",
    path: "/inventory/plan-overrides",
    operationId: "listInventoryPlanOverrides",
    summary: "Read temporary distribution supplements",
    query: overrideQuery,
    response: override,
    paginated: true,
    run: (service, auth, req) => {
      const input = overrideQuery.parse(req.query);
      return paged(service.listOverrides(auth, input), input);
    },
  },
  {
    method: "post",
    path: "/inventory/plan-overrides",
    operationId: "createInventoryPlanOverride",
    summary: "Add a dated temporary supplement without changing fixed plans",
    body: w.overrideCreate,
    response: override,
    status: 201,
    run: (service, auth, req) =>
      data(service.createOverride(auth, w.overrideCreate.parse(req.body))),
  },
  transition(
    "/inventory/plan-overrides/:id/expire",
    "expireInventoryPlanOverride",
    "End a temporary supplement",
    override,
    (service, auth, id, input) => service.expireOverride(auth, id, input),
  ),
  transition(
    "/inventory/plan-overrides/:id/promote",
    "promoteInventoryPlanOverride",
    "Promote a temporary supplement to fixed quantities once",
    override,
    (service, auth, id, input) => service.promoteOverride(auth, id, input),
  ),
  {
    method: "get",
    path: "/inventory/settings",
    operationId: "getInventorySettings",
    summary: "Read inventory and purchase configuration",
    response: settings,
    query: w.receivingLookup.partial(),
    run: (service, auth, req) =>
      data(
        service.getSettings(
          auth,
          Object.keys(req.query).length ? w.receivingLookup.parse(req.query) : undefined,
        ),
      ),
  },
  {
    method: "put",
    path: "/inventory/settings",
    operationId: "saveInventorySettings",
    summary: "Update versioned inventory and purchase configuration (ADMIN)",
    body: w.settingsUpdate,
    response: settings,
    run: (service, auth, req) => data(service.saveSettings(auth, w.settingsUpdate.parse(req.body))),
  },
  {
    method: "get",
    path: "/inventory/reconciliations",
    operationId: "listInventoryReconciliations",
    summary: "Read scoped shift reconciliations",
    query: planQuery,
    response: reconciliation,
    paginated: true,
    run: (service, auth, req) => {
      const input = planQuery.parse(req.query);
      return paged(service.listReconciliations(auth, input), input);
    },
  },
  {
    method: "get",
    path: "/inventory/reconciliations/:id",
    operationId: "getInventoryReconciliation",
    summary: "Read reconciliation count snapshots",
    response: reconciliation.extend({ counts: z.array(s.countView.nullable()) }),
    run: (service, auth, req) => data(service.getReconciliation(auth, id(req))),
  },
  {
    method: "post",
    path: "/inventory/reconciliations",
    operationId: "createInventoryReconciliation",
    summary: "Save branch shift reconciliation snapshots",
    body: w.reconciliationCreate,
    response: reconciliation,
    status: 201,
    run: (service, auth, req) =>
      data(service.createReconciliation(auth, w.reconciliationCreate.parse(req.body))),
  },
  transition(
    "/inventory/reconciliations/:id/submit",
    "submitInventoryReconciliation",
    "Submit shift reconciliation for approval",
    reconciliation,
    (service, auth, id, input) => service.submitReconciliation(auth, id, input),
  ),
  transition(
    "/inventory/reconciliations/:id/approve",
    "approveInventoryReconciliation",
    "Apply all count variances atomically and lock reconciliation",
    reconciliation,
    (service, auth, id, input) => service.approveReconciliation(auth, id, input),
  ),
  {
    method: "get",
    path: "/inventory/distribution-history",
    operationId: "listInventoryDistributionHistory",
    summary: "Read actual distribution history",
    query: transferQuery,
    response: transfer,
    paginated: true,
    run: (service, auth, req) => {
      const input = transferQuery.parse(req.query);
      return paged(service.transferHistory(auth, input), input);
    },
  },
  {
    method: "get",
    path: "/inventory/reports/purchases",
    operationId: "getInventoryPurchaseReport",
    summary: "Read purchase totals, supplier turnover and debt from real orders",
    query: purchaseQuery,
    response: z.object({
      orderCount: z.number().int(),
      total: z.string(),
      paid: z.string(),
      debt: z.string(),
      creditVnd: z.string(),
      refundedVnd: z.string(),
      refundDueVnd: z.string(),
      suppliers: z.array(
        z.object({
          supplierId: z.uuid(),
          orderCount: z.number().int(),
          total: z.string(),
          debt: z.string(),
          paid: z.string(),
          creditVnd: z.string(),
          refundedVnd: z.string(),
          refundDueVnd: z.string(),
        }),
      ),
    }),
    run: (service, auth, req) =>
      data(service.procurementReport(auth, purchaseQuery.parse(req.query))),
  },
];
