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
  caError,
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
      priority?: number | undefined;
    }
  | (RecipeTarget & {
      yieldQuantity: string;
      changeReason: string;
      items: RecipeItemInput[];
      steps: string[];
      priority?: number | undefined;
    });

/**
 * M05: estimated cost of one recipe version, priced at `pricedAt` from the average cost of the
 * usable lots (PASS, quantity > 0) of each item, at the standard quantity (sugar/ice 100%).
 * A VARIANT recipe is one size, so this is the cost per size. Never a partial total: one item
 * without a price makes totalVnd null and lists it in missingItems.
 */
export function recipeCost(
  recipe: Pick<RecipeRecord, "yieldQuantity" | "items">,
  unitCosts: ReadonlyMap<string, number>,
  pricedAt: Date,
) {
  let exact = 0;
  const lines = recipe.items.map((item) => {
    const unit = unitCosts.get(item.inventoryItemId);
    const cost = unit === undefined ? null : unit * Number(item.quantity);
    if (cost !== null) exact += cost;
    return {
      inventoryItemId: item.inventoryItemId,
      itemCode: item.itemCode,
      quantity: item.quantity,
      unitCostVnd: unit === undefined ? null : Math.round(unit * 100) / 100,
      costVnd: cost === null ? null : Math.round(cost),
    };
  });
  const missingItems = lines
    .filter((line) => line.costVnd === null)
    .map(({ inventoryItemId, itemCode }) => ({ inventoryItemId, itemCode }));
  const complete = missingItems.length === 0;
  return {
    basis: "AVERAGE_PASS_LOT" as const,
    pricedAt,
    totalVnd: complete ? Math.round(exact) : null,
    perYieldUnitVnd: complete ? Math.round(exact / Number(recipe.yieldQuantity)) : null,
    missingItems,
    lines,
  };
}

