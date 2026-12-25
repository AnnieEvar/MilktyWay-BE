import { z } from "zod";
import type { Request } from "express";
import type { AuthContext } from "../../../shared/application/auth-context.js";
import type { InventoryService } from "../application/inventory.service.js";
import { dataResponse, jsonSchema, operation } from "../../../shared/http/openapi.js";
import { idSchema } from "./inventory.schema.js";
import * as s from "./stock.schema.js";

export interface InventoryEndpoint {
  method: "get" | "post" | "patch" | "put" | "delete";
  path: string;
  operationId: string;
  summary: string;
  body?: z.ZodType;
  query?: z.ZodType;
  response: z.ZodType;
  paginated?: boolean;
  status?: number;
  description?: string;
  run(service: InventoryService, auth: AuthContext, req: Request): Promise<unknown>;
}
const id = (req: Request) => idSchema.parse(req.params.id);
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
export const stockEndpoints: InventoryEndpoint[] = [
  {
    method: "get",
    path: "/inventory/threshold-mutes",
    operationId: "listInventoryThresholdMutes",
    summary: "Read scoped threshold-alert suppression rules and undo state",
    query: s.stockQuery,
    response: s.thresholdMuteView,
    paginated: true,
    run: (service, auth, req) => {
      const input = s.stockQuery.parse(req.query);
      return paged(service.listThresholdMutes(auth, input), input);
    },
  },
  {
    method: "put",
    path: "/inventory/threshold-mutes",
    operationId: "saveInventoryThresholdMute",
    summary: "Suppress or restore a warehouse/global low-stock alert with a reason",
    body: s.thresholdMute,
    response: s.thresholdMuteView,
    run: (service, auth, req) =>
      data(service.saveThresholdMute(auth, s.thresholdMute.parse(req.body))),
  },
  {
    method: "get",
    path: "/inventory/transfer-destinations",
    operationId: "listInventoryTransferDestinations",
    summary: "List active kitchen/counter destinations as reference data without stock",
    response: z.array(s.warehouseView),
    run: (service, auth) => data(service.transferDestinations(auth)),
  },
  {
    method: "post",
    path: "/inventory/warehouses",
    operationId: "createInventoryWarehouse",
    summary: "Create a central warehouse, preparation kitchen or branch counter (ADMIN)",
    body: s.createWarehouse,
    response: s.warehouseView,
    status: 201,
    run: (service, auth, req) =>
      data(service.createWarehouse(auth, s.createWarehouse.parse(req.body))),
  },
  {
    method: "get",
    path: "/inventory/count-sheet",
    operationId: "getInventoryCountSheet",
    summary: "Read countable lots with stock quantities hidden in blind mode",
    query: s.lotQuery,
    response: s.lotView
      .omit({ reservedQuantity: true, unitCost: true })
      .extend({ quantity: z.string().nullable() }),
    paginated: true,
    run: (service, auth, req) => {
      const input = s.lotQuery.parse(req.query);
      return paged(service.countSheet(auth, input), input);
    },
  },
  {
    method: "get",
    path: "/inventory/warehouses",
    operationId: "listInventoryWarehouses",
    summary: "List warehouses within staff scope",
    response: z.array(s.warehouseView),
    run: (service, auth) => data(service.listWarehouses(auth)),
  },
  {
    method: "get",
    path: "/inventory/unit-conversions",
    operationId: "listInventoryConversions",
    summary: "Read unit conversions",
    response: z.array(s.conversionView),
    run: (service, auth) => data(service.listConversions(auth)),
  },
  {
    method: "post",
    path: "/inventory/unit-conversions",
    operationId: "createInventoryConversion",
    summary: "Create a unit conversion (ADMIN)",
    body: s.createConversion,
    response: s.conversionView,
    status: 201,
    run: (service, auth, req) =>
      data(service.createConversion(auth, s.createConversion.parse(req.body))),
  },
  {
    method: "patch",
    path: "/inventory/unit-conversions/:id",
    operationId: "updateInventoryConversion",
    summary: "Update a conversion without recalculating stock (ADMIN)",
    body: s.updateConversion,
    response: s.conversionView,
    run: (service, auth, req) =>
      data(service.updateConversion(auth, id(req), s.updateConversion.parse(req.body))),
  },
  {
    method: "post",
    path: "/inventory/convert",
    operationId: "convertInventoryQuantity",
    summary: "Convert an ingredient quantity to its base unit",
    body: s.convert,
    response: z.object({
      quantity: z.string(),
      baseUnitId: z.uuid(),
      baseUnit: z.string(),
      factor: z.string(),
    }),
    run: (service, auth, req) => data(service.convert(auth, s.convert.parse(req.body))),
  },
  {
    method: "get",
    path: "/inventory/lots",
    operationId: "listInventoryLots",
    summary: "Search scoped lots in FEFO order",
    query: s.lotQuery,
    response: s.lotView,
    paginated: true,
    run: (service, auth, req) => {
      const input = s.lotQuery.parse(req.query);
      return paged(service.listLots(auth, input), input);
    },
  },
  {
    method: "get",
    path: "/inventory/lots/:id",
    operationId: "getInventoryLot",
    summary: "Read scoped lot and available quantity",
    response: s.lotView.extend({ available: z.string() }),
    run: (service, auth, req) => data(service.getLot(auth, id(req))),
  },
  {
    method: "patch",
    path: "/inventory/lots/:id/quality",
    operationId: "updateInventoryLotQuality",
    summary: "Quarantine, release or lock a lot",
    body: s.quality,
    response: s.lotView,
    run: (service, auth, req) =>
      data(service.updateLotQuality(auth, id(req), s.quality.parse(req.body))),
  },
  {
    method: "post",
    path: "/inventory/receipts",
    operationId: "receiveInventoryStock",
    summary: "Receive stock with a source document at central warehouse",
    body: s.receipt,
    response: s.receiptView,
    status: 201,
    description:
      "All quantities/costs use the ingredient base unit. Receipt code is unique; duplicate submission returns 409 without adding stock. Purchase-order receiving uses its dedicated endpoint.",
    run: (service, auth, req) => data(service.receiveStock(auth, s.receipt.parse(req.body))),
  },
  {
    method: "get",
    path: "/inventory/receipts",
    operationId: "listInventoryReceipts",
    summary: "Read scoped receipt history",
    query: s.stockQuery,
    response: s.receiptView,
    paginated: true,
    run: (service, auth, req) => {
      const input = s.stockQuery.parse(req.query);
      return paged(service.listReceipts(auth, input), input);
    },
  },
  {
    method: "get",
    path: "/inventory/balances",
    operationId: "listInventoryBalances",
    summary: "Read on-hand, available quantities and effective stock thresholds",
    query: s.stockQuery,
    response: s.balanceView,
    paginated: true,
    run: (service, auth, req) => {
      const input = s.stockQuery.parse(req.query);
      return paged(service.balances(auth, input), input);
    },
  },
  {
    method: "get",
    path: "/inventory/summary",
    operationId: "getInventorySummary",
    summary: "Read scoped low-stock, expiry and quarantine KPIs",
    query: s.summaryQuery,
    response: s.summaryView,
    run: (service, auth, req) => data(service.summary(auth, s.summaryQuery.parse(req.query))),
  },
  {
    method: "post",
    path: "/inventory/issues",
    operationId: "issueInventoryStock",
    summary: "Record actual usage or waste with optimistic locking",
    body: s.consume,
    response: s.movementView,
    status: 201,
    run: (service, auth, req) => data(service.consumeStock(auth, s.consume.parse(req.body))),
  },
  {
    method: "get",
    path: "/inventory/movements",
    operationId: "listInventoryMovements",
    summary: "Read scoped stock movement ledger",
    query: s.movementsQuery,
    response: s.movementView.extend({
      warehouseId: z.uuid(),
      lotCode: z.string(),
      baseUnit: z.string(),
      shift: z.string().nullable(),
      cashShiftId: z.uuid().nullable(),
    }),
    paginated: true,
    run: (service, auth, req) => {
      const input = s.movementsQuery.parse(req.query);
      return paged(service.listMovements(auth, input), input);
    },
  },
  {
    method: "post",
    path: "/inventory/counts",
    operationId: "createInventoryCount",
    summary: "Submit a count against the current lot snapshot",
    body: s.count,
    response: s.countView,
    status: 201,
    run: (service, auth, req) => data(service.createCount(auth, s.count.parse(req.body))),
  },
  {
    method: "get",
    path: "/inventory/counts",
    operationId: "listInventoryCounts",
    summary: "Read scoped counts",
    query: s.countQuery,
    response: s.countView,
    paginated: true,
    run: (service, auth, req) => {
      const input = s.countQuery.parse(req.query);
      return paged(service.listCounts(auth, input), input);
    },
  },
  {
    method: "post",
    path: "/inventory/counts/:id/approve",
    operationId: "approveInventoryCount",
    summary: "Approve another staff member's count and apply the variance",
    body: s.empty,
    response: s.countView,
    run: (service, auth, req) => {
      s.empty.parse(req.body);
      return data(service.approveCount(auth, id(req)));
    },
  },
  {
    method: "get",
    path: "/inventory/stock-policy",
    operationId: "getInventoryStockPolicy",
    summary: "Read warehouse threshold or global default",
    query: s.policyQuery,
    response: s.policyView,
    run: (service, auth, req) => data(service.getPolicy(auth, s.policyQuery.parse(req.query))),
  },
  {
    method: "put",
    path: "/inventory/stock-policy",
    operationId: "saveInventoryStockPolicy",
    summary: "Set warehouse threshold (ADMIN or scoped manager)",
    body: s.policy,
    response: s.policyView,
    run: (service, auth, req) => data(service.savePolicy(auth, s.policy.parse(req.body))),
  },
];

export function endpointOpenApi(endpoints: InventoryEndpoint[]) {
  const paths: Record<string, Record<string, ReturnType<typeof operation>>> = {};
  for (const endpoint of endpoints) {
    const path = `/api/v1${endpoint.path.replace(":id", "{id}")}`;
    const opts = {
      ...(endpoint.body ? { body: endpoint.body } : {}),
      ...(endpoint.query ? { query: endpoint.query } : {}),
      ...(endpoint.description ? { description: endpoint.description } : {}),
      ...(endpoint.status ? { status: endpoint.status } : {}),
      id: endpoint.path.includes(":id"),
      browser: endpoint.method !== "get",
      response: dataResponse(jsonSchema(endpoint.response), endpoint.paginated),
    };
    (paths[path] ??= {})[endpoint.method] = operation(
      "IN - Inventory",
      endpoint.operationId,
      endpoint.summary,
      opts,
    );
  }
  return paths;
}
