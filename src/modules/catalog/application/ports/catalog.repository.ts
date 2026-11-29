import type { ApprovedRecipe, CatalogData } from "../../domain/catalog.js";

export interface MenuBranch {
  id: string;
  code: string;
  name: string;
  isActive: boolean;
  acceptsOnline: boolean;
}

export interface CatalogRepository {
  findBranch(branchId: string): Promise<MenuBranch | null>;
  /**
   * Non-draft products with variants/options/combos, all categories and option groups,
   * chain-wide APPROVED price items effective at `at`, and active locks of the branch
   * (no locks when branchId is null).
   */
  loadCatalogData(input: { branchId: string | null; at: Date }): Promise<CatalogData>;
  /** APPROVED recipes for the given variant and option value ids. */
  loadApprovedRecipes(input: { variantIds: string[]; optionValueIds: string[] }): Promise<{
    byVariant: Map<string, ApprovedRecipe>;
    byOptionValue: Map<string, ApprovedRecipe>;
  }>;
}
