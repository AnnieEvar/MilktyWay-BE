import { Router, type RequestHandler } from "express";
import type { Config } from "../../../config/env.js";
import { forbidden, unauthorized } from "../../../shared/application/errors.js";
import type { AuthService } from "../../auth-users/index.js";
import type { InventoryService } from "../application/inventory.service.js";
import { createInventoryController } from "./inventory.controller.js";

export function createInventoryRouter(
  service: InventoryService,
  auth: AuthService,
  config: Pick<Config, "origins">,
) {
  const router = Router();
  const c = createInventoryController(service);
  const protect: RequestHandler = async (req, res, next) => {
    const header = req.get("authorization");
    if (!header?.startsWith("Bearer ") || header.length > 4096) throw unauthorized();
    res.locals.auth = await auth.authenticate(header.slice(7));
    next();
  };
  const browserBoundary: RequestHandler = (req, _res, next) => {
    const origin = req.get("origin");
    if (!origin || !config.origins.includes(origin) || req.get("x-requested-with") !== "MilktyWay")
      throw forbidden();
    next();
  };
  router.use("/inventory", (_req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });
  router.get("/inventory/units", protect, c.units);
  router.get("/inventory/items", protect, c.list);
  router.get("/inventory/items/:id", protect, c.get);
  router.post("/inventory/items", browserBoundary, protect, c.create);
  router.patch("/inventory/items/:id", browserBoundary, protect, c.update);
  return router;
}
