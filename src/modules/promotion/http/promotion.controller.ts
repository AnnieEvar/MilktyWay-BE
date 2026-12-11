import type { Request, Response } from "express";
import { unauthorized } from "../../../shared/application/errors.js";
import type { AuthContext } from "../../../shared/application/auth-context.js";
import type { PromotionService } from "../application/promotion.service.js";
import * as schemas from "./promotion.schema.js";

const context = (res: Response): AuthContext => {
  if (!res.locals.auth) throw unauthorized();
  return res.locals.auth;
};
const id = (req: Request) => schemas.idSchema.parse(req.params.promotionId);

export function createPromotionController(service: PromotionService) {
  return {
    async list(req: Request, res: Response) {
      const query = schemas.listQuerySchema.parse(req.query);
      const result = await service.listPromotions(context(res), query);
      res.json({
        data: result.items,
        meta: { page: query.page, pageSize: query.pageSize, total: result.total },
      });
    },
    async get(req: Request, res: Response) {
      res.json({ data: await service.getPromotion(context(res), id(req)) });
    },
    async create(req: Request, res: Response) {
      const input = schemas.createSchema.parse(req.body);
      res.status(201).json({ data: await service.createPromotion(context(res), input) });
    },
    async update(req: Request, res: Response) {
      const input = schemas.updateSchema.parse(req.body);
      res.json({ data: await service.updatePromotion(context(res), id(req), input) });
    },
    async remove(req: Request, res: Response) {
      const { lockVersion } = schemas.deleteQuerySchema.parse(req.query);
      await service.deletePromotion(context(res), id(req), lockVersion);
      res.status(204).end();
    },
    async activate(req: Request, res: Response) {
      const input = schemas.lockVersionSchema.parse(req.body);
      res.json({ data: await service.activatePromotion(context(res), id(req), input) });
    },
    async end(req: Request, res: Response) {
      const input = schemas.endSchema.parse(req.body);
      res.json({ data: await service.endPromotion(context(res), id(req), input) });
    },
    async branchScope(req: Request, res: Response) {
      const input = schemas.branchScopeSchema.parse(req.body);
      res.json({ data: await service.setBranchScope(context(res), input) });
    },
    async redemptions(req: Request, res: Response) {
      const query = schemas.redemptionsQuerySchema.parse(req.query);
      const result = await service.listRedemptions(context(res), id(req), query);
      res.json({
        data: result.items,
        meta: { page: query.page, pageSize: query.pageSize, total: result.total },
      });
    },
    async available(req: Request, res: Response) {
      const query = schemas.availableQuerySchema.parse(req.query);
      res.json({ data: await service.availablePromotions(res.locals.auth, query) });
    },
  };
}
