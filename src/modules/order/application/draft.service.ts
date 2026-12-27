/** Held POS carts, POS-01–06 (doc/modules/order/09-pos-drafts.md). */
import { notFound } from "../../../shared/application/errors.js";
import type { AuthContext } from "../../../shared/application/auth-context.js";
import { assertBranchPermission } from "../../auth-users/index.js";
import { orError } from "../domain/order.js";
import { memberOf, priceOrder, quoteView, type OrderLineInput } from "./order-pricing.js";
import {
  assertOrderInScope,
  requireStaff,
  scopeBranchIds,
  type OrderDeps,
  type StaffPrincipal,
} from "./order.deps.js";
import type { OrderRepository } from "./ports/order.repository.js";
import type { DraftFields, DraftLine, DraftRecord, DraftStatus } from "./ports/draft.repository.js";

/** BR-D05: how long a resumed cart stays reserved for the staff member who took it. */
export const DRAFT_CLAIM_MINUTES = 15;

export interface DraftInput {
  terminalId: string;
  channel: "COUNTER" | "TAKEAWAY";
  label: string;
  customerPhone?: string | undefined;
  promotionCodes?: string[] | undefined;
  note: string;
  lines: OrderLineInput[];
}

export type DraftUpdate = Partial<Omit<DraftInput, "terminalId" | "customerPhone">> & {
  customerPhone?: string | null | undefined;
  lockVersion: number;
};

const versionConflict = (current?: number) =>
  orError(409, "OR_VERSION_CONFLICT", "Đơn giữ vừa được cập nhật. Vui lòng tải lại.", {
    current,
  });

/** BR-D02: a claim that has run out reads as HELD again. */
export function effectiveStatus(draft: DraftRecord, now: Date): DraftStatus {
  return draft.status === "CLAIMED" && draft.claimExpiresAt && draft.claimExpiresAt <= now
    ? "HELD"
    : draft.status;
}

/** `PosDraft` (09 §3). */
export function draftView(draft: DraftRecord, now: Date) {
  const status = effectiveStatus(draft, now);
  const claimed = status === "CLAIMED";
  return {
    id: draft.id,
    code: draft.code,
    branch: draft.branch,
    terminal: draft.terminal,
    shiftId: draft.shiftId,
    channel: draft.channel,
    label: draft.label,
    customerPhone: draft.customerPhone,
    promotionCodes: draft.promotionCodes,
    note: draft.note,
    lines: draft.lines,
    lineCount: draft.lines.length,
    cupCount: draft.cupCount,
    subtotalVnd: draft.subtotalVnd,
    status,
    heldBy: draft.heldBy,
    heldAt: draft.heldAt,
    claimedBy: claimed ? draft.claimedBy : null,
    claimedTerminalId: claimed ? draft.claimedTerminalId : null,
    claimExpiresAt: claimed ? draft.claimExpiresAt : null,
    convertedOrderId: draft.convertedOrderId,
    convertedAt: draft.convertedAt,
    discardedAt: draft.discardedAt,
    discardReason: draft.discardReason,
    lockVersion: draft.lockVersion,
    createdAt: draft.createdAt,
    updatedAt: draft.updatedAt,
  };
}

/** Lines as stored: the order input plus the names of the current quote (BR-D03). */
function storedLines(lines: readonly OrderLineInput[], quoted: ReturnType<typeof quoteView>) {
  return lines.map((line, index): DraftLine => {
    const snapshot = quoted.lines[index]?.snapshot ?? null;
    return {
      variantId: line.variantId,
      quantity: line.quantity,
      options: line.options.map((option) => ({
        optionValueId: option.optionValueId,
        ...(option.quantity !== undefined ? { quantity: option.quantity } : {}),
      })),
      note: line.note ?? "",
      display: snapshot
        ? {
            productName: snapshot.productName,
            sku: snapshot.sku,
            sizeCode: snapshot.sizeCode,
            options: snapshot.options
              .filter((option) => !option.isDefaultApplied)
              .map((option) => ({
                optionValueId: option.optionValueId,
                name: option.name,
                quantity: option.quantity,
              })),
          }
        : null,
    };
  });
}

