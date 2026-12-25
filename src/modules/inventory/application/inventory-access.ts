import type { AuthContext } from "../../../shared/application/auth-context.js";
import { AppError, forbidden } from "../../../shared/application/errors.js";
import { hasPermission, type Principal } from "../../auth-users/index.js";
import type { InventoryRepository, InventoryUnitOfWork } from "./ports/inventory.repository.js";
import type { Permission } from "../../auth-users/domain/permissions.js";
import type { Staff } from "../../auth-users/domain/identity.js";
import type { StockScope } from "../domain/stock.js";

export function assertInventoryPermission(actor: Staff, permission: Permission) {
  if (!hasPermission({ kind: "STAFF", user: actor }, permission)) throw forbidden();
}

export function createInventoryAccess(deps: {
  identity: { me(context: AuthContext): Promise<Principal> };
  unitOfWork: InventoryUnitOfWork;
  clock?: { now(): Date };
}) {
  const now = () => deps.clock?.now() ?? new Date();
  const today = () =>
    new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Ho_Chi_Minh",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(now());
  async function staff(context: AuthContext) {
    const principal = await deps.identity.me(context);
    if (principal.kind !== "STAFF" || !hasPermission(principal, "inventory.read"))
      throw forbidden();
    return principal.user;
  }
  async function scopeFor(
    actor: Awaited<ReturnType<typeof staff>>,
    repo: InventoryRepository,
  ): Promise<StockScope> {
    if (actor.role === "ADMIN") return { warehouseIds: null };
    const active = actor.assignments.filter((assignment) => !assignment.endedAt);
    const warehouses = await repo.listWarehouses({ warehouseIds: null });
    return {
      warehouseIds: warehouses
        .filter((warehouse) =>
          active.some(
            (assignment) =>
              assignment.warehouseId === warehouse.id ||
              (actor.role === "BRANCH_MANAGER" &&
                assignment.branchId !== null &&
                assignment.branchId === warehouse.branchId),
          ),
        )
        .map((warehouse) => warehouse.id),
    };
  }
  async function warehouse(repo: InventoryRepository, scope: StockScope, id: string) {
    if (scope.warehouseIds !== null && !scope.warehouseIds.includes(id))
      throw new AppError(
        404,
        "IN_WAREHOUSE_NOT_FOUND",
        "Không tìm thấy kho trong phạm vi được phép.",
      );
    const found = await repo.findWarehouse(id);
    if (!found?.isActive)
      throw new AppError(
        404,
        "IN_WAREHOUSE_NOT_FOUND",
        "Kho không tồn tại hoặc đã ngừng hoạt động.",
      );
    return found;
  }
  async function scoped<T>(
    context: AuthContext,
    input: { warehouseId?: string | undefined },
    work: (
      repo: InventoryRepository,
      scope: StockScope,
      actor: Awaited<ReturnType<typeof staff>>,
    ) => Promise<T>,
  ) {
    const actor = await staff(context);
    return deps.unitOfWork.run(async (repo) => {
      const scope = await scopeFor(actor, repo);
      if (input.warehouseId) await warehouse(repo, scope, input.warehouseId);
      return work(repo, scope, actor);
    });
  }
  const audit = (
    repo: InventoryRepository,
    actorId: string,
    targetId: string,
    action: string,
    reason: string,
    after: object,
    before: object | null = null,
  ) => repo.stockAudit({ actorId, targetId, action, reason, before, after });
  return { staff, scopeFor, warehouse, scoped, audit, now, today };
}
