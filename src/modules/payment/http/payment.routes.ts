import type { SalesReturnRecord } from "../application/ports/payment.repository.js";
import * as returns from "../domain/sales-return.js";
import { paymentId, paymentKey } from "./payment.schema.js";
import { paError } from "../domain/payment.js";
import { Router, type Response, type RequestHandler } from "express";
import type { Config } from "../../../config/env.js";
import { forbidden, notFound, unauthorized } from "../../../shared/application/errors.js";
import type { AuthService } from "../../auth-users/index.js";
import type { PaymentService } from "../application/payment.service.js";
import { createPaymentController } from "./payment.controller.js";
import { mockCheckoutCss, mockCheckoutHtml, mockCheckoutJs } from "./mock-checkout.js";

export function createPaymentRouter(service: PaymentService, auth: AuthService, config: Config) {
  const router = Router();
  const c = createPaymentController(service);
  const optionalAuth: RequestHandler = async (req, res, next) => {
    const header = req.get("authorization");
    if (header !== undefined) {
      if (!header.startsWith("Bearer ") || header.length > 4096) throw unauthorized();
      res.locals.auth = await auth.authenticate(header.slice(7));
    }
    next();
  };
  const protect: RequestHandler = (req, _res, next) => {
    if (!req.get("authorization")) throw unauthorized();
    next();
  };
  const boundary: RequestHandler = (req, _res, next) => {
    const origin = req.get("origin");
    if (!origin || !config.origins.includes(origin) || req.get("x-requested-with") !== "MilktyWay")
      throw forbidden();
    next();
  };
  const limit: RequestHandler = async (req, _res, next) => {
    await auth.limit(`payment:${req.ip ?? "unknown"}`, 120, 60);
    next();
  };
  router.use(
    [
      "/payments",
      "/returns",
      "/orders/:id/returnable-items",
      "/orders/:orderId/payments",
      "/cash-shifts/:shiftId/reconciliation",
    ],
    (_req, res, next) => {
      res.set("Cache-Control", "no-store");
      next();
    },
  );
  // This endpoint uses a payment capability instead of session cookies. The demo shell is
  // same-origin with the API; it does not need to be listed among the frontend CORS origins.
  router.post(
    "/payments/:paymentId/mock",
    limit,
    (req, _res, next) => {
      if (!config.PAYMENT_MOCK_ENABLED) throw notFound();
      const origin = req.get("origin");
      if (
        !origin ||
        (origin !== config.PAYMENT_PUBLIC_URL && !config.origins.includes(origin)) ||
        req.get("x-requested-with") !== "MilktyWay"
      )
        throw forbidden();
      next();
    },
    c.mock,
  );
  router.post("/orders/:orderId/payments", boundary, limit, optionalAuth, c.create);
  router.get("/orders/:orderId/payments", limit, optionalAuth, c.list);
  router.get("/payments/:paymentId", limit, optionalAuth, c.get);
  router.post("/payments/:paymentId/confirm", boundary, protect, optionalAuth, c.confirm);
  router.post("/payments/:paymentId/verify", boundary, protect, optionalAuth, c.verify);
  router.post("/payments/:paymentId/cancel", boundary, limit, optionalAuth, c.cancel);
  router.post("/payments/:paymentId/refunds", boundary, protect, optionalAuth, c.refund);
  router.get("/cash-shifts/:shiftId/reconciliation", protect, optionalAuth, c.reconciliation);
  const context = (res: Response) => {
    if (!res.locals.auth) throw unauthorized();
    return res.locals.auth;
  };
  const returnView = (row: SalesReturnRecord) => {
    // Internal replay fields are omitted when the JSON response is serialized.
    const view = { ...row, requestHash: undefined, idempotencyKey: undefined };
    return {
      ...view,
      code: "RT-" + row.id,
      differenceVnd: row.replacementValueVnd - row.returnValueVnd,
      pendingSteps:
        row.status === "PENDING" ? ["DECISION"] : row.status === "APPROVED" ? ["SETTLEMENT"] : [],
    };
  };
  const staffRead = [protect, optionalAuth];
  const staffWrite = [boundary, limit, protect, optionalAuth];
  router.get("/orders/:id/returnable-items", ...staffRead, async (req, res) => {
    res.json({ data: await service.returnableItems(context(res), paymentId.parse(req.params.id)) });
  });
  router.get("/returns", ...staffRead, async (req, res) => {
    const page = await service.listReturns(context(res), returns.returnList.parse(req.query));
    res.json({ ...page, data: page.data.map(returnView) });
  });
  router.post("/returns", ...staffWrite, async (req, res) => {
    const key = paymentKey.safeParse(req.get("idempotency-key"));
    if (!key.success)
      throw paError("PA_IDEMPOTENCY_KEY_REQUIRED", "Supply a UUID Idempotency-Key.", 400);
    const result = await service.createReturn(
      context(res),
      returns.createReturn.parse(req.body),
      key.data,
    );
    res.status(result.created ? 201 : 200).json({ data: returnView(result.document) });
  });
  router.get("/returns/:id", ...staffRead, async (req, res) => {
    res.json({
      data: returnView(await service.getReturn(context(res), paymentId.parse(req.params.id))),
    });
  });
  router.post("/returns/:id/decision", ...staffWrite, async (req, res) => {
    res.json({
      data: returnView(
        await service.decideReturn(
          context(res),
          paymentId.parse(req.params.id),
          returns.decision.parse(req.body),
        ),
      ),
    });
  });
  router.post("/returns/:id/complete", ...staffWrite, async (req, res) => {
    res.json({
      data: returnView(
        await service.completeReturn(
          context(res),
          paymentId.parse(req.params.id),
          returns.complete.parse(req.body),
        ),
      ),
    });
  });
  return router;
}

export function createMockCheckoutRouter(config: Config) {
  const router = Router();
  router.use("/payments/mock", (_req, res, next) => {
    if (!config.PAYMENT_MOCK_ENABLED) throw notFound();
    res.set({
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
      "Content-Security-Policy":
        "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
    });
    next();
  });
  router.get("/payments/mock/app.js", (_req, res) =>
    res.type("application/javascript").send(mockCheckoutJs),
  );
  router.get("/payments/mock/style.css", (_req, res) => res.type("text/css").send(mockCheckoutCss));
  router.get("/payments/mock/:paymentId", (_req, res) => res.type("html").send(mockCheckoutHtml));
  return router;
}
