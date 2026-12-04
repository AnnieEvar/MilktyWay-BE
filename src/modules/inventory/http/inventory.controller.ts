import type { Request, Response } from "express";
import type { AuthContext } from "../../../shared/application/auth-context.js";
import { unauthorized } from "../../../shared/application/errors.js";
import type { InventoryService } from "../application/inventory.service.js";
import * as schemas from "./inventory.schema.js";

const context = (res: Response): AuthContext => {
  if (!res.locals.auth) throw unauthorized();
  return res.locals.auth;
};
export function createInventoryController(service: InventoryService) {
  return {
    async units(_req: Request, res: Response) {
      res.json({ data: await service.listUnits(context(res)) });
    },
    async list(req: Request, res: Response) {
      const input = schemas.listItemsSchema.parse(req.query);
      const { items, total } = await service.listItems(context(res), input);
      res.json({ data: items, meta: { page: input.page, pageSize: input.pageSize, total } });
    },
    async get(req: Request, res: Response) {
      res.json({
        data: await service.getItem(context(res), schemas.idSchema.parse(req.params.id)),
      });
    },
    async create(req: Request, res: Response) {
      res.status(201).json({
        data: await service.createItem(context(res), schemas.createItemSchema.parse(req.body)),
      });
    },
    async update(req: Request, res: Response) {
      res.json({
        data: await service.updateItem(
          context(res),
          schemas.idSchema.parse(req.params.id),
          schemas.updateItemSchema.parse(req.body),
        ),
      });
    },
  };
}