const searchTextOf = (label: string, phone: string | null, lines: DraftLine[]) =>
  [label, phone ?? "", ...lines.map((line) => line.display?.productName ?? "")]
    .join(" ")
    .toLowerCase();

export function createDraftService(deps: OrderDeps) {
  const { repository, unitOfWork, clock, settings } = deps;

  /** The terminal must be active, in the caller's branch and not another assigned counter. */
  async function counter(repo: OrderRepository, principal: StaffPrincipal, terminalId: string) {
    const terminal = await repo.findTerminal(terminalId);
    if (!terminal?.isActive) throw notFound();
    assertBranchPermission(principal, "orders.pos", terminal.branchId);
    const assigned = principal.user.assignments.filter((a) => a.branchId === terminal.branchId);
    if (assigned.length && !assigned.some((a) => !a.terminalId || a.terminalId === terminal.id))
      throw orError(409, "OR_TERMINAL_MISMATCH", "Bạn được phân công ở quầy khác.");
    const shifts = await repo.openShiftIds(terminal.id);
    return { terminal, shiftId: shifts.length === 1 ? (shifts[0] ?? null) : null };
  }

  /** Prices the cart now; holding never fails on prices, so invalid lines are stored as is. */
  async function quote(
    repo: OrderRepository,
    input: {
      branchId: string;
      channel: "COUNTER" | "TAKEAWAY";
      lines: readonly OrderLineInput[];
      customerPhone: string | null;
      promotionCodes: string[];
    },
    now: Date,
  ) {
    const customer = input.customerPhone
      ? await repo.findCustomerByPhone(input.customerPhone)
      : null;
    const priced = await priceOrder(repo, {
      branchId: input.branchId,
      channel: input.channel,
      lines: input.lines,
      member: await memberOf(repo, customer, now),
      at: now,
      shipping: settings.shipping,
      promotionCodes: input.promotionCodes,
    });
    return quoteView(priced);
  }

  function fieldsOf(
    draftCode: string | null,
    input: Omit<DraftFields, "lines" | "cupCount" | "subtotalVnd" | "searchText">,
    lines: readonly OrderLineInput[],
    quoted: ReturnType<typeof quoteView>,
  ): DraftFields {
    const stored = storedLines(lines, quoted);
    const search = searchTextOf(input.label, input.customerPhone, stored);
    return {
      ...input,
      lines: stored,
      cupCount: lines.reduce((sum, line) => sum + line.quantity, 0),
      subtotalVnd: quoted.isValid ? quoted.subtotalVnd : null,
      searchText: draftCode ? `${draftCode.toLowerCase()} ${search}` : search,
    };
  }

  async function loadInScope(repo: OrderRepository, principal: StaffPrincipal, id: string) {
    const draft = await repo.findDraft(id);
    if (!draft) throw notFound();
    assertOrderInScope(principal, draft.branch.id);
    return draft;
  }

  return {
    // --- POS-01 -------------------------------------------------------------
    async holdDraft(context: AuthContext, clientRequestId: string | null, input: DraftInput) {
      const principal = await requireStaff(deps, context, "orders.pos");
      const now = clock();
      return unitOfWork.run(async (repo) => {
        if (clientRequestId) {
          const previous = await repo.findDraftByRequest(clientRequestId);
          if (previous) {
            if (previous.heldBy.id !== principal.user.id)
              throw orError(409, "OR_IDEMPOTENCY_CONFLICT", "Khóa yêu cầu đã được dùng.");
            return { draft: draftView(previous, now), created: false };
          }
        }
        const { terminal, shiftId } = await counter(repo, principal, input.terminalId);
        const promotionCodes = input.promotionCodes ?? [];
        const customerPhone = input.customerPhone ?? null;
        const quoted = await quote(
          repo,
          {
            branchId: terminal.branchId,
            channel: input.channel,
            lines: input.lines,
            customerPhone,
            promotionCodes,
          },
          now,
        );
        const branch = await repo.findBranch(terminal.branchId);
        if (!branch) throw notFound();
        const draft = await repo.createDraft({
          ...fieldsOf(
            null,
            {
              terminalId: terminal.id,
              shiftId,
              channel: input.channel,
              label: input.label,
              customerPhone,
              promotionCodes,
              note: input.note,
            },
            input.lines,
            quoted,
          ),
          branchId: terminal.branchId,
          branchCode: branch.code,
          clientRequestId,
          heldById: principal.user.id,
          heldAt: now,
        });
        return { draft: draftView(draft, now), created: true };
      });
    },

    // --- POS-02 -------------------------------------------------------------
    async listDrafts(
      context: AuthContext,
      query: {
        branchId?: string | undefined;
        terminalId?: string | undefined;
        shiftId?: string | undefined;
        status: DraftStatus | "ACTIVE";
        q?: string | undefined;
        page: number;
        pageSize: number;
      },
    ) {
      const principal = await requireStaff(deps, context, "orders.pos", "orders.read");
      const now = clock();
      const { branchId, ...rest } = query;
      const result = await repository.listDrafts({
        ...rest,
        branchIds: scopeBranchIds(principal, branchId),
        now,
      });
      return { items: result.items.map((draft) => draftView(draft, now)), total: result.total };
    },

    // --- POS-03 -------------------------------------------------------------
    async getDraft(context: AuthContext, id: string) {
      const principal = await requireStaff(deps, context, "orders.pos", "orders.read");
      return draftView(await loadInScope(repository, principal, id), clock());
    },

    // --- POS-04 -------------------------------------------------------------
    async updateDraft(context: AuthContext, id: string, input: DraftUpdate) {
      const principal = await requireStaff(deps, context, "orders.pos");
      return unitOfWork.run(async (repo) => {
        const now = clock();
        const draft = await loadInScope(repo, principal, id);
        if (draft.lockVersion !== input.lockVersion) throw versionConflict(draft.lockVersion);
        const status = effectiveStatus(draft, now);
        // BR-D04: the holder edits a held cart; the staff member who resumed it edits a claimed one.
        const owner = status === "CLAIMED" ? draft.claimedBy?.id : draft.heldBy.id;
        if (status === "CONVERTED" || status === "DISCARDED")
          throw orError(409, "OR_DRAFT_CLOSED", "Đơn giữ đã được chốt hoặc đã hủy.");
        if (owner !== principal.user.id)
          throw orError(
            409,
            status === "CLAIMED" ? "OR_DRAFT_CLAIMED" : "OR_DRAFT_NOT_OWNER",
            status === "CLAIMED"
              ? "Đơn giữ đang được quầy khác xử lý."
              : "Chỉ người giữ đơn mới sửa được.",
          );
        const merged = {
          channel: input.channel ?? draft.channel,
          label: input.label ?? draft.label,
          customerPhone:
            input.customerPhone === undefined ? draft.customerPhone : input.customerPhone,
          promotionCodes: input.promotionCodes ?? draft.promotionCodes,
          note: input.note ?? draft.note,
          lines: input.lines ?? draft.lines.map(({ display: _display, ...line }) => line),
        };
        const quoted = await quote(repo, { branchId: draft.branch.id, ...merged }, now);
        const done = await repo.updateDraft(draft.id, draft.lockVersion, {
          fields: fieldsOf(
            draft.code,
            {
              terminalId: draft.terminal.id,
              shiftId: draft.shiftId,
              channel: merged.channel,
              label: merged.label,
              customerPhone: merged.customerPhone,
              promotionCodes: merged.promotionCodes,
              note: merged.note,
            },
            merged.lines,
            quoted,
          ),
          // Saving after an edit holds the cart again under the editor (POS-04).
          status: "HELD",
          heldById: principal.user.id,
          heldAt: now,
          claim: null,
        });
        if (!done) throw versionConflict();
        const updated = await repo.findDraft(draft.id);
        if (!updated) throw notFound();
        return draftView(updated, now);
      });
    },

    // --- POS-05 -------------------------------------------------------------
    async resumeDraft(
      context: AuthContext,
      id: string,
      input: { lockVersion: number; terminalId: string },
    ) {
      const principal = await requireStaff(deps, context, "orders.pos");
      return unitOfWork.run(async (repo) => {
        const now = clock();
        const draft = await loadInScope(repo, principal, id);
        const { terminal, shiftId } = await counter(repo, principal, input.terminalId);
        if (terminal.branchId !== draft.branch.id)
          throw orError(409, "OR_DRAFT_OTHER_BRANCH", "Đơn giữ thuộc chi nhánh khác.");
        if (draft.lockVersion !== input.lockVersion) throw versionConflict(draft.lockVersion);
        const status = effectiveStatus(draft, now);
        if (status === "CONVERTED" || status === "DISCARDED")
          throw orError(409, "OR_DRAFT_CLOSED", "Đơn giữ đã được chốt hoặc đã hủy.");
        if (status === "CLAIMED" && draft.claimedBy?.id !== principal.user.id)
          throw orError(409, "OR_DRAFT_CLAIMED", "Đơn giữ đang được quầy khác xử lý.", {
            claimedBy: draft.claimedBy,
            claimedTerminalId: draft.claimedTerminalId,
            claimExpiresAt: draft.claimExpiresAt,
          });
        const claimExpiresAt = new Date(now.getTime() + DRAFT_CLAIM_MINUTES * 60_000);
        const done = await repo.updateDraft(draft.id, draft.lockVersion, {
          status: "CLAIMED",
          claim: {
            claimedById: principal.user.id,
            claimedTerminalId: terminal.id,
            claimedShiftId: shiftId,
            claimExpiresAt,
          },
        });
        if (!done) throw versionConflict();
        const claimed = await repo.findDraft(draft.id);
        if (!claimed) throw notFound();
        // BR-D06: prices, menu locks and promotions are checked again before selling.
        const quoted = await quote(
          repo,
          {
            branchId: draft.branch.id,
            channel: claimed.channel,
            lines: claimed.lines.map(({ display: _display, ...line }) => line),
            customerPhone: claimed.customerPhone,
            promotionCodes: claimed.promotionCodes,
          },
          now,
        );
        return { draft: draftView(claimed, now), quote: quoted };
      });
    },

    // --- POS-06 -------------------------------------------------------------
    async discardDraft(
      context: AuthContext,
      id: string,
      input: { lockVersion: number; reason: string },
    ) {
      const principal = await requireStaff(deps, context, "orders.pos", "orders.cancel");
      return unitOfWork.run(async (repo) => {
        const now = clock();
        const draft = await loadInScope(repo, principal, id);
        if (draft.lockVersion !== input.lockVersion) throw versionConflict(draft.lockVersion);
        const status = effectiveStatus(draft, now);
        if (status === "CONVERTED")
          throw orError(409, "OR_DRAFT_CONVERTED", "Đơn giữ đã được chốt thành đơn bán.");
        if (status === "DISCARDED") throw orError(409, "OR_DRAFT_CLOSED", "Đơn giữ đã hủy.");
        // BR-D07: the holder, whoever resumed it, or a branch manager.
        const allowed =
          principal.user.role === "BRANCH_MANAGER" ||
          principal.user.role === "ADMIN" ||
          (status === "CLAIMED"
            ? draft.claimedBy?.id === principal.user.id
            : draft.heldBy.id === principal.user.id);
        if (!allowed)
          throw orError(
            409,
            status === "CLAIMED" ? "OR_DRAFT_CLAIMED" : "OR_DRAFT_NOT_OWNER",
            "Chỉ người giữ đơn hoặc quản lý mới hủy được.",
          );
        const done = await repo.updateDraft(draft.id, draft.lockVersion, {
          status: "DISCARDED",
          claim: null,
          discarded: {
            discardedById: principal.user.id,
            discardedAt: now,
            discardReason: input.reason,
          },
        });
        if (!done) throw versionConflict();
        await repo.audit({
          actorId: principal.user.id,
          targetId: draft.id,
          action: "POS_DRAFT_DISCARDED",
          reason: input.reason,
          details: { code: draft.code, cupCount: draft.cupCount, subtotalVnd: draft.subtotalVnd },
        });
        const discarded = await repo.findDraft(draft.id);
        if (!discarded) throw notFound();
        return draftView(discarded, now);
      });
    },
  };
}
