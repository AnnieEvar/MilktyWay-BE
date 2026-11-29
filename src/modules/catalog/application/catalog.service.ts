import { AppError, notFound } from "../../../shared/application/errors.js";
import type { AuthContext } from "../../../shared/application/auth-context.js";
import { menuCategories, menuOptionGroups, menuProduct, menuProducts } from "../domain/menu.js";
import { buildCatalogContext, priceLines, type QuoteLineInput } from "../domain/pricing.js";
import { computeRequirements } from "../domain/requirements.js";
import { requireStaff, type CatalogDeps } from "./catalog.deps.js";
import { createMenuLocksService } from "./menu-locks.service.js";
import type { MenuBranch } from "./ports/catalog.repository.js";
import { createPriceListsService } from "./price-lists.service.js";
import { createProductsService } from "./products.service.js";
import { createRecipesService } from "./recipes.service.js";

const branchNotFound = () =>
  new AppError(
    404,
    "CA_BRANCH_NOT_FOUND",
    "Chi nhánh không tồn tại hoặc đang tạm ngừng hoạt động.",
  );

/** The catalog module's single entry point: public menu/pricing plus every staff use case. */
export function createCatalogService(deps: CatalogDeps) {
  const publicService = createPublicCatalogService(deps);
  return {
    ...publicService,
    ...createProductsService(deps),
    ...createPriceListsService(deps),
    ...createRecipesService(deps),
    ...createMenuLocksService(deps),
    /** E10 over HTTP: kitchen display or inventory staff. */
    async requirementsFor(context: AuthContext, input: { lines: QuoteLineInput[] }) {
      await requireStaff(deps, context, "orders.kitchen", "inventory.read");
      return publicService.requirements(input);
    },
  };
}

function createPublicCatalogService(deps: Pick<CatalogDeps, "repository" | "clock">) {
  const { repository, clock } = deps;

  async function activeBranch(branchId: string): Promise<MenuBranch> {
    const branch = await repository.findBranch(branchId);
    if (!branch?.isActive) throw branchNotFound();
    return branch;
  }

  async function contextFor(branchId: string, at: Date) {
    const branch = await activeBranch(branchId);
    const data = await repository.loadCatalogData({ branchId, at });
    return { branch, ctx: buildCatalogContext(data, at) };
  }

  const branchView = (branch: MenuBranch) => ({
    id: branch.id,
    code: branch.code,
    name: branch.name,
    isActive: branch.isActive,
    acceptsOnline: branch.acceptsOnline,
  });

  return {
    /** P1: full public menu of one branch. */
    async getMenu(branchId: string) {
      const at = clock();
      const { branch, ctx } = await contextFor(branchId, at);
      return {
        branch: branchView(branch),
        generatedAt: at,
        categories: menuCategories(ctx),
        optionGroups: menuOptionGroups(ctx),
        products: menuProducts(ctx),
      };
    },

    /** P2: one ACTIVE product of the menu. */
    async getMenuProduct(branchId: string, productId: string) {
      const { ctx } = await contextFor(branchId, clock());
      const product = ctx.products.get(productId);
      if (
        !product ||
        product.status !== "ACTIVE" ||
        !ctx.categories.get(product.categoryId)?.isActive
      )
        throw notFound();
      return menuProduct(ctx, product);
    },

    /** P3 and the internal pricing port for the order module. */
    async quote(input: { branchId: string; lines: QuoteLineInput[] }) {
      const at = clock();
      const { branch, ctx } = await contextFor(input.branchId, at);
      return { branchId: branch.id, pricedAt: at, ...priceLines(ctx, input.lines) };
    },

    /** E10 (also used by KDS/IN later). Branch locks do not affect requirements. */
    async requirements(input: { lines: QuoteLineInput[] }) {
      const ctx = buildCatalogContext(
        await repository.loadCatalogData({ branchId: null, at: clock() }),
        clock(),
      );
      const variantIds = new Set<string>();
      for (const line of input.lines) {
        const entry = ctx.variants.get(line.variantId);
        if (!entry) continue;
        variantIds.add(entry.variant.id);
        for (const component of entry.product.comboItems) variantIds.add(component.variantId);
      }
      const recipes = await repository.loadApprovedRecipes({
        variantIds: [...variantIds],
        optionValueIds: input.lines.flatMap((line) =>
          line.options.map((option) => option.optionValueId),
        ),
      });
      return computeRequirements(
        ctx,
        {
          forVariant: (id) => recipes.byVariant.get(id),
          forOptionValue: (id) => recipes.byOptionValue.get(id),
        },
        input.lines,
      );
    },
  };
}

export type CatalogService = ReturnType<typeof createCatalogService>;
