/** Staff use cases for categories, option groups and products (API C1–C3, G1–G5, R1–R14). */
import { AppError, notFound } from "../../../shared/application/errors.js";
import type { AuthContext } from "../../../shared/application/auth-context.js";
import type { ImageContentType } from "../../../shared/application/image-storage.js";
import type {
  CategoryInput,
  OptionGroupInput,
  OptionValueInput,
  Patch,
  PriceItemInput,
  ProductFields,
  ProductFilter,
  RecipeItemInput,
} from "../domain/admin.js";
import type {
  OptionGroupKind,
  ProductOptionGroupConfig,
  ProductType,
  SizeCode,
} from "../domain/catalog.js";
import { toMilli } from "../domain/catalog.js";
import { checkReadiness } from "../domain/readiness.js";
import {
  activeProductsDependingOn,
  assertState,
  assertVersion,
  caError,
  normalizeVariants,
  optionInUse,
  validateComboItems,
  validateOptionConfig,
  validatePriceItems,
  validateRecipeContent,
  validateRecipeTarget,
  validateSizeSet,
  versionConflict,
} from "../domain/rules.js";
import { adminContext, requireStaff, type CatalogDeps } from "./catalog.deps.js";
import type { CatalogRepository } from "./ports/catalog.repository.js";
import { optionGroupView, productDetail, productSummary } from "./views.js";

export interface OptionConfigInput {
  optionGroupId: string;
  isRequired: boolean;
  minSelect: number;
  maxSelect: number | null;
  maxQuantityPerValue: number;
  sortOrder?: number | undefined;
  values: {
    optionValueId: string;
    isDefault?: boolean | undefined;
    sortOrder?: number | undefined;
  }[];
}
export interface CreateProductInput extends ProductFields {
  code: string;
  type: ProductType;
  variants: {
    sizeCode: SizeCode;
    displayName?: string | undefined;
    sortOrder?: number | undefined;
  }[];
  optionGroups: OptionConfigInput[];
  comboItems: { componentVariantId: string; quantity: number }[];
  initialPrices?:
    | {
        effectiveFrom: Date;
        variants: { sizeCode: SizeCode; priceVnd: number }[];
        optionOverrides: { optionValueId: string; priceVnd: number }[];
      }
    | undefined;
  initialRecipes: {
    sizeCode: SizeCode;
    changeReason: string;
    items: RecipeItemInput[];
    steps: string[];
  }[];
}

const ALLOWED_IMAGE_TYPES: readonly string[] = ["image/jpeg", "image/png", "image/webp"];
const invalidImage = (message: string) => caError(422, "CA_IMAGE_INVALID", message);
const notReady = (problems: unknown) =>
  caError(409, "CA_PRODUCT_NOT_READY", "Món chưa đủ điều kiện mở bán.", { problems });

export function normalizeOptionConfig(
  configs: readonly OptionConfigInput[],
): ProductOptionGroupConfig[] {
  return configs.map((config, index) => ({
    optionGroupId: config.optionGroupId,
    isRequired: config.isRequired,
    minSelect: config.minSelect,
    maxSelect: config.maxSelect,
    maxQuantityPerValue: config.maxQuantityPerValue,
    sortOrder: config.sortOrder ?? index + 1,
    values: config.values.map((value, position) => ({
      optionValueId: value.optionValueId,
      isDefault: value.isDefault ?? false,
      sortOrder: value.sortOrder ?? position + 1,
    })),
  }));
}

/** Sugar/ice groups are single-choice; priced kinds carry no recipe factor. */
function factorFor(kind: OptionGroupKind, factor: string | null | undefined) {
  if (kind === "SUGAR_LEVEL" || kind === "ICE_LEVEL") return factor ?? "1.000";
  if (factor !== null && factor !== undefined)
    throw caError(
      422,
      "CA_OPTION_CONFIG_INVALID",
      "Chỉ giá trị đường/đá mới có hệ số định lượng (recipeFactor).",
    );
  return null;
}

