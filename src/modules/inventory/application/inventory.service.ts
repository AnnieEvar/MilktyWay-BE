import type { AuthContext } from "../../../shared/application/auth-context.js";
import { AppError, forbidden } from "../../../shared/application/errors.js";
import { hasPermission, type Principal } from "../../auth-users/index.js";
import {
  kindForGroup,
  type CreateItemInput,
  type ItemListInput,
  type UpdateItemInput,
} from "../domain/inventory.js";
import type { InventoryUnitOfWork } from "./ports/inventory.repository.js";
import { createStockService } from "./stock.service.js";
import { createWorkflowService } from "./workflow.service.js";
import { createInventoryP1Service } from "./inventory-p1.service.js";

export function createInventoryService(deps: {
  identity: { me(context: AuthContext): Promise<Principal> };
  unitOfWork: InventoryUnitOfWork;
  clock?: { now(): Date };
}) {
  async function staff(context: AuthContext, write = false) {
    const principal = await deps.identity.me(context);
    if (principal.kind !== "STAFF" || !hasPermission(principal, "inventory.read"))
      throw forbidden();
    // These are chain-wide definitions. FE hides ingredient.manage for scoped managers.
    if (
      write &&
      (!hasPermission(principal, "inventory.manageItems") || principal.user.role !== "ADMIN")
    )
      throw forbidden();
    return principal.user;
  }

  return {
    ...createStockService(deps),
    ...createWorkflowService(deps),
    ...createInventoryP1Service(deps),
    async listUnits(context: AuthContext) {
      await staff(context);
      return deps.unitOfWork.run((repo) => repo.listUnits());
    },
    async listItems(context: AuthContext, input: ItemListInput) {
      await staff(context);
      return deps.unitOfWork.run((repo) => repo.listItems(input));
    },
    async getItem(context: AuthContext, id: string) {
      await staff(context);
      return deps.unitOfWork.run(async (repo) => {
        const item = await repo.findItem(id);
        if (!item) throw new AppError(404, "IN_ITEM_NOT_FOUND", "Không tìm thấy nguyên liệu.");
        return item;
      });
    },
    async createItem(context: AuthContext, input: CreateItemInput) {
      const actor = await staff(context, true);
      return deps.unitOfWork.run(async (repo) => {
        if (!(await repo.findUnit(input.baseUnitId)))
          throw new AppError(422, "IN_UNIT_NOT_FOUND", "Đơn vị chuẩn không tồn tại.");
        const after = await repo.createItem({ ...input, kind: kindForGroup(input.group) });
        await repo.audit({ actorId: actor.id, action: "IN_ITEM_CREATED", before: null, after });
        return after;
      });
    },
    async updateItem(context: AuthContext, id: string, input: UpdateItemInput) {
      const actor = await staff(context, true);
      return deps.unitOfWork.run(async (repo) => {
        const before = await repo.findItem(id);
        if (!before) throw new AppError(404, "IN_ITEM_NOT_FOUND", "Không tìm thấy nguyên liệu.");
        const after = await repo.updateItem(id, input);
        await repo.audit({ actorId: actor.id, action: "IN_ITEM_UPDATED", before, after });
        return after;
      });
    },
  };
}

export type InventoryService = ReturnType<typeof createInventoryService>;
