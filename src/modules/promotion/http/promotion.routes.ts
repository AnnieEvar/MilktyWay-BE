import { Router, type RequestHandler } from "express";
import type { Config } from "../../../config/env.js";
import { forbidden, unauthorized } from "../../../shared/application/errors.js";
import type { AuthService } from "../../auth-users/index.js";
import type { PromotionService } from "../application/promotion.service.js";
import { createPromotionController } from "./promotion.controller.js";

/** Promotion routes (doc/modules/promotion/03-api-contract.md §2). */
export function createPromotionRouter(
  service: PromotionService,
  auth: AuthService,
  config: Pick<Config, "origins">,
) {
  const router = Router();
  const c = createPromotionController(service);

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
  const publicLimit: RequestHandler = async (req, _res, next) => {
    await auth.limit(`http:${req.ip ?? "unknown"}:${req.method}:${req.path}`, 120, 60);
    next();
  };

  router.use("/promotions", (_req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });

  // Fixed paths before /:promotionId.
  router.get("/promotions/available", publicLimit, optionalAuth, c.available);
  router.post("/promotions/branch-scope", ...write, c.branchScope);
  router.get("/promotions", protect, c.list);
  router.post("/promotions", ...write, c.create);
  router.get("/promotions/:promotionId", protect, c.get);
  router.patch("/promotions/:promotionId", ...write, c.update);
  router.delete("/promotions/:promotionId", ...write, c.remove);
  router.post("/promotions/:promotionId/activate", ...write, c.activate);
  router.post("/promotions/:promotionId/end", ...write, c.end);
  router.get("/promotions/:promotionId/redemptions", protect, c.redemptions);

  // PM-2 members. GET/PATCH /customers/me stay in the auth router; fixed paths come first.
  router.use(["/customers", "/customers/me/loyalty"], (_req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });
  router.get("/customers/me/addresses", protect, c.myAddresses);
  router.post("/customers/me/addresses", ...write, c.addAddress);
  router.patch("/customers/me/addresses/:addressId", ...write, c.updateAddress);
  router.delete("/customers/me/addresses/:addressId", ...write, c.deleteAddress);
  router.get("/customers/me/favorites", protect, c.myFavorites);
  router.put("/customers/me/favorites/:productId", ...write, c.addFavorite);
  router.delete("/customers/me/favorites/:productId", ...write, c.removeFavorite);
  router.get("/customers/me/loyalty", protect, c.myLoyalty);
  router.get("/customers/me/loyalty/transactions", protect, c.myLoyaltyTransactions);
  router.get("/customers/lookup", protect, c.lookupMember);
  router.get("/customers", protect, c.listMembers);
  router.post("/customers", ...write, c.enrollMember);
  router.get("/customers/:customerId", protect, c.getMember);
  router.get("/customers/:customerId/loyalty-transactions", protect, c.memberTransactions);
  return router;
}
