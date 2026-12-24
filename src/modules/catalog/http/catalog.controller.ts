import type { Request, Response } from "express";
import { unauthorized } from "../../../shared/application/errors.js";
import type { AuthContext } from "../../../shared/application/auth-context.js";
import type { CatalogService } from "../application/catalog.service.js";
import * as schemas from "./catalog.schema.js";

const context = (res: Response): AuthContext => {
  if (!res.locals.auth) throw unauthorized();
  return res.locals.auth;
};
const param = (req: Request, name: string) => schemas.idSchema.parse(req.params[name]);
const sendPage = <T>(
  res: Response,
  result: { items: T[]; total: number },
  input: { page: number; pageSize: number },
) =>
  res.json({
    data: result.items,
    meta: { page: input.page, pageSize: input.pageSize, total: result.total },
  });

export function createCatalogController(service: CatalogService) {
  return {
    // --- Public ---------------------------------------------------------------
    async menu(req: Request, res: Response) {
      const { branchId } = schemas.menuQuerySchema.parse(req.query);
      res
        .set("Cache-Control", "private, max-age=15")
        .json({ data: await service.getMenu(branchId) });
    },
    async menuProduct(req: Request, res: Response) {
      const { branchId } = schemas.menuQuerySchema.parse(req.query);
      res
        .set("Cache-Control", "private, max-age=15")
        .json({ data: await service.getMenuProduct(branchId, param(req, "productId")) });
    },
    async priceQuote(req: Request, res: Response) {
      res.json({ data: await service.quote(schemas.priceQuoteSchema.parse(req.body)) });
    },
    async requirements(req: Request, res: Response) {
      const input = schemas.requirementsSchema.parse(req.body);
      res.json({ data: await service.requirementsFor(context(res), input) });
    },

    // --- Categories -----------------------------------------------------------
    async listCategories(req: Request, res: Response) {
      const filter = schemas.categoryListSchema.parse(req.query);
      res.json({ data: await service.listCategories(context(res), filter) });
    },
    async createCategory(req: Request, res: Response) {
      const input = schemas.createCategorySchema.parse(req.body);
      res.status(201).json({ data: await service.createCategory(context(res), input) });
    },
    async updateCategory(req: Request, res: Response) {
      const input = schemas.updateCategorySchema.parse(req.body);
      res.json({
        data: await service.updateCategory(context(res), param(req, "categoryId"), input),
      });
    },

    // --- Option groups --------------------------------------------------------
    async listOptionGroups(_req: Request, res: Response) {
      res.json({ data: await service.listOptionGroups(context(res)) });
    },
    async createOptionGroup(req: Request, res: Response) {
      const input = schemas.createOptionGroupSchema.parse(req.body);
      res.status(201).json({ data: await service.createOptionGroup(context(res), input) });
    },
    async updateOptionGroup(req: Request, res: Response) {
      const input = schemas.updateOptionGroupSchema.parse(req.body);
      res.json({
        data: await service.updateOptionGroup(context(res), param(req, "optionGroupId"), input),
      });
    },
    async createOptionValue(req: Request, res: Response) {
      const input = schemas.createOptionValueSchema.parse(req.body);
      res.status(201).json({
        data: await service.createOptionValue(context(res), param(req, "optionGroupId"), input),
      });
    },
    async updateOptionValue(req: Request, res: Response) {
      const input = schemas.updateOptionValueSchema.parse(req.body);
      res.json({
        data: await service.updateOptionValue(context(res), param(req, "optionValueId"), input),
      });
    },

    // --- Products -------------------------------------------------------------
    async listProducts(req: Request, res: Response) {
      const input = schemas.productListSchema.parse(req.query);
      sendPage(res, await service.listProducts(context(res), input), input);
    },
    async getProduct(req: Request, res: Response) {
      res.json({ data: await service.getProduct(context(res), param(req, "productId")) });
    },
    async createProduct(req: Request, res: Response) {
      const input = schemas.createProductSchema.parse(req.body);
      res.status(201).json({ data: await service.createProduct(context(res), input) });
    },
    async updateProduct(req: Request, res: Response) {
      const input = schemas.updateProductSchema.parse(req.body);
      res.json({ data: await service.updateProduct(context(res), param(req, "productId"), input) });
    },
    async deleteProduct(req: Request, res: Response) {
      await service.deleteProduct(context(res), param(req, "productId"));
      res.status(204).end();
    },
    async readiness(req: Request, res: Response) {
      res.json({ data: await service.readiness(context(res), param(req, "productId")) });
    },
    async activateProduct(req: Request, res: Response) {
      const input = schemas.lockVersionSchema.parse(req.body);
      res.json({
        data: await service.activateProduct(context(res), param(req, "productId"), input),
      });
    },
    async deactivateProduct(req: Request, res: Response) {
      const input = schemas.deactivateSchema.parse(req.body);
      res.json({
        data: await service.deactivateProduct(context(res), param(req, "productId"), input),
      });
    },
    async addVariant(req: Request, res: Response) {
      const input = schemas.addVariantSchema.parse(req.body);
      res
        .status(201)
        .json({ data: await service.addVariant(context(res), param(req, "productId"), input) });
    },
    async updateVariant(req: Request, res: Response) {
      const input = schemas.updateVariantSchema.parse(req.body);
      res.json({ data: await service.updateVariant(context(res), param(req, "variantId"), input) });
    },
    async replaceOptions(req: Request, res: Response) {
      const input = schemas.replaceOptionsSchema.parse(req.body);
      res.json({
        data: await service.replaceOptions(context(res), param(req, "productId"), input),
      });
    },
    async replaceComboItems(req: Request, res: Response) {
      const input = schemas.replaceComboItemsSchema.parse(req.body);
      res.json({
        data: await service.replaceComboItems(context(res), param(req, "productId"), input),
      });
    },
    /** R13: raw image bytes in the body, Content-Type image/jpeg|png|webp. */
    async uploadImage(req: Request, res: Response) {
      const data: unknown = req.body;
      res.json({
        data: await service.uploadImage(context(res), param(req, "productId"), {
          contentType: (req.get("content-type") ?? "").split(";")[0]?.trim().toLowerCase() ?? "",
          data: Buffer.isBuffer(data) ? new Uint8Array(data) : new Uint8Array(),
        }),
      });
    },
    async deleteImage(req: Request, res: Response) {
      await service.deleteImage(context(res), param(req, "productId"));
      res.status(204).end();
    },

    // --- Price lists ----------------------------------------------------------
    async listPriceLists(req: Request, res: Response) {
      const input = schemas.priceListListSchema.parse(req.query);
      sendPage(res, await service.listPriceLists(context(res), input), input);
    },
    async getPriceList(req: Request, res: Response) {
      res.json({ data: await service.getPriceList(context(res), param(req, "priceListId")) });
    },
    async createPriceList(req: Request, res: Response) {
      const input = schemas.createPriceListSchema.parse(req.body);
      res.status(201).json({ data: await service.createPriceList(context(res), input) });
    },
    async updatePriceList(req: Request, res: Response) {
      const input = schemas.updatePriceListSchema.parse(req.body);
      res.json({
        data: await service.updatePriceList(context(res), param(req, "priceListId"), input),
      });
    },
    async deletePriceList(req: Request, res: Response) {
      await service.deletePriceList(context(res), param(req, "priceListId"));
      res.status(204).end();
    },
    async submitPriceList(req: Request, res: Response) {
      const input = schemas.lockVersionSchema.parse(req.body);
      res.json({
        data: await service.submitPriceList(context(res), param(req, "priceListId"), input),
      });
    },
    async withdrawPriceList(req: Request, res: Response) {
      const input = schemas.lockVersionSchema.parse(req.body);
      res.json({
        data: await service.withdrawPriceList(context(res), param(req, "priceListId"), input),
      });
    },
    async approvePriceList(req: Request, res: Response) {
      const input = schemas.approveSchema.parse(req.body ?? {});
      res.json({
        data: await service.approvePriceList(context(res), param(req, "priceListId"), input),
      });
    },
    async applyPriceList(req: Request, res: Response) {
      const input = schemas.applySchema.parse(req.body);
      res.json({
        data: await service.applyPriceList(context(res), param(req, "priceListId"), input),
      });
    },
    async rejectPriceList(req: Request, res: Response) {
      const input = schemas.rejectSchema.parse(req.body);
      res.json({
        data: await service.rejectPriceList(context(res), param(req, "priceListId"), input),
      });
    },
    async effectivePrices(req: Request, res: Response) {
      const input = schemas.effectivePricesSchema.parse(req.query);
      res.json({ data: await service.effectivePrices(context(res), input) });
    },

    // --- Recipes --------------------------------------------------------------
    async listRecipes(req: Request, res: Response) {
      const input = schemas.recipeListSchema.parse(req.query);
      sendPage(res, await service.listRecipes(context(res), input), input);
    },
    async getRecipe(req: Request, res: Response) {
      res.json({ data: await service.getRecipe(context(res), param(req, "recipeId")) });
    },
    async createRecipe(req: Request, res: Response) {
      const input = schemas.createRecipeSchema.parse(req.body);
      res.status(201).json({ data: await service.createRecipe(context(res), input) });
    },
    async updateRecipe(req: Request, res: Response) {
      const input = schemas.updateRecipeSchema.parse(req.body);
      res.json({ data: await service.updateRecipe(context(res), param(req, "recipeId"), input) });
    },
    async deleteRecipe(req: Request, res: Response) {
      await service.deleteRecipe(context(res), param(req, "recipeId"));
      res.status(204).end();
    },
    async submitRecipe(req: Request, res: Response) {
      const input = schemas.lockVersionSchema.parse(req.body);
      res.json({ data: await service.submitRecipe(context(res), param(req, "recipeId"), input) });
    },
    async withdrawRecipe(req: Request, res: Response) {
      const input = schemas.lockVersionSchema.parse(req.body);
      res.json({
        data: await service.withdrawRecipe(context(res), param(req, "recipeId"), input),
      });
    },
    async previewSubstitution(req: Request, res: Response) {
      const input = schemas.substitutionPreviewSchema.parse(req.body);
      res.status(201).json({ data: await service.previewSubstitution(context(res), input) });
    },
    async applySubstitution(req: Request, res: Response) {
      const input = schemas.substitutionApplySchema.parse(req.body);
      res.status(201).json({ data: await service.applySubstitution(context(res), input) });
    },
    async recipeSubstitutions(req: Request, res: Response) {
      res.json({ data: await service.recipeSubstitutions(context(res), param(req, "recipeId")) });
    },
    async approveRecipe(req: Request, res: Response) {
      const input = schemas.approveSchema.parse(req.body ?? {});
      res.json({ data: await service.approveRecipe(context(res), param(req, "recipeId"), input) });
    },
    async applyRecipe(req: Request, res: Response) {
      const input = schemas.applySchema.parse(req.body);
      res.json({ data: await service.applyRecipe(context(res), param(req, "recipeId"), input) });
    },
    async rejectRecipe(req: Request, res: Response) {
      const input = schemas.rejectSchema.parse(req.body);
      res.json({ data: await service.rejectRecipe(context(res), param(req, "recipeId"), input) });
    },

    // --- Menu locks -----------------------------------------------------------
    async listLocks(req: Request, res: Response) {
      const filter = schemas.lockListSchema.parse(req.query);
      res.json({ data: await service.listLocks(context(res), param(req, "branchId"), filter) });
    },
    async createLock(req: Request, res: Response) {
      const input = schemas.createLockSchema.parse(req.body);
      res
        .status(201)
        .json({ data: await service.createLock(context(res), param(req, "branchId"), input) });
    },
    async releaseLock(req: Request, res: Response) {
      const input = schemas.releaseLockSchema.parse(req.body ?? {});
      res.json({ data: await service.releaseLock(context(res), param(req, "lockId"), input) });
    },
  };
}
