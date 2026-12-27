/** Expense vouchers E1–E7 (doc/modules/report/03-api-contract.md §9, 01 §4.2). */
import { forbidden, notFound } from "../../../shared/application/errors.js";
import type { AuthContext } from "../../../shared/application/auth-context.js";
import { hasPermission } from "../../auth-users/index.js";
import {
  assertExpenseAction,
  assertExpenseDate,
  expenseCode,
  type ExpenseAction,
  type ExpenseStatus,
} from "../domain/expense.js";
import { rpError } from "../domain/period.js";
import type { ExpenseCategory } from "../domain/profit-loss.js";
import type {
  ExpenseFilter,
  ExpensePatch,
  ExpenseRecord,
  ReportRepository,
} from "./ports/report.repository.js";
import {
  assignedBranchIds,
  requireStaff,
  scopeBranchIds,
  todayOf,
  type ReportDeps,
  type StaffPrincipal,
} from "./report.deps.js";

export interface ExpenseInput {
  branchId: string;
  category: ExpenseCategory;
  amountVnd: number;
  expenseDate: string;
  description: string;
  attachmentName?: string | null | undefined;
  /** M06: a READY `EXPENSE` file the caller uploaded; null unlinks it. */
  attachmentFileId?: string | null | undefined;
}
export type ExpenseUpdate = {
  [K in Exclude<keyof ExpenseInput, "branchId">]?: ExpenseInput[K] | undefined;
} & { lockVersion: number };
export interface ExpenseListQuery {
  branchId?: string | undefined;
  category?: ExpenseCategory | undefined;
  status?: ExpenseStatus | undefined;
  from?: string | undefined;
  to?: string | undefined;
  q?: string | undefined;
  page: number;
  pageSize: number;
}

const conflict = (current?: unknown) =>
  rpError(
    409,
    "RP_VERSION_CONFLICT",
    "Phiếu chi đã được người khác thay đổi.",
    current ? { current } : undefined,
  );

