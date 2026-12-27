import { Router, type RequestHandler } from "express";
import type { Config } from "../../../config/env.js";
import { forbidden, unauthorized } from "../../../shared/application/errors.js";
import type { AuthService } from "../../auth-users/index.js";
import type { OrderService } from "../application/order.service.js";
import { createOrderController } from "./order.controller.js";

/** Order routes (doc/modules/order/03-api-contract.md §2). */
export function createOrderRouter(
  service: OrderService,
  auth: AuthService,
  config: Pick<Config, "origins">,
) {
  const router = Router();
  const c = createOrderController(service);

  const optionalAuth: RequestHandler = async (req, res, next) => {
    const header = req.get("authorization");
    if (header !== undefined) {
      if (!header.startsWith("Bearer ") || header.length > 4096) throw unauthorized();
      res.locals.auth = await auth.authenticate(header.slice(7));
    }
    next();
  };
  const protect: RequestHandler = async (req, res, next) => {
    if (!req.get("authorization")) throw unauthorized();
    await optionalAuth(req, res, next);
  };
  /** Writes: trusted browser origin + custom header (same boundary as AU/BR/CA). */
  const browserBoundary: RequestHandler = (req, _res, next) => {
    const origin = req.get("origin");
    if (!origin || !config.origins.includes(origin) || req.get("x-requested-with") !== "MilktyWay")
      throw forbidden();
    next();
  };
  const publicLimit =
    (maximum: number): RequestHandler =>
    async (req, _res, next) => {
      await auth.limit(`http:${req.ip ?? "unknown"}:${req.method}:${req.path}`, maximum, 60);
      next();
    };

  router.use(
    [
      "/orders",
      "/pos/orders",
      "/pos/drafts",
      "/kitchen",
      "/customers/me/orders",
      "/order-cancel-requests",
      "/invoices",
      "/complaints",
      "/customers/me/complaints",
      "/returns",
    ],
    (_req, res, next) => {
      res.set("Cache-Control", "no-store");
      next();
    },
  );

  // Public / customer (Q1, C1–C4)
  router.post("/orders/quote", publicLimit(120), optionalAuth, c.quote);
  router.post("/orders", browserBoundary, publicLimit(30), optionalAuth, c.createOnline);
  router.get("/customers/me/complaints", protect, c.myComplaints);
  router.post("/customers/me/complaints", browserBoundary, protect, c.createComplaint);
  router.get("/customers/me/complaints/:complaintId", protect, c.myComplaint);
  router.get("/customers/me/orders", protect, c.myOrders);
  router.get("/customers/me/orders/:orderId", protect, c.myOrder);
  router.post(
    "/customers/me/orders/:orderId/cancel-requests",
    browserBoundary,
    protect,
    c.requestCancel,
  );

  // Staff (S1–S12)
  router.post("/pos/orders", browserBoundary, protect, c.createPos);
  router.get("/pos/drafts", protect, c.listDrafts);
  router.post("/pos/drafts", browserBoundary, protect, c.holdDraft);
  router.get("/pos/drafts/:draftId", protect, c.getDraft);
  router.patch("/pos/drafts/:draftId", browserBoundary, protect, c.updateDraft);
  router.post("/pos/drafts/:draftId/resume", browserBoundary, protect, c.resumeDraft);
  router.post("/pos/drafts/:draftId/discard", browserBoundary, protect, c.discardDraft);
  router.get("/orders", protect, c.list);
  router.get("/orders/counts", protect, c.counts);
  router.get("/orders/:idOrCode", protect, c.get);
  router.post("/orders/:orderId/accept", browserBoundary, protect, c.accept);
  router.post("/orders/:orderId/reject", browserBoundary, protect, c.reject);
  router.post("/orders/:orderId/progress", browserBoundary, protect, c.progress);
  router.post("/orders/:orderId/cancel", browserBoundary, protect, c.cancel);
  router.post("/orders/:orderId/invoice", browserBoundary, protect, c.issueInvoice);
  router.get("/orders/:orderId/invoice", protect, c.orderInvoice);
  router.get("/invoices", protect, c.listInvoices);
  router.get("/orders/:orderId/returnable-items", protect, c.returnableItems);
  router.get("/returns", protect, c.listReturns);
  router.post("/returns", browserBoundary, protect, c.createReturn);
  router.get("/returns/:returnId", protect, c.getReturn);
  router.post("/returns/:returnId/decision", browserBoundary, protect, c.decideReturn);
  router.post("/returns/:returnId/complete", browserBoundary, protect, c.completeReturn);
  router.get("/complaints", protect, c.listComplaints);
  router.get("/complaints/:complaintId", protect, c.getComplaint);
  router.post("/complaints/:complaintId/respond", browserBoundary, protect, c.respondComplaint);
  router.get("/invoices/:invoiceId", protect, c.getInvoice);
  router.get("/kitchen/queue", protect, c.kitchen);
  router.get("/order-cancel-requests", protect, c.cancelRequests);
  router.post(
    "/order-cancel-requests/:requestId/approve",
    browserBoundary,
    protect,
    c.approveCancelRequest,
  );
  router.post(
    "/order-cancel-requests/:requestId/reject",
    browserBoundary,
    protect,
    c.rejectCancelRequest,
  );
  return router;
}
