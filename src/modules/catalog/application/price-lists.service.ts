/** Approval-based price lists (API L1–L10, BR-07, BR-12, BR-15, BR-18). */
import { notFound } from "../../../shared/application/errors.js";
import type { AuthContext } from "../../../shared/application/auth-context.js";
import type { PageInput, PriceItemInput, PriceListRecord } from "../domain/admin.js";
import { isPricedKind } from "../domain/pricing.js";
import {
  allowedFrom,
  approvedEffectiveFrom,
  assertReviewer,
  assertState,
  assertVersion,
  caError,
  mergePriceItems,
  validatePriceItems,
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
import { priceListView } from "./views.js";

export interface PriceItemBody {
  variantId?: string | null | undefined;
  optionValueId?: string | null | undefined;
  productId?: string | null | undefined;
  priceVnd: number;
}
export interface CreatePriceListInput {
  name: string;
  effectiveFrom: Date;
  note: string;
  copyFromCurrent: boolean;
  copyFromPriceListId?: string | undefined;
  branchId?: string | null | undefined;
  channel?: string | null | undefined;
  items: PriceItemBody[];
}

const toItems = (items: readonly PriceItemBody[]): PriceItemInput[] =>
  items.map((item) => ({
    variantId: item.variantId ?? null,
    optionValueId: item.optionValueId ?? null,
    productId: item.productId ?? null,
    priceVnd: item.priceVnd,
  }));

export function createPriceListsService(deps: CatalogDeps) {
  const { repository, unitOfWork, clock, settings } = deps;

  async function view(repo: CatalogRepository, id: string) {
    const list = await repo.findPriceList(id);
    if (!list) throw notFound();
    return priceListView(await adminContext(repo, clock()), list);
  }

  async function load(
    repo: CatalogRepository,
    id: string,
    action: WorkflowAction,
    lockVersion?: number,
  ) {
    const list = await repo.findPriceList(id);
    if (!list) throw notFound();
    assertState(list.status, allowedFrom(action) as PriceListRecord["status"][]);
    if (lockVersion !== undefined) assertVersion(list.lockVersion, lockVersion);
    return list;
  }

  /** Conditional update from the action's source state; a lost race reads as a version conflict. */
  async function transition(
    repo: CatalogRepository,
    list: PriceListRecord,
    action: WorkflowAction,
    lockVersion: number | undefined,
    patch: Parameters<CatalogRepository["updatePriceList"]>[2],
  ) {
    const guard = { status: allowedFrom(action) as PriceListRecord["status"][], lockVersion };
    if (!(await repo.updatePriceList(list.id, guard, patch))) throw versionConflict();
  }

  /**
   * Shared by approve (from PENDING_APPROVAL) and apply (from DRAFT). Lines are validated again:
   * a target may have changed since the list was submitted.
   */
  async function approveIn(
    repo: CatalogRepository,
    list: PriceListRecord,
    reviewerId: string,
    action: "approve" | "apply",
    lockVersion: number | undefined,
    note: string,
  ) {
    assertReviewer(list.createdById, reviewerId, settings.requireSeparateApprover);
    if (list.items.length === 0)
      throw caError(422, "CA_PRICE_LIST_EMPTY", "Bảng giá phải có ít nhất một dòng.");
    const now = clock();
    validatePriceItems(await adminContext(repo, now), list.items);
    const effectiveFrom = approvedEffectiveFrom(list.effectiveFrom, now);
    await transition(repo, list, action, lockVersion, {
      status: "APPROVED",
      effectiveFrom,
      ...(action === "apply" ? { submittedAt: now } : {}),
      reviewedById: reviewerId,
      reviewedAt: now,
      reviewNote: note,
    });
    await repo.audit({
      actorId: reviewerId,
      targetId: list.id,
      action: "CATALOG_PRICE_LIST_APPROVED",
      reason: note || (action === "apply" ? "Áp dụng bảng giá" : "Duyệt bảng giá"),
      details: {
        code: list.code,
        effectiveFrom: effectiveFrom.toISOString(),
        itemCount: list.items.length,
        direct: action === "apply",
      },
    });
  }

  return {
    async listPriceLists(
      context: AuthContext,
      filter: PageInput & { status?: PriceListRecord["status"] | undefined },
    ) {
      await requireStaff(deps, context, "catalog.read");
      const [page, ctx] = await Promise.all([
        repository.listPriceLists(filter),
        adminContext(repository, clock()),
      ]);
      return {
        items: page.items.map((list) => priceListView(ctx, list, false)),
        total: page.total,
      };
    },
    async getPriceList(context: AuthContext, id: string) {
      await requireStaff(deps, context, "catalog.read");
      return view(repository, id);
    },

    /** L3: draft, optionally prefilled with the current prices or another list's lines. */
    async createPriceList(context: AuthContext, input: CreatePriceListInput) {
      const { user } = await requireStaff(deps, context, "catalog.manage");
      if (input.branchId || input.channel)
        throw caError(
          422,
          "CA_PRICE_SCOPE_NOT_SUPPORTED",
          "Phiên bản này chỉ hỗ trợ bảng giá toàn chuỗi.",
        );
      const id = await unitOfWork.run(async (repo) => {
        const now = clock();
        const ctx = await adminContext(repo, now);
        let base: PriceItemInput[] = [];
        if (input.copyFromPriceListId) {
          const source = await repo.findPriceList(input.copyFromPriceListId);
          if (!source) throw notFound();
          base = toItems(source.items);
        } else if (input.copyFromCurrent) base = ctx.prices.current();
        const items = mergePriceItems(base, toItems(input.items));
        validatePriceItems(ctx, items);
        return repo.createPriceList({
          code: await repo.nextPriceListCode(now.getUTCFullYear()),
          name: input.name,
          effectiveFrom: input.effectiveFrom,
          note: input.note,
          createdById: user.id,
          items,
        });
      });
      return view(repository, id);
    },

    async updatePriceList(
      context: AuthContext,
      id: string,
      input: {
        lockVersion: number;
        name?: string | undefined;
        effectiveFrom?: Date | undefined;
        note?: string | undefined;
        items?: PriceItemBody[] | undefined;
      },
    ) {
      await requireStaff(deps, context, "catalog.manage");
      const { lockVersion, items, ...fields } = input;
      await unitOfWork.run(async (repo) => {
        const list = await load(repo, id, "update", lockVersion);
        const lines = items ? toItems(items) : undefined;
        if (lines) validatePriceItems(await adminContext(repo, clock()), lines);
        await transition(repo, list, "update", lockVersion, {
          ...fields,
          ...(lines ? { items: lines } : {}),
        });
      });
      return view(repository, id);
    },

    async deletePriceList(context: AuthContext, id: string) {
      await requireStaff(deps, context, "catalog.manage");
      await unitOfWork.run(async (repo) => {
        await load(repo, id, "delete");
        if (!(await repo.deletePriceList(id, { status: "DRAFT" }))) throw versionConflict();
      });
    },

    async submitPriceList(context: AuthContext, id: string, input: { lockVersion: number }) {
      await requireStaff(deps, context, "catalog.manage");
      await unitOfWork.run(async (repo) => {
        const list = await load(repo, id, "submit", input.lockVersion);
        if (list.items.length === 0)
          throw caError(422, "CA_PRICE_LIST_EMPTY", "Bảng giá phải có ít nhất một dòng.");
        validatePriceItems(await adminContext(repo, clock()), list.items);
        await transition(repo, list, "submit", input.lockVersion, {
          status: "PENDING_APPROVAL",
          submittedAt: clock(),
        });
      });
      return view(repository, id);
    },

    async withdrawPriceList(context: AuthContext, id: string, input: { lockVersion: number }) {
      await requireStaff(deps, context, "catalog.manage");
      await unitOfWork.run(async (repo) => {
        const list = await load(repo, id, "withdraw", input.lockVersion);
        await transition(repo, list, "withdraw", input.lockVersion, {
          status: "DRAFT",
          submittedAt: null,
        });
      });
      return view(repository, id);
    },

    /** L8: effectiveFrom never lies in the past once approved (BR-12). */
    async approvePriceList(context: AuthContext, id: string, input: { note: string }) {
      const { user } = await requireStaff(deps, context, "catalog.approve");
      await unitOfWork.run(async (repo) => {
        const list = await load(repo, id, "approve");
        await approveIn(repo, list, user.id, "approve", undefined, input.note);
      });
      return view(repository, id);
    },

    /** L11: DRAFT → APPROVED in one step (submit + approve) for the single owner. */
    async applyPriceList(
      context: AuthContext,
      id: string,
      input: { lockVersion: number; note: string },
    ) {
      const { user } = await requireAuthorAndApprover(deps, context);
      await unitOfWork.run(async (repo) => {
        const list = await load(repo, id, "apply", input.lockVersion);
        await approveIn(repo, list, user.id, "apply", input.lockVersion, input.note);
      });
      return view(repository, id);
    },

    async rejectPriceList(context: AuthContext, id: string, input: { note: string }) {
      const { user } = await requireStaff(deps, context, "catalog.approve");
      await unitOfWork.run(async (repo) => {
        const list = await load(repo, id, "reject");
        assertReviewer(list.createdById, user.id, settings.requireSeparateApprover);
        await transition(repo, list, "reject", undefined, {
          status: "REJECTED",
          reviewedById: user.id,
          reviewedAt: clock(),
          reviewNote: input.note,
        });
        await repo.audit({
          actorId: user.id,
          targetId: id,
          action: "CATALOG_PRICE_LIST_REJECTED",
          reason: input.note,
          details: { code: list.code },
        });
      });
      return view(repository, id);
    },

    /** L10: effective prices of one product at a moment (default: now). */
    async effectivePrices(
      context: AuthContext,
      input: { productId: string; at?: Date | undefined },
    ) {
      await requireStaff(deps, context, "catalog.read");
      const at = input.at ?? clock();
      const ctx = await adminContext(repository, at);
      const product = ctx.products.get(input.productId);
      if (!product) throw notFound();
      return {
        productId: product.id,
        at,
        variants: product.variants.map((variant) => {
          const entry = ctx.prices.variantEntry(variant.id);
          return {
            variantId: variant.id,
            sku: variant.sku,
            priceVnd: entry?.priceVnd ?? null,
            priceListId: entry?.priceListId ?? null,
          };
        }),
        options: product.optionGroups.flatMap((config) => {
          const group = ctx.groups.get(config.optionGroupId);
          if (!group || !isPricedKind(group)) return [];
          return config.values.map((link) => {
            const entry = ctx.prices.optionEntry(link.optionValueId, product.id);
            return {
              optionValueId: link.optionValueId,
              code: ctx.values.get(link.optionValueId)?.code ?? "",
              priceVnd: entry?.priceVnd ?? null,
              source: entry?.source ?? null,
              priceListId: entry?.priceListId ?? null,
            };
          });
        }),
      };
    },
  };
}
