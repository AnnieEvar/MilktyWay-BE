import { Router, type RequestHandler } from "express";
import type { AuthService } from "../../auth-users/index.js";
import type { CatalogService } from "../application/catalog.service.js";
import { createCatalogController } from "./catalog.controller.js";

/** Public menu and pricing routes (API contract P1–P3). Staff routes are added in later phases. */
export function createCatalogRouter(service: CatalogService, auth: AuthService) {
  const router = Router();
  const controller = createCatalogController(service);
  const publicLimit =
    (maximum: number): RequestHandler =>
    async (req, _res, next) => {
      await auth.limit(`http:${req.ip ?? "unknown"}:${req.path}`, maximum, 60);
      next();
    };
  router.use("/catalog", (_req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });
  router.get("/catalog/menu", publicLimit(120), controller.menu);
  router.get("/catalog/menu/products/:productId", publicLimit(240), controller.menuProduct);
  router.post("/catalog/price-quotes", publicLimit(120), controller.priceQuote);
  return router;
}
