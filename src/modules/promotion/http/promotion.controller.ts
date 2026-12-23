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
    // --- PM-2 members ---------------------------------------------------------
    async listMembers(req: Request, res: Response) {
      const query = schemas.memberListQuerySchema.parse(req.query);
      const result = await service.listMembers(context(res), query);
      res.json({
        data: result.items,
        meta: { page: query.page, pageSize: query.pageSize, total: result.total },
      });
    },
    async lookupMember(req: Request, res: Response) {
      const { phone } = schemas.memberLookupQuerySchema.parse(req.query);
      res.json({ data: await service.lookupByPhone(context(res), phone) });
    },
    async getMember(req: Request, res: Response) {
      const memberId = schemas.memberIdSchema.parse(req.params.customerId);
      res.json({ data: await service.getMember(context(res), memberId) });
    },
    async memberTransactions(req: Request, res: Response) {
      const memberId = schemas.memberIdSchema.parse(req.params.customerId);
      const query = schemas.loyaltyPageQuerySchema.parse(req.query);
      const result = await service.memberTransactions(context(res), memberId, query);
      res.json({
        data: result.items,
        meta: { page: query.page, pageSize: query.pageSize, total: result.total },
      });
    },
    async enrollMember(req: Request, res: Response) {
      const body = schemas.enrollMemberSchema.parse(req.body);
      const input = { phone: body.phone, fullName: body.fullName, email: body.email };
      const result = await service.enrollMember(context(res), input);
      res.status(result.created ? 201 : 200).json({ data: result.member });
    },
    async myLoyalty(_req: Request, res: Response) {
      res.json({ data: await service.myLoyalty(context(res)) });
    },
    async myLoyaltyTransactions(req: Request, res: Response) {
      const query = schemas.loyaltyPageQuerySchema.parse(req.query);
      const result = await service.myTransactions(context(res), query);
      res.json({
        data: result.items,
        meta: { page: query.page, pageSize: query.pageSize, total: result.total },
      });
    },

    // --- Customer account (B02, B03) --------------------------------------------
    async myAddresses(_req: Request, res: Response) {
      res.json({ data: await service.myAddresses(context(res)) });
    },
    async addAddress(req: Request, res: Response) {
      const input = schemas.createAddressSchema.parse(req.body);
      res.status(201).json({ data: await service.addAddress(context(res), input) });
    },
    async updateAddress(req: Request, res: Response) {
      const addressId = schemas.addressIdSchema.parse(req.params.addressId);
      const body = schemas.updateAddressSchema.parse(req.body);
      const patch = Object.fromEntries(
        Object.entries(body).filter(([, value]) => value !== undefined),
      ) as Parameters<PromotionService["updateAddress"]>[2];
      res.json({ data: await service.updateAddress(context(res), addressId, patch) });
    },
    async deleteAddress(req: Request, res: Response) {
      const addressId = schemas.addressIdSchema.parse(req.params.addressId);
      await service.deleteAddress(context(res), addressId);
      res.status(204).end();
    },
    async myFavorites(req: Request, res: Response) {
      const { branchId } = schemas.favoritesQuerySchema.parse(req.query);
      res.json({ data: await service.myFavorites(context(res), branchId ?? null) });
    },
    async addFavorite(req: Request, res: Response) {
      await service.addFavorite(context(res), schemas.productIdSchema.parse(req.params.productId));
      res.status(204).end();
    },
    async removeFavorite(req: Request, res: Response) {
      await service.removeFavorite(
        context(res),
        schemas.productIdSchema.parse(req.params.productId),
      );
      res.status(204).end();
    },

    async available(req: Request, res: Response) {
      const query = schemas.availableQuerySchema.parse(req.query);
      res.json({ data: await service.availablePromotions(res.locals.auth, query) });
    },
  };
}
