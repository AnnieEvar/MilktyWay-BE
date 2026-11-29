import type { Request, Response } from "express";
import type { CatalogService } from "../application/catalog.service.js";
import * as schemas from "./catalog.schema.js";

export function createCatalogController(service: CatalogService) {
  return {
    async menu(req: Request, res: Response) {
      const { branchId } = schemas.menuQuerySchema.parse(req.query);
      res
        .set("Cache-Control", "private, max-age=15")
        .json({ data: await service.getMenu(branchId) });
    },
    async menuProduct(req: Request, res: Response) {
      const { branchId } = schemas.menuQuerySchema.parse(req.query);
      const productId = schemas.idSchema.parse(req.params.productId);
      res
        .set("Cache-Control", "private, max-age=15")
        .json({ data: await service.getMenuProduct(branchId, productId) });
    },
    async priceQuote(req: Request, res: Response) {
      res.json({ data: await service.quote(schemas.priceQuoteSchema.parse(req.body)) });
    },
  };
}