export function createExpenseService(deps: ReportDeps) {
  const { repository, unitOfWork, clock } = deps;

  async function views(records: ExpenseRecord[]) {
    const ids = records
      .flatMap((r) => [r.createdById, r.reviewedById, r.voidedById])
      .filter((id): id is string => !!id);
    const names = await repository.userNames([...new Set(ids)]);
    const person = (id: string | null) => (id ? { id, name: names.get(id) ?? null } : null);
    return records.map((r) => ({
      id: r.id,
      code: r.code,
      branch: r.branch,
      category: r.category,
      amountVnd: r.amountVnd,
      expenseDate: r.expenseDate,
      description: r.description,
      attachmentName: r.attachmentName,
      attachmentFileId: r.attachment?.fileId ?? null,
      attachment: r.attachment,
      status: r.status,
      createdBy: person(r.createdById),
      reviewedBy: person(r.reviewedById),
      reviewedAt: r.reviewedAt,
      reviewNote: r.reviewNote,
      voidedBy: person(r.voidedById),
      voidedAt: r.voidedAt,
      voidReason: r.voidReason,
      lockVersion: r.lockVersion,
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
    }));
  }
  const view = async (record: ExpenseRecord) => (await views([record]))[0];
  const reload = async (id: string) => {
    const record = await repository.findExpense(id);
    if (!record) throw notFound();
    return view(record);
  };

  const isAdmin = (principal: StaffPrincipal) => principal.user.role === "ADMIN";
  const inScope = (principal: StaffPrincipal, branchId: string) =>
    isAdmin(principal) || assignedBranchIds(principal).includes(branchId);

  /** Loads a voucher the caller may act on with `action` (BR-R16, R17, R18). */
  async function load(
    repo: ReportRepository,
    principal: StaffPrincipal,
    id: string,
    action: ExpenseAction,
    lockVersion: number,
  ) {
    const record = await repo.findExpense(id);
    if (!record || !inScope(principal, record.branch.id)) throw notFound();
    if (
      (action === "update" || action === "delete") &&
      !isAdmin(principal) &&
      record.createdById !== principal.user.id
    )
      throw forbidden();
    assertExpenseAction(record.status, action);
    if (record.lockVersion !== lockVersion) throw conflict(await view(record));
    return record;
  }

  const audit = (
    repo: ReportRepository,
    principal: StaffPrincipal,
    record: { id: string; code: string },
    action: string,
    reason: string,
    details: Record<string, unknown> = {},
  ) =>
    repo.audit({
      actorId: principal.user.id,
      targetId: record.id,
      action,
      reason,
      details: { code: record.code, ...details },
    });

  async function review(
    context: AuthContext,
    id: string,
    action: "approve" | "reject" | "void",
    input: { lockVersion: number; note?: string | undefined; reason?: string | undefined },
  ) {
    const principal = await requireStaff(deps, context, "expenses.approve");
    await unitOfWork.run(async (repo) => {
      const record = await load(repo, principal, id, action, input.lockVersion);
      const now = clock();
      const patch: ExpensePatch =
        action === "void"
          ? {
              status: "VOIDED",
              voidedById: principal.user.id,
              voidedAt: now,
              voidReason: input.reason as string,
            }
          : {
              status: action === "approve" ? "APPROVED" : "REJECTED",
              reviewedById: principal.user.id,
              reviewedAt: now,
              reviewNote: input.note ? input.note : null,
            };
      if (
        !(await repo.updateExpense(
          id,
          { lockVersion: input.lockVersion, status: record.status },
          patch,
        ))
      )
        throw conflict();
      const auditAction = {
        approve: "EXPENSE_APPROVED",
        reject: "EXPENSE_REJECTED",
        void: "EXPENSE_VOIDED",
      }[action];
      await audit(
        repo,
        principal,
        record,
        auditAction,
        input.reason ?? input.note ?? record.description,
        {
          amountVnd: record.amountVnd,
        },
      );
    });
    return reload(id);
  }

  return {
    // --- E1 ---------------------------------------------------------------
    async listExpenses(context: AuthContext, query: ExpenseListQuery) {
      const principal = await requireStaff(deps, context, "reports.read");
      const filter: ExpenseFilter = {
        branchIds: scopeBranchIds(principal, query.branchId),
        category: query.category,
        status: query.status,
        from: query.from,
        to: query.to,
        q: query.q,
      };
      const [page, summary] = await Promise.all([
        repository.listExpenses(filter, { page: query.page, pageSize: query.pageSize }),
        repository.expenseSummary(filter),
      ]);
      return { items: await views(page.items), total: page.total, summary };
    },

    // --- E2 ---------------------------------------------------------------
    async createExpense(context: AuthContext, input: ExpenseInput) {
      const principal = await requireStaff(deps, context, "expenses.create");
      if (!inScope(principal, input.branchId)) throw forbidden();
      assertExpenseDate(input.expenseDate, todayOf(deps));
      const admin = isAdmin(principal) && hasPermission(principal, "expenses.approve");
      const id = await unitOfWork.run(async (repo) => {
        const [branch] = await repo.branches([input.branchId]);
        if (!branch) throw notFound();
        const file = input.attachmentFileId
          ? await repo.claimExpenseFile(input.attachmentFileId, principal.user.id)
          : null;
        const code = expenseCode(branch.code, await repo.nextExpenseSequence(branch.id));
        const now = clock();
        const created = await repo.createExpense({
          code,
          branchId: branch.id,
          category: input.category,
          amountVnd: input.amountVnd,
          expenseDate: input.expenseDate,
          description: input.description,
          // M06: the label defaults to the linked file's name.
          attachmentName:
            input.attachmentName !== undefined ? input.attachmentName : (file?.name ?? null),
          attachmentFileId: input.attachmentFileId ?? null,
          // D-R5: the single ADMIN applies in one step.
          status: admin ? "APPROVED" : "PENDING",
          createdById: principal.user.id,
          reviewedById: admin ? principal.user.id : null,
          reviewedAt: admin ? now : null,
        });
        await audit(repo, principal, { id: created, code }, "EXPENSE_CREATED", input.description, {
          amountVnd: input.amountVnd,
          category: input.category,
        });
        if (admin)
          await audit(
            repo,
            principal,
            { id: created, code },
            "EXPENSE_APPROVED",
            input.description,
            {
              amountVnd: input.amountVnd,
            },
          );
        return created;
      });
      return reload(id);
    },

    // --- E3, E4 -----------------------------------------------------------
    async updateExpense(context: AuthContext, id: string, input: ExpenseUpdate) {
      const principal = await requireStaff(deps, context, "expenses.create");
      const { lockVersion, ...changes } = input;
      if (changes.expenseDate !== undefined) assertExpenseDate(changes.expenseDate, todayOf(deps));
      await unitOfWork.run(async (repo) => {
        const record = await load(repo, principal, id, "update", lockVersion);
        const patch: ExpensePatch = Object.fromEntries(
          Object.entries(changes).filter(([, value]) => value !== undefined),
        );
        // M06: replacing links the new file and frees the old one (its uploader may delete it);
        // the label follows the file unless the request sets attachmentName itself.
        const current = record.attachment?.fileId ?? null;
        if (changes.attachmentFileId === undefined || changes.attachmentFileId === current)
          delete patch.attachmentFileId;
        else if (changes.attachmentFileId === null) {
          if (changes.attachmentName === undefined) patch.attachmentName = null;
        } else {
          const file = await repo.claimExpenseFile(changes.attachmentFileId, principal.user.id, id);
          if (changes.attachmentName === undefined) patch.attachmentName = file.name;
        }
        if (!(await repo.updateExpense(id, { lockVersion, status: "PENDING" }, patch)))
          throw conflict();
        await audit(repo, principal, record, "EXPENSE_UPDATED", record.description, {
          fields: Object.keys(patch),
        });
      });
      return reload(id);
    },

    async deleteExpense(context: AuthContext, id: string, lockVersion: number) {
      const principal = await requireStaff(deps, context, "expenses.create");
      await unitOfWork.run(async (repo) => {
        const record = await load(repo, principal, id, "delete", lockVersion);
        if (!(await repo.deleteExpense(id, { lockVersion, status: "PENDING" }))) throw conflict();
        await audit(repo, principal, record, "EXPENSE_DELETED", record.description, {
          amountVnd: record.amountVnd,
        });
      });
    },

    // --- E5, E6, E7 -------------------------------------------------------
    approveExpense: (
      context: AuthContext,
      id: string,
      input: { lockVersion: number; note?: string | undefined },
    ) => review(context, id, "approve", input),
    rejectExpense: (
      context: AuthContext,
      id: string,
      input: { lockVersion: number; note: string },
    ) => review(context, id, "reject", input),
    voidExpense: (
      context: AuthContext,
      id: string,
      input: { lockVersion: number; reason: string },
    ) => review(context, id, "void", input),
  };
}

export type ExpenseService = ReturnType<typeof createExpenseService>;
