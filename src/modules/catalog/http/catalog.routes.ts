import express, { Router, type RequestHandler } from "express";
import type { Config } from "../../../config/env.js";
import { forbidden, unauthorized } from "../../../shared/application/errors.js";
import type { AuthService } from "../../auth-users/index.js";
import type { CatalogService } from "../application/catalog.service.js";
import { createCatalogController } from "./catalog.controller.js";

/** Catalog routes (doc/modules/catalog/03-api-contract.md §2). */
export function createCatalogRouter(
  service: CatalogService,
  auth: AuthService,
  config: Pick<Config, "origins" | "R2_MAX_IMAGE_BYTES">,
) {
  const router = Router();
  const c = createCatalogController(service);
  const publicLimit =
    (maximum: number): RequestHandler =>
    async (req, _res, next) => {
      await auth.limit(`http:${req.ip ?? "unknown"}:${req.path}`, maximum, 60);
      next();
    };
  /** Staff read: Bearer token. */
  const protect: RequestHandler = async (req, res, next) => {
    const header = req.get("authorization");
    if (!header?.startsWith("Bearer ") || header.length > 4096) throw unauthorized();
    res.locals.auth = await auth.authenticate(header.slice(7));
    next();
  };
  /** Staff write: trusted browser origin + custom header, then Bearer token. */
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
  // Any content type reaches the service so that unsupported formats get CA_IMAGE_INVALID.
  const imageBody = express.raw({ type: () => true, limit: config.R2_MAX_IMAGE_BYTES + 1 });

  router.use("/catalog", (_req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });

  // Public (P1–P3)
  router.get("/catalog/menu", publicLimit(120), c.menu);
  router.get("/catalog/menu/products/:productId", publicLimit(240), c.menuProduct);
  router.post("/catalog/price-quotes", publicLimit(120), c.priceQuote);

  // Categories (C1–C3)
  router.get("/catalog/categories", protect, c.listCategories);
  router.post("/catalog/categories", ...write, c.createCategory);
  router.patch("/catalog/categories/:categoryId", ...write, c.updateCategory);

  // Products (R1–R14)
  router.get("/catalog/products", protect, c.listProducts);
  router.post("/catalog/products", ...write, c.createProduct);
  router.get("/catalog/products/:productId", protect, c.getProduct);
  router.patch("/catalog/products/:productId", ...write, c.updateProduct);
  router.delete("/catalog/products/:productId", ...write, c.deleteProduct);
  router.get("/catalog/products/:productId/readiness", protect, c.readiness);
  router.post("/catalog/products/:productId/activate", ...write, c.activateProduct);
  router.post("/catalog/products/:productId/deactivate", ...write, c.deactivateProduct);
  router.post("/catalog/products/:productId/variants", ...write, c.addVariant);
  router.patch("/catalog/variants/:variantId", ...write, c.updateVariant);
  router.put("/catalog/products/:productId/options", ...write, c.replaceOptions);
  router.put("/catalog/products/:productId/combo-items", ...write, c.replaceComboItems);
  router.put("/catalog/products/:productId/image", ...write, imageBody, c.uploadImage);
  router.delete("/catalog/products/:productId/image", ...write, c.deleteImage);

  // Option groups (G1–G5)
  router.get("/catalog/option-groups", protect, c.listOptionGroups);
  router.post("/catalog/option-groups", ...write, c.createOptionGroup);
  router.patch("/catalog/option-groups/:optionGroupId", ...write, c.updateOptionGroup);
  router.post("/catalog/option-groups/:optionGroupId/values", ...write, c.createOptionValue);
  router.patch("/catalog/option-values/:optionValueId", ...write, c.updateOptionValue);

  // Price lists (L1–L11)
  router.get("/catalog/price-lists", protect, c.listPriceLists);
  router.post("/catalog/price-lists", ...write, c.createPriceList);
  router.get("/catalog/price-lists/:priceListId", protect, c.getPriceList);
  router.patch("/catalog/price-lists/:priceListId", ...write, c.updatePriceList);
  router.delete("/catalog/price-lists/:priceListId", ...write, c.deletePriceList);
  router.post("/catalog/price-lists/:priceListId/submit", ...write, c.submitPriceList);
  router.post("/catalog/price-lists/:priceListId/withdraw", ...write, c.withdrawPriceList);
  router.post("/catalog/price-lists/:priceListId/approve", ...write, c.approvePriceList);
  router.post("/catalog/price-lists/:priceListId/reject", ...write, c.rejectPriceList);
  router.post("/catalog/price-lists/:priceListId/apply", ...write, c.applyPriceList);
  router.get("/catalog/prices", protect, c.effectivePrices);

  // Recipes (E1–E11)
  // RCP-01–03: fixed paths before /:recipeId.
  router.post("/catalog/recipes/substitutions/preview", ...write, c.previewSubstitution);
  router.post("/catalog/recipes/substitutions", ...write, c.applySubstitution);
  router.get("/catalog/recipes/:recipeId/substitutions", protect, c.recipeSubstitutions);
  router.get("/catalog/recipes", protect, c.listRecipes);
  router.post("/catalog/recipes", ...write, c.createRecipe);
  router.get("/catalog/recipes/:recipeId", protect, c.getRecipe);
  router.patch("/catalog/recipes/:recipeId", ...write, c.updateRecipe);
  router.delete("/catalog/recipes/:recipeId", ...write, c.deleteRecipe);
  router.post("/catalog/recipes/:recipeId/submit", ...write, c.submitRecipe);
  router.post("/catalog/recipes/:recipeId/withdraw", ...write, c.withdrawRecipe);
  router.post("/catalog/recipes/:recipeId/approve", ...write, c.approveRecipe);
  router.post("/catalog/recipes/:recipeId/reject", ...write, c.rejectRecipe);
  router.post("/catalog/recipes/:recipeId/apply", ...write, c.applyRecipe);
  // Read-only computation for kitchen/inventory screens: token only, like other staff reads.
  router.post("/catalog/requirements", protect, c.requirements);

  // Branch menu locks (B1–B3)
  router.get("/catalog/branches/:branchId/menu-locks", protect, c.listLocks);
  router.post("/catalog/branches/:branchId/menu-locks", ...write, c.createLock);
  router.post("/catalog/menu-locks/:lockId/release", ...write, c.releaseLock);
  return router;
}