export function createProductsService(deps: CatalogDeps) {
  const { repository, unitOfWork, clock } = deps;

  async function detail(repo: CatalogRepository, productId: string) {
    const product = await repo.findProduct(productId);
    if (!product) throw notFound();
    const ctx = await adminContext(repo, clock());
    const optionValueIds = product.optionGroups.flatMap((config) =>
      config.values.map((value) => value.optionValueId),
    );
    const variantIds = product.variants.map((variant) => variant.id);
    const [recipes, pending] = await Promise.all([
      repo.approvedRecipeHeaders({ variantIds, optionValueIds }),
      repo.pendingVariantPrices(variantIds),
    ]);
    return productDetail(ctx, product, recipes, pending);
  }

  async function groupView(repo: CatalogRepository, id: string) {
    const group = await repo.findOptionGroup(id);
    if (!group) throw notFound();
    return optionGroupView(group);
  }

  async function readinessOf(
    repo: CatalogRepository,
    product: Parameters<typeof checkReadiness>[1],
  ) {
    const ctx = await adminContext(repo, clock());
    const recipes = await repo.approvedRecipeHeaders({
      variantIds: product.variants.map((variant) => variant.id),
      optionValueIds: product.optionGroups.flatMap((config) =>
        config.values.map((value) => value.optionValueId),
      ),
    });
    return { ctx, readiness: checkReadiness(ctx, product, new Set(recipes.keys())) };
  }

  async function guardedUpdate(
    repo: CatalogRepository,
    id: string,
    lockVersion: number | undefined,
    patch: Parameters<CatalogRepository["updateProduct"]>[2],
  ) {
    if (!(await repo.updateProduct(id, { lockVersion }, patch))) throw versionConflict();
  }

  async function loadProduct(repo: CatalogRepository, id: string, lockVersion?: number) {
    const product = await repo.findProduct(id);
    if (!product) throw notFound();
    if (lockVersion !== undefined) assertVersion(product.lockVersion, lockVersion);
    return product;
  }

  return {
    // --- Categories (C1–C3) -------------------------------------------------
    async listCategories(context: AuthContext, filter: { isActive?: boolean | undefined }) {
      await requireStaff(deps, context, "catalog.read");
      return repository.listCategories(filter);
    },
    async createCategory(context: AuthContext, input: CategoryInput) {
      await requireStaff(deps, context, "catalog.manage");
      return unitOfWork.run(async (repo) => {
        if (await repo.categoryCodeExists(input.code))
          throw caError(409, "CA_CATEGORY_CODE_TAKEN", "Mã danh mục đã tồn tại.");
        return repo.createCategory(input);
      });
    },
    async updateCategory(
      context: AuthContext,
      id: string,
      patch: Patch<Omit<CategoryInput, "code">>,
    ) {
      await requireStaff(deps, context, "catalog.manage");
      return unitOfWork.run(async (repo) => {
        const category = await repo.findCategory(id);
        if (!category) throw notFound();
        // Same guard as option groups: an inactive category hides its products from the menu,
        // so it cannot be turned off while it still holds products on sale.
        if (patch.isActive === false && category.isActive) {
          const ctx = await adminContext(repo, clock());
          const blocking = [...ctx.products.values()]
            .filter((product) => product.categoryId === id && product.status === "ACTIVE")
            .map((product) => product.code)
            .sort();
          if (blocking.length)
            throw caError(
              409,
              "CA_CATEGORY_IN_USE",
              "Danh mục còn món đang bán. Ngừng bán hoặc chuyển các món đó sang danh mục khác trước.",
              { products: blocking },
            );
        }
        return repo.updateCategory(id, patch);
      });
    },

    // --- Option groups (G1–G5) ---------------------------------------------
    async listOptionGroups(context: AuthContext) {
      await requireStaff(deps, context, "catalog.read");
      return (await repository.listOptionGroups()).map(optionGroupView);
    },
    async createOptionGroup(context: AuthContext, input: OptionGroupInput) {
      await requireStaff(deps, context, "catalog.manage");
      if (
        (input.kind === "SUGAR_LEVEL" || input.kind === "ICE_LEVEL") &&
        input.selectionMode !== "SINGLE"
      )
        throw caError(422, "CA_OPTION_CONFIG_INVALID", "Nhóm đường/đá luôn là chọn một (SINGLE).");
      return unitOfWork.run(async (repo) => {
        if (await repo.optionGroupCodeExists(input.code))
          throw caError(409, "CA_OPTION_CODE_TAKEN", "Mã nhóm tùy chọn đã tồn tại.");
        const id = await repo.createOptionGroup(input);
        return groupView(repo, id);
      });
    },
    async updateOptionGroup(
      context: AuthContext,
      id: string,
      patch: {
        name?: string | undefined;
        sortOrder?: number | undefined;
        isActive?: boolean | undefined;
      },
    ) {
      await requireStaff(deps, context, "catalog.manage");
      return unitOfWork.run(async (repo) => {
        const group = await repo.findOptionGroup(id);
        if (!group) throw notFound();
        if (patch.isActive === false && group.isActive) {
          const blocking = activeProductsDependingOn(await adminContext(repo, clock()), {
            optionGroupId: id,
          });
          if (blocking.length)
            throw optionInUse(
              "Nhóm tùy chọn đang là nhóm bắt buộc của món đang bán. Bỏ nhóm khỏi các món đó trước.",
              blocking,
            );
        }
        await repo.updateOptionGroup(id, patch);
        return groupView(repo, id);
      });
    },
    async createOptionValue(
      context: AuthContext,
      optionGroupId: string,
      input: Omit<OptionValueInput, "recipeFactor"> & { recipeFactor?: string | null | undefined },
    ) {
      await requireStaff(deps, context, "catalog.manage");
      return unitOfWork.run(async (repo) => {
        const group = await repo.findOptionGroup(optionGroupId);
        if (!group) throw notFound();
        if (await repo.optionValueCodeExists(optionGroupId, input.code))
          throw caError(409, "CA_OPTION_CODE_TAKEN", "Mã giá trị đã tồn tại trong nhóm.");
        await repo.createOptionValue(optionGroupId, {
          ...input,
          recipeFactor: factorFor(group.kind, input.recipeFactor),
        });
        return groupView(repo, optionGroupId);
      });
    },
    async updateOptionValue(
      context: AuthContext,
      id: string,
      patch: {
        name?: string | undefined;
        recipeFactor?: string | null | undefined;
        sortOrder?: number | undefined;
        isActive?: boolean | undefined;
      },
    ) {
      const { user } = await requireStaff(deps, context, "catalog.manage");
      return unitOfWork.run(async (repo) => {
        const value = await repo.findOptionValue(id);
        if (!value) throw notFound();
        const group = await repo.findOptionGroup(value.optionGroupId);
        if (!group) throw notFound();
        if (patch.isActive === false && value.isActive) {
          const blocking = activeProductsDependingOn(await adminContext(repo, clock()), {
            optionValueId: id,
          });
          if (blocking.length)
            throw optionInUse(
              "Giá trị đang là mặc định của món đang bán. Đổi mặc định của các món đó trước.",
              blocking,
            );
        }
        const { recipeFactor, ...rest } = patch;
        const factor = recipeFactor === undefined ? undefined : factorFor(group.kind, recipeFactor);
        await repo.updateOptionValue(id, {
          ...rest,
          ...(factor === undefined ? {} : { recipeFactor: factor }),
        });
        // The factor changes ingredient quantities of every recipe that scales by this group
        // without a new recipe version, so the change is recorded in the audit log.
        if (factor !== undefined && toMilli(factor ?? "1") !== (value.recipeFactorMilli ?? 1000))
          await repo.audit({
            actorId: user.id,
            targetId: id,
            action: "CATALOG_OPTION_FACTOR_CHANGED",
            reason: `Đổi hệ số định lượng ${group.code}:${value.code}`,
            details: { from: value.recipeFactor, to: factor },
          });
        return groupView(repo, group.id);
      });
    },

    // --- Products (R1–R8) ---------------------------------------------------
    async listProducts(context: AuthContext, filter: ProductFilter) {
      await requireStaff(deps, context, "catalog.read");
      const [page, ctx] = await Promise.all([
        repository.listProducts(filter),
        adminContext(repository, clock()),
      ]);
      return {
        items: page.items.map((product) => productSummary(ctx, product)),
        total: page.total,
      };
    },
    async getProduct(context: AuthContext, id: string) {
      await requireStaff(deps, context, "catalog.read");
      return detail(repository, id);
    },
    async readiness(context: AuthContext, id: string) {
      await requireStaff(deps, context, "catalog.read");
      return (await readinessOf(repository, await loadProduct(repository, id))).readiness;
    },

    /** R3 (CA-UC-01): product, sizes, options, combo and optional draft prices/recipes in one transaction. */
    async createProduct(context: AuthContext, input: CreateProductInput) {
      const { user } = await requireStaff(deps, context, "catalog.manage");
      const created = await unitOfWork.run(async (repo) => {
        if (await repo.productCodeExists(input.code))
          throw caError(409, "CA_PRODUCT_CODE_TAKEN", "Mã món đã tồn tại.");
        if (!(await repo.findCategory(input.categoryId))) throw notFound();
        const now = clock();
        const before = await adminContext(repo, now);
        const variants = normalizeVariants(input.type, input.name, input.variants);
        const optionGroups = normalizeOptionConfig(input.optionGroups);
        validateOptionConfig(before, input.type, optionGroups);
        const comboItems = input.comboItems.map((item) => ({
          variantId: item.componentVariantId,
          quantity: item.quantity,
        }));
        validateComboItems(before, input.type, comboItems);
        const productId = await repo.createProduct({
          code: input.code,
          type: input.type,
          name: input.name,
          description: input.description,
          categoryId: input.categoryId,
          tags: input.tags,
          isFeatured: input.isFeatured,
          featuredRank: input.featuredRank,
          sortOrder: input.sortOrder,
          createdById: user.id,
          variants,
          optionGroups,
          comboItems,
        });
        const ctx = await adminContext(repo, now);
        const product = ctx.products.get(productId);
        if (!product) throw notFound();
        const variantBySize = new Map(
          product.variants.map((variant) => [variant.sizeCode, variant]),
        );
        const sizeVariant = (sizeCode: SizeCode, code: string) => {
          const variant = variantBySize.get(sizeCode);
          if (!variant) throw caError(422, code, `Món không có size ${sizeCode}.`);
          return variant;
        };

        let createdPriceListId: string | null = null;
        if (input.initialPrices) {
          const configured = new Set(
            optionGroups.flatMap((c) => c.values.map((v) => v.optionValueId)),
          );
          const items: PriceItemInput[] = [
            ...input.initialPrices.variants.map((line) => ({
              variantId: sizeVariant(line.sizeCode, "CA_PRICE_TARGET_INVALID").id,
              optionValueId: null,
              productId: null,
              priceVnd: line.priceVnd,
            })),
            ...input.initialPrices.optionOverrides.map((line) => {
              if (!configured.has(line.optionValueId))
                throw caError(422, "CA_PRICE_TARGET_INVALID", "Tùy chọn chưa được bật cho món.");
              return {
                variantId: null,
                optionValueId: line.optionValueId,
                productId,
                priceVnd: line.priceVnd,
              };
            }),
          ];
          validatePriceItems(ctx, items);
          createdPriceListId = await repo.createPriceList({
            code: await repo.nextPriceListCode(now.getUTCFullYear()),
            name: `Giá khởi tạo ${input.code}`,
            effectiveFrom: input.initialPrices.effectiveFrom,
            note: "",
            createdById: user.id,
            items,
          });
        }

        const createdRecipeIds: string[] = [];
        for (const recipe of input.initialRecipes) {
          const variant = sizeVariant(recipe.sizeCode, "CA_RECIPE_TARGET_INVALID");
          const target = {
            targetType: "VARIANT" as const,
            variantId: variant.id,
            optionValueId: null,
            outputItemId: null,
          };
          const scaleKinds = validateRecipeTarget(ctx, target, null);
          const inventory = new Map(
            (await repo.findInventoryItems(recipe.items.map((item) => item.inventoryItemId))).map(
              (item) => [item.id, item],
            ),
          );
          validateRecipeContent(target, "1", recipe.items, inventory, scaleKinds);
          createdRecipeIds.push(
            await repo.createRecipe({
              ...target,
              code: `RC-${variant.sku}-V1`,
              versionNo: 1,
              yieldQuantity: "1",
              changeReason: recipe.changeReason,
              items: recipe.items,
              steps: recipe.steps,
              createdById: user.id,
            }),
          );
        }
        return { productId, createdPriceListId, createdRecipeIds };
      });
      return {
        ...(await detail(repository, created.productId)),
        createdPriceListId: created.createdPriceListId,
        createdRecipeIds: created.createdRecipeIds,
      };
    },

    async updateProduct(
      context: AuthContext,
      id: string,
      input: Patch<ProductFields> & { lockVersion: number },
    ) {
      await requireStaff(deps, context, "catalog.manage");
      const { lockVersion, ...patch } = input;
      await unitOfWork.run(async (repo) => {
        await loadProduct(repo, id, lockVersion);
        if (patch.categoryId && !(await repo.findCategory(patch.categoryId))) throw notFound();
        await guardedUpdate(repo, id, lockVersion, patch);
      });
      return detail(repository, id);
    },

    /** R5 (BR-11): only an unused DRAFT product can be deleted. */
    async deleteProduct(context: AuthContext, id: string) {
      await requireStaff(deps, context, "catalog.manage");
      const imageKey = await unitOfWork.run(async (repo) => {
        const product = await loadProduct(repo, id);
        assertState(product.status, ["DRAFT"]);
        const usage = await repo.productUsage(id);
        if (usage.blocking.length)
          throw caError(409, "CA_IN_USE", "Món đã được dùng nên không xóa được.", {
            references: usage.blocking,
          });
        await repo.deleteProduct(id);
        return product.imageKey;
      });
      if (imageKey && deps.images) await deps.images.deleteImage(imageKey).catch(() => undefined);
    },

    /** R7 (BR-10, BR-11, BR-18). */
    async activateProduct(context: AuthContext, id: string, input: { lockVersion: number }) {
      const { user } = await requireStaff(deps, context, "catalog.approve");
      await unitOfWork.run(async (repo) => {
        const product = await loadProduct(repo, id, input.lockVersion);
        assertState(product.status, ["DRAFT", "INACTIVE"]);
        const { readiness } = await readinessOf(repo, product);
        if (!readiness.isReady) throw notReady(readiness.problems);
        await guardedUpdate(repo, id, input.lockVersion, { status: "ACTIVE" });
        await repo.audit({
          actorId: user.id,
          targetId: id,
          action: "CATALOG_PRODUCT_ACTIVATED",
          reason: "Mở bán món",
          details: { code: product.code, from: product.status },
        });
      });
      return detail(repository, id);
    },

    /** R8: hides the product from menus; combos using it become unavailable (BR-11). */
    async deactivateProduct(
      context: AuthContext,
      id: string,
      input: { lockVersion: number; reason: string },
    ) {
      const { user } = await requireStaff(deps, context, "catalog.approve");
      await unitOfWork.run(async (repo) => {
        const product = await loadProduct(repo, id, input.lockVersion);
        assertState(product.status, ["ACTIVE"]);
        await guardedUpdate(repo, id, input.lockVersion, { status: "INACTIVE" });
        await repo.audit({
          actorId: user.id,
          targetId: id,
          action: "CATALOG_PRODUCT_DEACTIVATED",
          reason: input.reason,
          details: { code: product.code },
        });
      });
      return detail(repository, id);
    },

    // --- Sizes, options, combo (R9–R12) ------------------------------------
    async addVariant(
      context: AuthContext,
      productId: string,
      input: {
        sizeCode: SizeCode;
        displayName?: string | undefined;
        sortOrder?: number | undefined;
      },
    ) {
      await requireStaff(deps, context, "catalog.manage");
      await unitOfWork.run(async (repo) => {
        const product = await loadProduct(repo, productId);
        if (product.type !== "DRINK")
          throw caError(422, "CA_INVALID_SIZE_SET", "Chỉ đồ uống mới thêm được size.");
        validateSizeSet(product.type, [...product.variants.map((v) => v.sizeCode), input.sizeCode]);
        const [variant] = normalizeVariants(product.type, product.name, [
          { ...input, sortOrder: input.sortOrder ?? product.variants.length + 1 },
        ]) as [ReturnType<typeof normalizeVariants>[number]];
        const variantId = await repo.addVariant(
          productId,
          `${product.code}-${variant.sizeCode}`,
          variant,
        );
        // A new size of an ACTIVE product has no price or recipe yet. It starts unused so it
        // cannot become sellable by a later price approval; enabling it re-checks readiness.
        if (product.status === "ACTIVE") await repo.updateVariant(variantId, { isActive: false });
        await guardedUpdate(repo, productId, undefined, {});
      });
      return detail(repository, productId);
    },

    async updateVariant(
      context: AuthContext,
      variantId: string,
      patch: {
        displayName?: string | undefined;
        sortOrder?: number | undefined;
        isActive?: boolean | undefined;
      },
    ) {
      await requireStaff(deps, context, "catalog.manage");
      const productId = await unitOfWork.run(async (repo) => {
        const variant = await repo.findVariant(variantId);
        if (!variant) throw notFound();
        if (patch.isActive === false && variant.isActive && variant.productStatus === "ACTIVE") {
          const product = await loadProduct(repo, variant.productId);
          if (product.variants.filter((v) => v.isActive).length <= 1)
            throw caError(
              409,
              "CA_INVALID_STATE",
              "Món đang bán phải còn ít nhất một size đang dùng.",
            );
        }
        if (patch.isActive === true && !variant.isActive && variant.productStatus === "ACTIVE") {
          // Enabling a size of an ACTIVE product: it needs a price and an approved recipe (BR-10).
          const product = await loadProduct(repo, variant.productId);
          const enabled = {
            ...product,
            variants: product.variants.map((v) =>
              v.id === variantId ? { ...v, isActive: true } : v,
            ),
          };
          const { readiness } = await readinessOf(repo, enabled);
          if (!readiness.isReady) throw notReady(readiness.problems);
        }
        await repo.updateVariant(variantId, patch);
        await guardedUpdate(repo, variant.productId, undefined, {});
        return variant.productId;
      });
      return detail(repository, productId);
    },

    /** R11 (CA-FR-05, BR-04/05). */
    async replaceOptions(
      context: AuthContext,
      productId: string,
      input: { lockVersion: number; optionGroups: OptionConfigInput[] },
    ) {
      await requireStaff(deps, context, "catalog.manage");
      await unitOfWork.run(async (repo) => {
        const product = await loadProduct(repo, productId, input.lockVersion);
        const configs = normalizeOptionConfig(input.optionGroups);
        const { ctx, readiness } = await readinessOf(repo, { ...product, optionGroups: configs });
        validateOptionConfig(ctx, product.type, configs);
        if (product.status === "ACTIVE" && !readiness.isReady) throw notReady(readiness.problems);
        await repo.replaceOptionConfig(productId, configs);
        await guardedUpdate(repo, productId, input.lockVersion, {});
      });
      return detail(repository, productId);
    },

    /** R12 (CA-FR-06). */
    async replaceComboItems(
      context: AuthContext,
      productId: string,
      input: { lockVersion: number; items: { componentVariantId: string; quantity: number }[] },
    ) {
      await requireStaff(deps, context, "catalog.manage");
      await unitOfWork.run(async (repo) => {
        const product = await loadProduct(repo, productId, input.lockVersion);
        if (product.type !== "COMBO")
          throw caError(422, "CA_COMBO_INVALID", "Chỉ combo mới có thành phần.");
        const items = input.items.map((item) => ({
          variantId: item.componentVariantId,
          quantity: item.quantity,
        }));
        const { ctx, readiness } = await readinessOf(repo, { ...product, comboItems: items });
        validateComboItems(ctx, product.type, items, product.id);
        if (product.status === "ACTIVE" && !readiness.isReady) throw notReady(readiness.problems);
        await repo.replaceComboItems(productId, items);
        await guardedUpdate(repo, productId, input.lockVersion, {});
      });
      return detail(repository, productId);
    },

    // --- Image (R13–R14, BR-19) ---------------------------------------------
    async uploadImage(
      context: AuthContext,
      productId: string,
      input: { contentType: string; data: Uint8Array },
    ) {
      await requireStaff(deps, context, "catalog.manage");
      const images = deps.images;
      if (!images) throw caError(503, "CA_IMAGE_STORAGE_DISABLED", "Chức năng lưu ảnh đang tắt.");
      if (!ALLOWED_IMAGE_TYPES.includes(input.contentType))
        throw invalidImage("Ảnh phải là JPEG, PNG hoặc WebP.");
      if (input.data.byteLength === 0 || input.data.byteLength > deps.settings.maxImageBytes)
        throw invalidImage("Ảnh rỗng hoặc vượt quá dung lượng cho phép.");
      await loadProduct(repository, productId);
      let stored;
      try {
        stored = await images.uploadImage({
          data: input.data,
          contentType: input.contentType as ImageContentType,
        });
      } catch (error) {
        if (error instanceof AppError && (error.status === 415 || error.status === 422))
          throw invalidImage("Nội dung tệp không phải ảnh hợp lệ.");
        throw error;
      }
      let previousKey: string | null = null;
      let lockVersion: number;
      try {
        lockVersion = await unitOfWork.run(async (repo) => {
          const product = await loadProduct(repo, productId);
          previousKey = product.imageKey;
          await guardedUpdate(repo, productId, product.lockVersion, {
            imageKey: stored.key,
            imageUrl: stored.url,
          });
          return product.lockVersion + 1;
        });
      } catch (error) {
        await images.deleteImage(stored.key).catch(() => undefined);
        throw error;
      }
      if (previousKey) await images.deleteImage(previousKey).catch(() => undefined);
      return { imageUrl: stored.url, lockVersion };
    },

    async deleteImage(context: AuthContext, productId: string) {
      await requireStaff(deps, context, "catalog.manage");
      const previousKey = await unitOfWork.run(async (repo) => {
        const product = await loadProduct(repo, productId);
        if (!product.imageKey && !product.imageUrl) return null;
        await guardedUpdate(repo, productId, product.lockVersion, {
          imageKey: null,
          imageUrl: null,
        });
        return product.imageKey;
      });
      if (previousKey && deps.images)
        await deps.images.deleteImage(previousKey).catch(() => undefined);
    },
  };
}
