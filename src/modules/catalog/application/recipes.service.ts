/** Versioned, approval-based recipes (API E1–E9, BR-13, BR-15, BR-18). */
import { notFound } from "../../../shared/application/errors.js";
import type { AuthContext } from "../../../shared/application/auth-context.js";
import type {
  RecipeFilter,
  RecipeItemInput,
  RecipeRecord,
  RecipeStatus,
  RecipeTarget,
} from "../domain/admin.js";
import { fromMilli } from "../domain/catalog.js";
import type { CatalogContext } from "../domain/pricing.js";
import {
  allowedFrom,
  assertReviewer,
  assertState,
  assertVersion,
  positiveDecimal,
  validateRecipeContent,
  validateRecipeTarget,
  versionConflict,
  type WorkflowAction,
} from "../domain/rules.js";
import {
  adminContext,
  requireAuthorAndApprover,
  requireStaff,
  type CatalogDeps,
} from "./catalog.deps.js";
import type { CatalogRepository } from "./ports/catalog.repository.js";
import { recipeSummary } from "./views.js";

export type CreateRecipeInput =
  | {
      fromRecipeId: string;
      changeReason: string;
    }
  | (RecipeTarget & {
      yieldQuantity: string;
      changeReason: string;
      items: RecipeItemInput[];
      steps: string[];
    });

const decimal = (value: string, field: string) => fromMilli(positiveDecimal(value, field));
const normalizeItems = (items: readonly RecipeItemInput[]) =>
  items.map((item, index) => ({
    ...item,
    quantity: decimal(item.quantity, `items[${index}].quantity`),
  }));

/** Code of a recipe: RC-{SKU | option code | output item code}-V{n}, as in the seed. */
function recipeCode(
  ctx: CatalogContext,
  target: RecipeTarget,
  outputCode: string | null,
  versionNo: number,
) {
  const label =
    target.targetType === "VARIANT"
      ? ctx.variants.get(target.variantId as string)?.variant.sku
      : target.targetType === "OPTION_VALUE"
        ? ctx.values.get(target.optionValueId as string)?.code
        : outputCode;
  return `RC-${label ?? "X"}-V${versionNo}`;
}

