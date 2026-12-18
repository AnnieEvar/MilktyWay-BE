import { Router, type RequestHandler } from "express";
import type { Config } from "../../../config/env.js";
import { forbidden, unauthorized } from "../../../shared/application/errors.js";
import type { AuthService } from "../../auth-users/index.js";
import type { ReportServices } from "../index.js";
import { createReportController } from "./report.controller.js";

/** Report and expense routes (doc/modules/report/03-api-contract.md §2). */
export function createReportRouter(
  services: ReportServices,
  auth: AuthService,
  config: Pick<Config, "origins">,
) {
  const router = Router();
  const c = createReportController(services);

  const protect: RequestHandler = async (req, res, next) => {
    const header = req.get("authorization");
    if (!header?.startsWith("Bearer ") || header.length > 4096) throw unauthorized();
    res.locals.auth = await auth.authenticate(header.slice(7));
    next();
  };
  /** Writes: trusted browser origin + custom header (same boundary as the other modules). */
  const write: RequestHandler[] = [
    (req, _res, next) => {
      const origin = req.get("origin");
      if (
        !origin ||
        !config.origins.includes(origin) ||
        req.get("x-requested-with") !== "MilktyWay"
      )
        throw forbidden();
      next();
    },
    protect,
  ];

  router.use(["/reports", "/expenses"], (_req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });

  router.get("/reports/dashboard", protect, c.dashboard);
  router.get("/reports/sales", protect, c.sales);
  router.get("/reports/products", protect, c.products);
  router.get("/reports/promotions", protect, c.promotions);
  router.get("/reports/customers", protect, c.customers);
  router.get("/reports/profit-loss", protect, c.profitLoss);
  router.get("/reports/export", protect, c.export);

  router.get("/expenses", protect, c.listExpenses);
  router.post("/expenses", ...write, c.createExpense);
  router.patch("/expenses/:expenseId", ...write, c.updateExpense);
  router.delete("/expenses/:expenseId", ...write, c.deleteExpense);
  router.post("/expenses/:expenseId/approve", ...write, c.approveExpense);
  router.post("/expenses/:expenseId/reject", ...write, c.rejectExpense);
  router.post("/expenses/:expenseId/void", ...write, c.voidExpense);
  return router;
}
