/** Branch menu locks (API B1–B3, BR-16, BR-18). Managers act only on their assigned branches. */
import { notFound } from "../../../shared/application/errors.js";
import type { AuthContext } from "../../../shared/application/auth-context.js";
import { assertBranchPermission } from "../../auth-users/index.js";
import type { LockTarget, MenuLockReason } from "../domain/admin.js";
import { caError, validateLockTarget } from "../domain/rules.js";
import { adminContext, requireStaff, type CatalogDeps } from "./catalog.deps.js";
import type { CatalogRepository } from "./ports/catalog.repository.js";
import { lockView } from "./views.js";

export function createMenuLocksService(deps: CatalogDeps) {
  const { repository, unitOfWork, clock } = deps;

  async function branchScope(context: AuthContext, branchId: string) {
    const principal = await requireStaff(deps, context, "catalog.branchAvailability");
    assertBranchPermission(principal, "catalog.branchAvailability", branchId);
    return principal.user;
  }

  async function view(repo: CatalogRepository, id: string) {
    const lock = await repo.findLock(id);
    if (!lock) throw notFound();
    return lockView(lock);
  }

  return {
    async listLocks(
      context: AuthContext,
      branchId: string,
      filter: { active?: boolean | undefined },
    ) {
      await branchScope(context, branchId);
      if (!(await repository.findBranch(branchId))) throw notFound();
      return (await repository.listLocks({ branchId, ...filter })).map(lockView);
    },

    async createLock(
      context: AuthContext,
      branchId: string,
      input: {
        productId?: string | null | undefined;
        variantId?: string | null | undefined;
        optionValueId?: string | null | undefined;
        reason: MenuLockReason;
        note: string;
      },
    ) {
      const user = await branchScope(context, branchId);
      const target: LockTarget = {
        productId: input.productId ?? null,
        variantId: input.variantId ?? null,
        optionValueId: input.optionValueId ?? null,
      };
      return unitOfWork.run(async (repo) => {
        if (!(await repo.findBranch(branchId))) throw notFound();
        const now = clock();
        validateLockTarget(await adminContext(repo, now), target);
        if (await repo.hasActiveLock(branchId, target))
          throw caError(409, "CA_LOCK_ALREADY_ACTIVE", "Đối tượng này đang bị khóa ở chi nhánh.");
        const id = await repo.createLock({
          ...target,
          branchId,
          reason: input.reason,
          note: input.note,
          lockedById: user.id,
          lockedAt: now,
        });
        await repo.audit({
          actorId: user.id,
          targetId: id,
          action: "CATALOG_MENU_LOCKED",
          reason: input.reason,
          details: { branchId, ...target, note: input.note },
        });
        return view(repo, id);
      });
    },

    async releaseLock(context: AuthContext, lockId: string, input: { note: string }) {
      const existing = await repository.findLock(lockId);
      if (!existing) throw notFound();
      const user = await branchScope(context, existing.branchId);
      return unitOfWork.run(async (repo) => {
        const lock = await repo.findLock(lockId);
        if (!lock) throw notFound();
        const alreadyReleased = () =>
          caError(409, "CA_INVALID_STATE", "Khóa này đã được mở trước đó.");
        if (lock.releasedAt) throw alreadyReleased();
        const released = await repo.releaseLock(lockId, {
          releasedById: user.id,
          releasedAt: clock(),
          releaseNote: input.note,
        });
        if (!released) throw alreadyReleased();
        await repo.audit({
          actorId: user.id,
          targetId: lockId,
          action: "CATALOG_MENU_UNLOCKED",
          reason: input.note || "Mở khóa món",
          details: { branchId: lock.branchId },
        });
        return view(repo, lockId);
      });
    },
  };
}
