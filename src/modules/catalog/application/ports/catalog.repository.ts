import type {
  AuditEntry,
  CategoryInput,
  CategoryRecord,
  InventoryItemRef,
  LockTarget,
  MenuLockReason,
  MenuLockRecord,
  NewProduct,
  OptionGroupInput,
  OptionGroupRecord,
  OptionValueInput,
  OptionValueRecord,
  Page,
  Patch,
  PageInput,
  PriceItemInput,
  PriceListFields,
  PriceListPatch,
  PriceListRecord,
  PriceListStatus,
  ProductFilter,
  ProductPatch,
  ProductRecord,
  RecipeContent,
  RecipeFilter,
  RecipeHeader,
  RecipePatch,
  RecipeRecord,
  RecipeStatus,
  RecipeTarget,
  VariantInput,
  VariantRecord,
} from "../../domain/admin.js";
import type {
  ApprovedRecipe,
  CatalogData,
  ComboComponent,
  ProductOptionGroupConfig,
} from "../../domain/catalog.js";

export interface MenuBranch {
  id: string;
  code: string;
  name: string;
  isActive: boolean;
  acceptsOnline: boolean;
}

/** Guard of a conditional update: row must still have this status (and lockVersion if given). */
export interface WriteGuard<S extends string> {
  status: S | readonly S[];
  lockVersion?: number | undefined;
}

export interface CatalogRepository {
  // --- Read model for menu, pricing and validation --------------------------
  findBranch(branchId: string): Promise<MenuBranch | null>;
  /**
   * Products (non-draft unless includeDrafts) with variants/options/combos, all categories and
   * option groups, chain-wide APPROVED price items effective at `at`, and active locks of the
   * branch (no locks when branchId is null).
   */
  loadCatalogData(input: {
    branchId: string | null;
    at: Date;
    includeDrafts?: boolean;
  }): Promise<CatalogData>;
  /** APPROVED recipes for the given variant and option value ids. */
  loadApprovedRecipes(input: { variantIds: string[]; optionValueIds: string[] }): Promise<{
    byVariant: Map<string, ApprovedRecipe>;
    byOptionValue: Map<string, ApprovedRecipe>;
  }>;
  /** APPROVED recipe header keyed by variant id or option value id. */
  approvedRecipeHeaders(input: {
    variantIds: string[];
    optionValueIds: string[];
  }): Promise<Map<string, RecipeHeader>>;

  // --- Categories ----------------------------------------------------------
  listCategories(filter: { isActive?: boolean | undefined }): Promise<CategoryRecord[]>;
  findCategory(id: string): Promise<CategoryRecord | null>;
  categoryCodeExists(code: string): Promise<boolean>;
  createCategory(input: CategoryInput): Promise<CategoryRecord>;
  updateCategory(id: string, patch: Patch<Omit<CategoryInput, "code">>): Promise<CategoryRecord>;

  // --- Option groups -------------------------------------------------------
  listOptionGroups(): Promise<OptionGroupRecord[]>;
  findOptionGroup(id: string): Promise<OptionGroupRecord | null>;
  optionGroupCodeExists(code: string): Promise<boolean>;
  createOptionGroup(input: OptionGroupInput): Promise<string>;
  updateOptionGroup(
    id: string,
    patch: Patch<Pick<OptionGroupInput, "name" | "sortOrder"> & { isActive: boolean }>,
  ): Promise<void>;
  findOptionValue(id: string): Promise<OptionValueRecord | null>;
  optionValueCodeExists(optionGroupId: string, code: string): Promise<boolean>;
  createOptionValue(optionGroupId: string, input: OptionValueInput): Promise<string>;
  updateOptionValue(
    id: string,
    patch: Patch<Omit<OptionValueInput, "code"> & { isActive: boolean }>,
  ): Promise<void>;

  // --- Products ------------------------------------------------------------
  listProducts(filter: ProductFilter): Promise<Page<ProductRecord>>;
  findProduct(id: string): Promise<ProductRecord | null>;
  productCodeExists(code: string): Promise<boolean>;
  createProduct(input: NewProduct): Promise<string>;
  /** Applies `patch` and increments lockVersion when the guard holds; false otherwise. */
  updateProduct(
    id: string,
    guard: { lockVersion?: number | undefined },
    patch: ProductPatch,
  ): Promise<boolean>;
  /** References that prevent deleting a DRAFT product (BR-11). */
  productUsage(id: string): Promise<{ blocking: string[] }>;
  /** Deletes the product, its variants and the lines/recipes of DRAFT documents. */
  deleteProduct(id: string): Promise<void>;
  findVariant(id: string): Promise<VariantRecord | null>;
  addVariant(productId: string, sku: string, input: VariantInput): Promise<string>;
  updateVariant(
    id: string,
    patch: Patch<Pick<VariantInput, "displayName" | "sortOrder"> & { isActive: boolean }>,
  ): Promise<void>;
  replaceOptionConfig(productId: string, configs: ProductOptionGroupConfig[]): Promise<void>;
  replaceComboItems(productId: string, items: ComboComponent[]): Promise<void>;
  /** Price of each variant in the newest DRAFT/PENDING_APPROVAL list that has one. */
  pendingVariantPrices(variantIds: string[]): Promise<Map<string, number>>;