/** RCP-01: a preview can be applied for this long. */
export const SUBSTITUTION_PREVIEW_MINUTES = 30;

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
      ...(action === "apply" ? { submittedAt: now, submittedById: reviewerId } : {}),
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
    // --- RCP-01 -------------------------------------------------------------
    /** Dry run of replacing one ingredient in many approved recipes; nothing changes yet. */
    async previewSubstitution(
      context: AuthContext,
      input: {
        fromInventoryItemId: string;
        toInventoryItemId: string;
        quantity?: string | undefined;
        recipeIds: string[];
      },
    ) {
      const { user } = await requireStaff(deps, context, "catalog.manage");
      if (input.fromInventoryItemId === input.toInventoryItemId)
        throw caError(
          422,
          "CA_SUBSTITUTION_SAME_ITEM",
          "Nguyên liệu thay thế phải khác nguyên liệu gốc.",
        );
      return unitOfWork.run(async (repo) => {
        const refs = new Map(
          (await repo.findInventoryItems([input.fromInventoryItemId, input.toInventoryItemId])).map(
            (ref) => [ref.id, ref],
          ),
        );
        const from = refs.get(input.fromInventoryItemId);
        const to = refs.get(input.toInventoryItemId);
        if (!from || !to)
          throw caError(404, "CA_REFERENCE_NOT_FOUND", "Nguyên liệu không tồn tại.", {
            field: from ? "toInventoryItemId" : "fromInventoryItemId",
          });
        if (!to.isActive)
          throw caError(422, "CA_ITEM_INACTIVE", "Nguyên liệu thay thế đang ngừng sử dụng.");
        const newQuantity =
          input.quantity === undefined ? null : decimal(input.quantity, "quantity");
        const recipes = await Promise.all(
          [...new Set(input.recipeIds)].map((id) => find(repo, id)),
        );
        const costs = await repo.itemUnitCosts([from.id, to.id]);
        const products = await repo.variantProductNames(
          recipes.flatMap((r) => (r.variantId ? [r.variantId] : [])),
        );
        const cost = (itemId: string, quantity: string) => {
          const unit = costs.get(itemId);
          return unit === undefined ? null : Math.round(unit * Number(quantity));
        };
        const entries = [];
        for (const recipe of recipes) {
          const problems: { code: string; message: string }[] = [];
          const before = recipe.items.filter((item) => item.inventoryItemId === from.id);
          if (recipe.status !== "APPROVED")
            problems.push({
              code: "NOT_APPROVED",
              message: "Chỉ thay trên phiên bản đang áp dụng.",
            });
          if (before.length === 0)
            problems.push({
              code: "NOT_IN_RECIPE",
              message: "Công thức không dùng nguyên liệu gốc.",
            });
          if (recipe.items.some((item) => item.inventoryItemId === to.id))
            problems.push({
              code: "ALREADY_USES_TARGET",
              message: "Công thức đã có nguyên liệu thay thế.",
            });
          if (newQuantity === null && from.unitCode !== to.unitCode)
            problems.push({
              code: "UNIT_MISMATCH",
              message: `Đơn vị khác nhau (${from.unitCode} → ${to.unitCode}); nhập lượng mới.`,
            });
          const items = recipe.items.map((item) =>
            item.inventoryItemId === from.id
              ? { ...item, inventoryItemId: to.id, quantity: newQuantity ?? item.quantity }
              : item,
          );
          if (problems.length === 0)
            try {
              await validate(repo, recipe, recipe.yieldQuantity, items);
            } catch (error) {
              problems.push({
                code: "INVALID_RESULT",
                message:
                  error instanceof Error ? error.message : "Công thức sau thay thế không hợp lệ.",
              });
            }
          const after = items.filter((item) => item.inventoryItemId === to.id);
          const sum = (values: (number | null)[]) =>
            values.some((v) => v === null)
              ? null
              : values.reduce<number>((s, v) => s + (v ?? 0), 0);
          entries.push({
            recipeId: recipe.id,
            code: recipe.code,
            versionNo: recipe.versionNo,
            nextVersionNo: (await repo.maxRecipeVersion(recipe)) + 1,
            lockVersion: recipe.lockVersion,
            target: {
              type: recipe.targetType,
              label: recipe.sku ?? recipe.optionCode ?? recipe.outputItemCode,
              productName: recipe.variantId ? (products.get(recipe.variantId) ?? null) : null,
            },
            before: before.map(({ inventoryItemId, quantity, scaleBy, note }) => ({
              inventoryItemId,
              quantity,
              scaleBy,
              note,
            })),
            after: after.map(({ inventoryItemId, quantity, scaleBy, note }) => ({
              inventoryItemId,
              quantity,
              scaleBy,
              note,
            })),
            // Cost of the changed lines from the average lot cost; null when a price is missing.
            costBeforeVnd: sum(before.map((item) => cost(from.id, item.quantity))),
            costAfterVnd: sum(after.map((item) => cost(to.id, item.quantity))),
            problems,
            items: items.map(({ inventoryItemId, quantity, scaleBy, note }) => ({
              inventoryItemId,
              quantity,
              scaleBy,
              note,
            })),
          });
        }
        const expiresAt = new Date(clock().getTime() + SUBSTITUTION_PREVIEW_MINUTES * 60_000);
        const previewId = await repo.createSubstitution({
          fromItemId: from.id,
          toItemId: to.id,
          quantity: newQuantity,
          plan: entries.map(({ recipeId, code, versionNo, lockVersion, items, problems }) => ({
            recipeId,
            code,
            versionNo,
            lockVersion,
            problemCount: problems.length,
            items,
          })),
          sourceRecipeIds: entries.map((entry) => entry.recipeId),
          createdById: user.id,
          expiresAt,
        });
        return {
          previewId,
          expiresAt,
          fromItem: { id: from.id, code: from.code, name: from.name, unitCode: from.unitCode },
          toItem: { id: to.id, code: to.code, name: to.name, unitCode: to.unitCode },
          quantity: newQuantity,
          applicable: entries.every((entry) => entry.problems.length === 0),
          recipes: entries.map(({ items: _items, ...entry }) => entry),
        };
      });
    },

    // --- RCP-02 -------------------------------------------------------------
    /** New versions for every previewed recipe, submitted for approval; history is kept. */
    async applySubstitution(
      context: AuthContext,
      input: { previewId: string; reason: string; disposition: "SELL_THROUGH" | "DISCARD_REMAKE" },
    ) {
      const { user } = await requireStaff(deps, context, "catalog.manage");
      const result = await unitOfWork.run(async (repo) => {
        const now = clock();
        const preview = await repo.findSubstitution(input.previewId);
        if (!preview) throw notFound();
        if (preview.status !== "PREVIEW")
          throw caError(409, "CA_SUBSTITUTION_APPLIED", "Bản xem trước này đã được áp dụng.");
        if (preview.expiresAt <= now)
          throw caError(
            409,
            "CA_SUBSTITUTION_EXPIRED",
            "Bản xem trước đã hết hạn, vui lòng xem lại.",
          );
        if (preview.plan.some((entry) => entry.problemCount > 0))
          throw caError(
            422,
            "CA_SUBSTITUTION_NOT_APPLICABLE",
            "Có công thức không thay được; bỏ công thức đó và xem trước lại.",
          );
        const created: { sourceRecipeId: string; newRecipeId: string }[] = [];
        for (const entry of preview.plan) {
          const source = await find(repo, entry.recipeId);
          // The recipe changed after the preview (new version, edit, approval): preview again.
          if (source.lockVersion !== entry.lockVersion || source.status !== "APPROVED")
            throw caError(
              409,
              "CA_SUBSTITUTION_STALE",
              "Công thức đã thay đổi sau khi xem trước.",
              {
                recipeId: source.id,
              },
            );
          const items = entry.items as RecipeItemInput[];
          const { ctx, outputCode } = await validate(repo, source, source.yieldQuantity, items);
          const versionNo = (await repo.maxRecipeVersion(source)) + 1;
          const target = {
            targetType: source.targetType,
            variantId: source.variantId,
            optionValueId: source.optionValueId,
            outputItemId: source.outputItemId,
          };
          const newRecipeId = await repo.createRecipe({
            ...target,
            code: recipeCode(ctx, target, outputCode, versionNo),
            versionNo,
            yieldQuantity: source.yieldQuantity,
            changeReason: `${input.reason} (thay ${preview.fromItem.code} → ${preview.toItem.code})`,
            items: normalizeItems(items),
            steps: source.steps.map((step) => step.instruction),
            createdById: user.id,
            priority: source.priority,
          });
          // Into the existing approval flow; the live version stays until it is approved.
          if (
            !(await repo.updateRecipe(
              newRecipeId,
              { status: ["DRAFT"] },
              { status: "PENDING_APPROVAL", submittedById: user.id, submittedAt: now },
            ))
          )
            throw versionConflict();
          created.push({ sourceRecipeId: source.id, newRecipeId });
        }
        if (
          !(await repo.markSubstitutionApplied(preview.id, {
            newRecipeIds: created.map((c) => c.newRecipeId),
            disposition: input.disposition,
            reason: input.reason,
            appliedById: user.id,
            at: now,
          }))
        )
          throw caError(409, "CA_SUBSTITUTION_APPLIED", "Bản xem trước này đã được áp dụng.");
        await repo.audit({
          actorId: user.id,
          targetId: preview.id,
          action: "CATALOG_RECIPE_SUBSTITUTED",
          reason: input.reason,
          details: {
            fromItemId: preview.fromItemId,
            toItemId: preview.toItemId,
            disposition: input.disposition,
            recipes: created,
          },
        });
        return { id: preview.id, recipes: created };
      });
      return {
        substitutionId: result.id,
        disposition: input.disposition,
        recipes: await Promise.all(
          result.recipes.map(async (entry) => ({
            sourceRecipeId: entry.sourceRecipeId,
            recipe: recipeSummary(await find(repository, entry.newRecipeId)),
          })),
        ),
      };
    },

    // --- RCP-03 -------------------------------------------------------------
    async recipeSubstitutions(context: AuthContext, recipeId: string) {
      await requireStaff(deps, context, "catalog.read");
      await find(repository, recipeId);
      const rows = await repository.substitutionsOf(recipeId);
      return rows.map((row) => {
        const index = Math.max(
          row.sourceRecipeIds.indexOf(recipeId),
          row.newRecipeIds.indexOf(recipeId),
        );
        const entry = row.plan[index];
        return {
          id: row.id,
          appliedAt: row.appliedAt,
          appliedBy: row.appliedBy,
          fromItem: row.fromItem,
          toItem: row.toItem,
          quantity: row.quantity,
          disposition: row.disposition,
          reason: row.reason,
          sourceRecipeId: row.sourceRecipeIds[index] ?? null,
          newRecipeId: row.newRecipeIds[index] ?? null,
          sourceVersionNo: entry?.versionNo ?? null,
          recipeCount: row.sourceRecipeIds.length,
        };
      });
    },

    async listRecipes(context: AuthContext, filter: RecipeFilter) {
      await requireStaff(deps, context, "catalog.read");
      const page = await repository.listRecipes(filter);
      const costs = await repository.itemUnitCosts([
        ...new Set(page.items.flatMap((r) => r.items.map((item) => item.inventoryItemId))),
      ]);
      const now = clock();
      return {
        items: page.items.map((r) => ({
          ...recipeSummary(r),
          estimatedCostVnd: recipeCost(r, costs, now).totalVnd,
        })),
        total: page.total,
      };
    },
    async getRecipe(context: AuthContext, id: string) {
      await requireStaff(deps, context, "catalog.read");
      const recipe = await find(repository, id);
      const costs = await repository.itemUnitCosts(
        recipe.items.map((item) => item.inventoryItemId),
      );
      return { ...recipe, cost: recipeCost(recipe, costs, clock()) };
    },

    /** E3: a new draft, or a new version copied from an existing recipe (CA-UC-05). */
    async createRecipe(context: AuthContext, input: CreateRecipeInput) {
      const { user } = await requireStaff(deps, context, "catalog.manage");
      const id = await unitOfWork.run(async (repo) => {
        let target: RecipeTarget;
        let content: { yieldQuantity: string; items: RecipeItemInput[]; steps: string[] };
        let priority = input.priority ?? 2;
        if ("fromRecipeId" in input) {
          const source = await find(repo, input.fromRecipeId);
          // M05: a new version keeps the priority of the one it is copied from.
          priority = input.priority ?? source.priority;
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
          priority,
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
        priority?: number | undefined;
      },
    ) {
      await requireStaff(deps, context, "catalog.manage");
      const contentChanged =
        input.yieldQuantity !== undefined ||
        input.changeReason !== undefined ||
        input.items !== undefined ||
        input.steps !== undefined;
      // M05: priority alone is operational: any live version, no new version, no approval.
      if (!contentChanged && input.priority !== undefined) {
        const priority = input.priority;
        await unitOfWork.run(async (repo) => {
          const recipe = await find(repo, id);
          assertState(recipe.status, ["DRAFT", "PENDING_APPROVAL", "APPROVED", "REJECTED"]);
          assertVersion(recipe.lockVersion, input.lockVersion);
          const guard = { status: [recipe.status], lockVersion: input.lockVersion };
          if (!(await repo.updateRecipe(recipe.id, guard, { priority }))) throw versionConflict();
        });
        return find(repository, id);
      }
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
          ...(input.priority === undefined ? {} : { priority: input.priority }),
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
      const { user } = await requireStaff(deps, context, "catalog.manage");
      await unitOfWork.run(async (repo) => {
        const recipe = await load(repo, id, "submit", input.lockVersion);
        await validate(repo, recipe, recipe.yieldQuantity, recipe.items);
        await transition(repo, recipe, "submit", input.lockVersion, {
          status: "PENDING_APPROVAL",
          submittedById: user.id,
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
          submittedById: null,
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
