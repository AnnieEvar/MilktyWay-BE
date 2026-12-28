import type { Request, Response } from "express";
import { unauthorized } from "../../../shared/application/errors.js";
import type { AuthContext } from "../../../shared/application/auth-context.js";
import type { OrderService } from "../application/order.service.js";
import { isUuid } from "../domain/identity.js";
import { orError } from "../domain/order.js";
import * as schemas from "./order.schema.js";

const context = (res: Response): AuthContext => {
  if (!res.locals.auth) throw unauthorized();
  return res.locals.auth;
};
const optionalContext = (res: Response): AuthContext | undefined => res.locals.auth;
const param = (req: Request, name: string) => schemas.idSchema.parse(req.params[name]);

/** D-O13: one UUID per click on "place order", kept across retries. */
function idempotencyKey(req: Request) {
  const key = req.get("idempotency-key")?.trim();
  if (!key || !isUuid(key))
    throw orError(
      400,
      "OR_IDEMPOTENCY_KEY_REQUIRED",
      "Thiếu hoặc sai định dạng header Idempotency-Key (UUID).",
    );
  return key.toLowerCase();
}

export function createOrderController(service: OrderService) {
  return {
    // --- Public / customer -------------------------------------------------
    async quote(req: Request, res: Response) {
      const input = schemas.quoteSchema.parse(req.body);
      res.json({ data: await service.quote(optionalContext(res), input) });
    },
    async createOnline(req: Request, res: Response) {
      const key = idempotencyKey(req);
      const input = schemas.onlineOrderSchema.parse(req.body);
      const { order, created } = await service.createOnlineOrder(optionalContext(res), key, input);
      res.status(created ? 201 : 200).json({ data: order });
    },
    async myOrders(req: Request, res: Response) {
      const query = schemas.customerOrdersQuerySchema.parse(req.query);
      const result = await service.customerOrders(context(res), query);
      res.json({
        data: result.items,
        meta: {
          page: query.page,
          pageSize: query.pageSize,
          total: result.total,
          counts: result.counts,
        },
      });
    },
    async myOrder(req: Request, res: Response) {
      res.json({ data: await service.customerOrder(context(res), param(req, "orderId")) });
    },

    // --- Staff ---------------------------------------------------------------
    async createPos(req: Request, res: Response) {
      const key = idempotencyKey(req);
      const input = schemas.posOrderSchema.parse(req.body);
      const { order, created } = await service.createPosOrder(context(res), key, input);
      res.status(created ? 201 : 200).json({ data: order });
    },
    async list(req: Request, res: Response) {
      const query = schemas.orderListQuerySchema.parse(req.query);
      const result = await service.listOrders(context(res), query);
      res.json({
        data: result.items,
        meta: {
          page: query.page,
          pageSize: query.pageSize,
          total: result.total,
          ...(result.summary ? { summary: result.summary } : {}),
        },
      });
    },
    async get(req: Request, res: Response) {
      const idOrCode = String(req.params.idOrCode ?? "").trim();
      if (!idOrCode || idOrCode.length > 40)
        throw orError(404, "RESOURCE_NOT_FOUND", "Resource not found.");
      res.json({ data: await service.getOrder(context(res), idOrCode) });
    },
    async counts(req: Request, res: Response) {
      const { branchId } = schemas.branchQuerySchema.parse(req.query);
      res.json({ data: await service.counts(context(res), branchId) });
    },
    async kitchen(req: Request, res: Response) {
      const { branchId } = schemas.branchQuerySchema.parse(req.query);
      const result = await service.kitchenQueue(context(res), branchId);
      res.json({ data: result.items, meta: { generatedAt: result.generatedAt } });
    },
    async accept(req: Request, res: Response) {
      const input = schemas.acceptSchema.parse(req.body);
      res.json({ data: await service.acceptOrder(context(res), param(req, "orderId"), input) });
    },
    async reject(req: Request, res: Response) {
      const input = schemas.rejectSchema.parse(req.body);
      res.json({ data: await service.rejectOrder(context(res), param(req, "orderId"), input) });
    },
    async progress(req: Request, res: Response) {
      const input = schemas.progressSchema.parse(req.body);
      res.json({ data: await service.progressOrder(context(res), param(req, "orderId"), input) });
    },
    async cancel(req: Request, res: Response) {
      const input = schemas.cancelSchema.parse(req.body);
      res.json({ data: await service.cancelOrder(context(res), param(req, "orderId"), input) });
    },
    async requestCancel(req: Request, res: Response) {
      const input = schemas.cancelRequestSchema.parse(req.body);
      res
        .status(201)
        .json({ data: await service.requestCancel(context(res), param(req, "orderId"), input) });
    },
    async cancelRequests(req: Request, res: Response) {
      const query = schemas.cancelRequestListQuerySchema.parse(req.query);
      const result = await service.listCancelRequests(context(res), query);
      res.json({
        data: result.items,
        meta: { page: query.page, pageSize: query.pageSize, total: result.total },
      });
    },
    async approveCancelRequest(req: Request, res: Response) {
      const input = schemas.approveCancelRequestSchema.parse(req.body ?? {});
      res.json({
        data: await service.approveCancelRequest(context(res), param(req, "requestId"), input),
      });
    },
    async rejectCancelRequest(req: Request, res: Response) {
      const input = schemas.rejectCancelRequestSchema.parse(req.body);
      res.json({
        data: await service.rejectCancelRequest(context(res), param(req, "requestId"), input),
      });
    },
    // --- OR-3 invoices ---------------------------------------------------------
    async issueInvoice(req: Request, res: Response) {
      const { buyer } = schemas.issueInvoiceSchema.parse(req.body ?? {});
      const result = await service.issueInvoice(context(res), param(req, "orderId"), {
        name: buyer?.name ?? null,
        taxCode: buyer?.taxCode ?? null,
        address: buyer?.address ?? null,
        email: buyer?.email ?? null,
      });
      res.status(result.created ? 201 : 200).json({ data: result.invoice });
    },
    async orderInvoice(req: Request, res: Response) {
      res.json({ data: await service.orderInvoice(context(res), param(req, "orderId")) });
    },
    async listInvoices(req: Request, res: Response) {
      const query = schemas.invoiceListQuerySchema.parse(req.query);
      const result = await service.listInvoices(context(res), query);
      res.json({
        data: result.items,
        meta: { page: query.page, pageSize: query.pageSize, total: result.total },
      });
    },
    async getInvoice(req: Request, res: Response) {
      const idOrCode = String(req.params.invoiceId ?? "").trim();
      if (!idOrCode || idOrCode.length > 40)
        throw orError(404, "RESOURCE_NOT_FOUND", "Resource not found.");
      res.json({ data: await service.getInvoice(context(res), idOrCode) });
    },
    // --- B05 complaints --------------------------------------------------------
    async createComplaint(req: Request, res: Response) {
      const input = schemas.createComplaintSchema.parse(req.body);
      res.status(201).json({ data: await service.createComplaint(context(res), input) });
    },
    async myComplaints(req: Request, res: Response) {
      const query = schemas.complaintPageSchema.parse(req.query);
      const result = await service.myComplaints(context(res), query);
      res.json({
        data: result.items,
        meta: { page: query.page, pageSize: query.pageSize, total: result.total },
      });
    },
    async myComplaint(req: Request, res: Response) {
      res.json({ data: await service.myComplaint(context(res), param(req, "complaintId")) });
    },
    async listComplaints(req: Request, res: Response) {
      const query = schemas.complaintListQuerySchema.parse(req.query);
      const result = await service.listComplaints(context(res), query);
      res.json({
        data: result.items,
        meta: { page: query.page, pageSize: query.pageSize, total: result.total },
      });
    },
    async getComplaint(req: Request, res: Response) {
      res.json({ data: await service.getComplaint(context(res), param(req, "complaintId")) });
    },
    async respondComplaint(req: Request, res: Response) {
      const input = schemas.respondComplaintSchema.parse(req.body);
      res.json({
        data: await service.respondComplaint(context(res), param(req, "complaintId"), input),
      });
    },
    // --- POS-01–06 held carts ---------------------------------------------------
    async holdDraft(req: Request, res: Response) {
      // Optional here: a retried hold with the same key returns the same cart.
      const header = req.get("idempotency-key")?.trim();
      const key = header ? idempotencyKey(req) : null;
      const input = schemas.createDraftSchema.parse(req.body);
      const { draft, created } = await service.holdDraft(context(res), key, input);
      res.status(created ? 201 : 200).json({ data: draft });
    },
    async listDrafts(req: Request, res: Response) {
      const query = schemas.draftListQuerySchema.parse(req.query);
      const result = await service.listDrafts(context(res), query);
      res.json({
        data: result.items,
        meta: { page: query.page, pageSize: query.pageSize, total: result.total },
      });
    },
    async getDraft(req: Request, res: Response) {
      res.json({ data: await service.getDraft(context(res), param(req, "draftId")) });
    },
    async updateDraft(req: Request, res: Response) {
      const body = schemas.updateDraftSchema.parse(req.body);
      const input = Object.fromEntries(
        Object.entries(body).filter(([, value]) => value !== undefined),
      ) as Parameters<OrderService["updateDraft"]>[2];
      res.json({ data: await service.updateDraft(context(res), param(req, "draftId"), input) });
    },
    async resumeDraft(req: Request, res: Response) {
      const input = schemas.resumeDraftSchema.parse(req.body);
      res.json({ data: await service.resumeDraft(context(res), param(req, "draftId"), input) });
    },
    async discardDraft(req: Request, res: Response) {
      const input = schemas.discardDraftSchema.parse(req.body);
      res.json({ data: await service.discardDraft(context(res), param(req, "draftId"), input) });
    },
    // --- RET-01..06 line returns ------------------------------------------------
    async returnableItems(req: Request, res: Response) {
      res.json({ data: await service.returnableItems(context(res), param(req, "orderId")) });
    },
    async createReturn(req: Request, res: Response) {
      // Optional: a retry with the same key and body returns the same return (200).
      const key = req.get("idempotency-key")?.trim() ? idempotencyKey(req) : null;
      const input = schemas.createReturnSchema.parse(req.body);
      const { view, created } = await service.createReturn(context(res), key, input);
      res.status(created ? 201 : 200).json({ data: view });
    },
    async listReturns(req: Request, res: Response) {
      const query = schemas.returnListQuerySchema.parse(req.query);
      const result = await service.listReturns(context(res), query);
      res.json({
        data: result.items,
        meta: { page: query.page, pageSize: query.pageSize, total: result.total },
      });
    },
    async getReturn(req: Request, res: Response) {
      res.json({ data: await service.getReturn(context(res), param(req, "returnId")) });
    },
    async decideReturn(req: Request, res: Response) {
      const input = schemas.decideReturnSchema.parse(req.body);
      res.json({ data: await service.decideReturn(context(res), param(req, "returnId"), input) });
    },
    async completeReturn(req: Request, res: Response) {
      const input = schemas.completeReturnSchema.parse(req.body);
      res.json({ data: await service.completeReturn(context(res), param(req, "returnId"), input) });
    },
  };
}
