import { forbidden } from "../../../shared/application/errors.js";
import type { AuthContext } from "../../../shared/application/auth-context.js";
import type { ImageStorage } from "../../../shared/application/image-storage.js";
import { hasPermission, type Permission, type Principal } from "../../auth-users/index.js";
import { buildCatalogContext } from "../domain/pricing.js";
import type { CatalogRepository, CatalogUnitOfWork } from "./ports/catalog.repository.js";

export interface CatalogDeps {
  repository: CatalogRepository;
  unitOfWork: CatalogUnitOfWork;
  identity: { me(context: AuthContext): Promise<Principal> };
  clock: () => Date;
  images: ImageStorage | null;
  settings: { requireSeparateApprover: boolean; maxImageBytes: number };
}

export type StaffPrincipal = Extract<Principal, { kind: "STAFF" }>;

/** Resolves the caller and requires one of the permissions. */
export async function requireStaff(
  deps: CatalogDeps,
  context: AuthContext,
  ...permissions: Permission[]
): Promise<StaffPrincipal> {
  const principal = await deps.identity.me(context);
  if (
    principal.kind !== "STAFF" ||
    !permissions.some((permission) => hasPermission(principal, permission))
  )
    throw forbidden();
  return principal;
}

/** "Apply" = author and approver in one step: the caller needs both permissions. */
export async function requireAuthorAndApprover(
  deps: CatalogDeps,
  context: AuthContext,
): Promise<StaffPrincipal> {
  const principal = await requireStaff(deps, context, "catalog.manage");
  if (!hasPermission(principal, "catalog.approve")) throw forbidden();
  return principal;
}

/** Whole catalog (drafts included, no branch locks) as seen at `at`. */
export async function adminContext(repository: CatalogRepository, at: Date) {
  return buildCatalogContext(
    await repository.loadCatalogData({ branchId: null, at, includeDrafts: true }),
    at,
  );
}