  // --- Price lists ---------------------------------------------------------
  listPriceLists(
    filter: PageInput & { status?: PriceListStatus | undefined },
  ): Promise<Page<PriceListRecord>>;
  findPriceList(id: string): Promise<PriceListRecord | null>;
  nextPriceListCode(year: number): Promise<string>;
  createPriceList(
    input: PriceListFields & { code: string; createdById: string; items: PriceItemInput[] },
  ): Promise<string>;
  /** Conditional update; `items` replaces every line. Increments lockVersion. */
  updatePriceList(
    id: string,
    guard: WriteGuard<PriceListStatus>,
    patch: PriceListPatch,
  ): Promise<boolean>;
  deletePriceList(id: string, guard: WriteGuard<PriceListStatus>): Promise<boolean>;

  // --- Recipes -------------------------------------------------------------
  listRecipes(filter: RecipeFilter): Promise<Page<RecipeRecord>>;
  findRecipe(id: string): Promise<RecipeRecord | null>;
  maxRecipeVersion(target: RecipeTarget): Promise<number>;
  findApprovedRecipeId(target: RecipeTarget, excludeId: string): Promise<string | null>;
  createRecipe(
    input: RecipeTarget &
      RecipeContent & { code: string; versionNo: number; createdById: string; priority?: number },
  ): Promise<string>;
  updateRecipe(id: string, guard: WriteGuard<RecipeStatus>, patch: RecipePatch): Promise<boolean>;
  deleteRecipe(id: string, guard: WriteGuard<RecipeStatus>): Promise<boolean>;
  findInventoryItems(ids: string[]): Promise<InventoryItemRef[]>;

  // --- RCP-01–03 substitutions --------------------------------------------------
  /** Average unit cost of usable lots (PASS, quantity > 0) per item; missing = no price. */
  itemUnitCosts(ids: string[]): Promise<Map<string, number>>;
  /** Product name of a variant's recipe, for the preview. */
  variantProductNames(variantIds: string[]): Promise<Map<string, string>>;
  createSubstitution(input: SubstitutionDraft): Promise<string>;
  findSubstitution(id: string): Promise<SubstitutionRecord | null>;
  /** PREVIEW → APPLIED, once (false if it was applied meanwhile). */
  markSubstitutionApplied(
    id: string,
    input: {
      newRecipeIds: string[];
      disposition: string;
      reason: string;
      appliedById: string;
      at: Date;
    },
  ): Promise<boolean>;
  substitutionsOf(recipeId: string): Promise<SubstitutionRecord[]>;

  // --- Menu locks ----------------------------------------------------------
  listLocks(filter: { branchId: string; active?: boolean | undefined }): Promise<MenuLockRecord[]>;
  findLock(id: string): Promise<MenuLockRecord | null>;
  hasActiveLock(branchId: string, target: LockTarget): Promise<boolean>;
  createLock(
    input: LockTarget & {
      branchId: string;
      reason: MenuLockReason;
      note: string;
      lockedById: string;
      lockedAt: Date;
    },
  ): Promise<string>;
  releaseLock(
    id: string,
    input: { releasedById: string; releasedAt: Date; releaseNote: string },
  ): Promise<boolean>;

  // --- Audit ---------------------------------------------------------------
  audit(entry: AuditEntry): Promise<void>;
}

export interface CatalogUnitOfWork {
  /** Runs `work` in one serializable transaction (retried on serialization failures). */
  run<T>(work: (repository: CatalogRepository) => Promise<T>): Promise<T>;
}

/** RCP-01: what a substitution would do to one source recipe. */
export interface SubstitutionPlanEntry {
  recipeId: string;
  code: string;
  versionNo: number;
  lockVersion: number;
  /** Problems found at preview; a plan with any cannot be applied. */
  problemCount: number;
  /** Lines replacing the old ingredient, as the new version will hold them. */
  items: { inventoryItemId: string; quantity: string; scaleBy: string; note: string }[];
}

export interface SubstitutionDraft {
  fromItemId: string;
  toItemId: string;
  quantity: string | null;
  plan: SubstitutionPlanEntry[];
  sourceRecipeIds: string[];
  createdById: string;
  expiresAt: Date;
}

export interface SubstitutionRecord extends SubstitutionDraft {
  id: string;
  status: "PREVIEW" | "APPLIED";
  newRecipeIds: string[];
  disposition: string | null;
  reason: string | null;
  createdAt: Date;
  appliedById: string | null;
  appliedAt: Date | null;
  fromItem: { id: string; code: string; name: string };
  toItem: { id: string; code: string; name: string };
  appliedBy: { id: string; fullName: string | null } | null;
}