export function createRecipesService(deps: CatalogDeps) {
  const { repository, unitOfWork, clock, settings } = deps;

  async function find(repo: CatalogRepository, id: string) {
    const recipe = await repo.findRecipe(id);
    if (!recipe) throw notFound();
    return recipe;
  }

  async function load(
    repo: CatalogRepository,
    id: string,
    action: WorkflowAction,
    lockVersion?: number,
  ) {
    const recipe = await find(repo, id);
    assertState(recipe.status, allowedFrom(action));
    if (lockVersion !== undefined) assertVersion(recipe.lockVersion, lockVersion);
    return recipe;
  }

  /** Validates target + content against the current catalog and inventory items. */
  async function validate(
    repo: CatalogRepository,
    target: RecipeTarget,
    yieldQuantity: string,
    items: readonly RecipeItemInput[],
  ) {
    const ctx = await adminContext(repo, clock());
    const refs = await repo.findInventoryItems([
      ...items.map((item) => item.inventoryItemId),
      ...(target.outputItemId ? [target.outputItemId] : []),
    ]);
    const inventory = new Map(refs.map((ref) => [ref.id, ref]));
    const output = target.outputItemId ? (inventory.get(target.outputItemId) ?? null) : null;
    const scaleKinds = validateRecipeTarget(ctx, target, output);
    validateRecipeContent(target, yieldQuantity, items, inventory, scaleKinds);
    return { ctx, outputCode: output?.code ?? null };
  }

  async function transition(
    repo: CatalogRepository,
    recipe: RecipeRecord,
    action: WorkflowAction,
    lockVersion: number | undefined,
    patch: Parameters<CatalogRepository["updateRecipe"]>[2],
  ) {
    const guard = { status: allowedFrom(action), lockVersion };
    if (!(await repo.updateRecipe(recipe.id, guard, patch))) throw versionConflict();
  }

  /**
   * Shared by approve (from PENDING_APPROVAL) and apply (from DRAFT): content is validated again,
   * the previous APPROVED version of the same target becomes SUPERSEDED, one audit row is written.
   * Returns the id of the superseded recipe, if any.
   */
  async function approveIn(
    repo: CatalogRepository,
    recipe: RecipeRecord,
    reviewerId: string,
    action: "approve" | "apply",
    lockVersion: number | undefined,
    note: string,
  ) {
    assertReviewer(recipe.createdById, reviewerId, settings.requireSeparateApprover);
    await validate(repo, recipe, recipe.yieldQuantity, recipe.items);
    const now = clock();
    const previous = await repo.findApprovedRecipeId(recipe, recipe.id);
    if (
      previous &&
      !(await repo.updateRecipe(previous, { status: "APPROVED" }, { status: "SUPERSEDED" }))
    )
      throw versionConflict();
    await transition(repo, recipe, action, lockVersion, {
      status: "APPROVED",
      approvedAt: now,
      ...(action === "apply" ? { submittedAt: now } : {}),
      reviewedById: reviewerId,
      reviewedAt: now,
      reviewNote: note,
    });
    await repo.audit({
      actorId: reviewerId,
      targetId: recipe.id,
      action: "CATALOG_RECIPE_APPROVED",
      reason: note || (action === "apply" ? "Áp dụng công thức" : "Duyệt công thức"),
      details: {
        code: recipe.code,
        versionNo: recipe.versionNo,
        supersededRecipeId: previous,
        direct: action === "apply",
      },
    });
    return previous;
  }

  return {
    async listRecipes(context: AuthContext, filter: RecipeFilter) {
      await requireStaff(deps, context, "catalog.read");
      const page = await repository.listRecipes(filter);
      return { items: page.items.map(recipeSummary), total: page.total };
    },
    async getRecipe(context: AuthContext, id: string) {
      await requireStaff(deps, context, "catalog.read");
      return find(repository, id);
    },

    /** E3: a new draft, or a new version copied from an existing recipe (CA-UC-05). */
    async createRecipe(context: AuthContext, input: CreateRecipeInput) {
      const { user } = await requireStaff(deps, context, "catalog.manage");
      const id = await unitOfWork.run(async (repo) => {
        let target: RecipeTarget;
        let content: { yieldQuantity: string; items: RecipeItemInput[]; steps: string[] };
        if ("fromRecipeId" in input) {
          const source = await find(repo, input.fromRecipeId);
          target = {
            targetType: source.targetType,
            variantId: source.variantId,
            optionValueId: source.optionValueId,
            outputItemId: source.outputItemId,
          };
          content = {
            yieldQuantity: source.yieldQuantity,
            items: source.items.map(({ inventoryItemId, quantity, scaleBy, note }) => ({
              inventoryItemId,
              quantity,
              scaleBy,
              note,
            })),
            steps: source.steps.map((step) => step.instruction),
          };
        } else {
          target = {
            targetType: input.targetType,
            variantId: input.variantId,
            optionValueId: input.optionValueId,
            outputItemId: input.outputItemId,
          };
          content = { yieldQuantity: input.yieldQuantity, items: input.items, steps: input.steps };
        }
        const { ctx, outputCode } = await validate(
          repo,
          target,
          content.yieldQuantity,
          content.items,
        );
        const versionNo = (await repo.maxRecipeVersion(target)) + 1;
        return repo.createRecipe({
          ...target,
          code: recipeCode(ctx, target, outputCode, versionNo),
          versionNo,
          yieldQuantity: decimal(content.yieldQuantity, "yieldQuantity"),
          changeReason: input.changeReason,
          items: normalizeItems(content.items),
          steps: content.steps,
          createdById: user.id,
        });
      });
      return find(repository, id);
    },

    async updateRecipe(
      context: AuthContext,
      id: string,
      input: {
        lockVersion: number;
        yieldQuantity?: string | undefined;
        changeReason?: string | undefined;
        items?: RecipeItemInput[] | undefined;
        steps?: string[] | undefined;
      },
    ) {
      await requireStaff(deps, context, "catalog.manage");
      await unitOfWork.run(async (repo) => {
        const recipe = await load(repo, id, "update", input.lockVersion);
        const yieldQuantity = input.yieldQuantity ?? recipe.yieldQuantity;
        const items = input.items ?? recipe.items;
        await validate(repo, recipe, yieldQuantity, items);
        await transition(repo, recipe, "update", input.lockVersion, {
          ...(input.yieldQuantity === undefined
            ? {}
            : { yieldQuantity: decimal(yieldQuantity, "yieldQuantity") }),
          ...(input.changeReason === undefined ? {} : { changeReason: input.changeReason }),
          ...(input.items === undefined ? {} : { items: normalizeItems(input.items) }),
          ...(input.steps === undefined ? {} : { steps: input.steps }),
        });
      });
      return find(repository, id);
    },

    /** E5: drafts and rejected versions only. */
    async deleteRecipe(context: AuthContext, id: string) {
      await requireStaff(deps, context, "catalog.manage");
      const deletable: RecipeStatus[] = ["DRAFT", "REJECTED"];
      await unitOfWork.run(async (repo) => {
        const recipe = await find(repo, id);
        assertState(recipe.status, deletable);
        if (!(await repo.deleteRecipe(id, { status: deletable }))) throw versionConflict();
      });
    },

    async submitRecipe(context: AuthContext, id: string, input: { lockVersion: number }) {
      await requireStaff(deps, context, "catalog.manage");
      await unitOfWork.run(async (repo) => {
        const recipe = await load(repo, id, "submit", input.lockVersion);
        await validate(repo, recipe, recipe.yieldQuantity, recipe.items);
        await transition(repo, recipe, "submit", input.lockVersion, {
          status: "PENDING_APPROVAL",
          submittedAt: clock(),
        });
      });
      return find(repository, id);
    },

    async withdrawRecipe(context: AuthContext, id: string, input: { lockVersion: number }) {
      await requireStaff(deps, context, "catalog.manage");
      await unitOfWork.run(async (repo) => {
        const recipe = await load(repo, id, "withdraw", input.lockVersion);
        await transition(repo, recipe, "withdraw", input.lockVersion, {
          status: "DRAFT",
          submittedAt: null,
        });
      });
      return find(repository, id);
    },

    /** E8: the previous APPROVED version becomes SUPERSEDED in the same transaction. */
    async approveRecipe(context: AuthContext, id: string, input: { note: string }) {
      const { user } = await requireStaff(deps, context, "catalog.approve");
      const supersededRecipeId = await unitOfWork.run(async (repo) =>
        approveIn(repo, await load(repo, id, "approve"), user.id, "approve", undefined, input.note),
      );
      return { recipe: await find(repository, id), supersededRecipeId };
    },

    /** E11: DRAFT → APPROVED in one step (submit + approve) for the single owner. */
    async applyRecipe(
      context: AuthContext,
      id: string,
      input: { lockVersion: number; note: string },
    ) {
      const { user } = await requireAuthorAndApprover(deps, context);
      const supersededRecipeId = await unitOfWork.run(async (repo) =>
        approveIn(
          repo,
          await load(repo, id, "apply", input.lockVersion),
          user.id,
          "apply",
          input.lockVersion,
          input.note,
        ),
      );
      return { recipe: await find(repository, id), supersededRecipeId };
    },

    async rejectRecipe(context: AuthContext, id: string, input: { note: string }) {
      const { user } = await requireStaff(deps, context, "catalog.approve");
      await unitOfWork.run(async (repo) => {
        const recipe = await load(repo, id, "reject");
        assertReviewer(recipe.createdById, user.id, settings.requireSeparateApprover);
        await transition(repo, recipe, "reject", undefined, {
          status: "REJECTED",
          reviewedById: user.id,
          reviewedAt: clock(),
          reviewNote: input.note,
        });
        await repo.audit({
          actorId: user.id,
          targetId: id,
          action: "CATALOG_RECIPE_REJECTED",
          reason: input.note,
          details: { code: recipe.code, versionNo: recipe.versionNo },
        });
      });
      return find(repository, id);
    },
  };
}
