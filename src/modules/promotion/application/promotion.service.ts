/** Promotion use cases (doc/modules/promotion/03-api-contract.md §4). */
import { AppError, forbidden, notFound } from "../../../shared/application/errors.js";
import type { AuthContext } from "../../../shared/application/auth-context.js";
import { hasPermission, type Principal } from "../../auth-users/index.js";
import {
  appliesAtBranch,
  beforeHourTo,
  configProblems,
  effectiveStatus,
  normalizeCode,
  pmError,
  toggleBranch,
  usedInScope,
  vietnamClock,
  type EffectiveStatus,
  type PromotionStatus,
  type SalesChannel,
  type VietnamClock,
} from "../domain/promotion.js";
import type {
  PromotionFields,
  PromotionPatch,
  PromotionRecord,
  PromotionRepository,
  PromotionUnitOfWork,
  UsageSummary,
} from "./ports/promotion.repository.js";
import { adminPromotionView, availablePromotionView, branchPromotionView } from "./views.js";
import { createMemberService } from "./member.service.js";
import { createAccountService } from "./account.service.js";
import type { AccountRepository } from "./ports/account.repository.js";
import type { MemberRepository } from "./ports/member.repository.js";

export interface PromotionDeps {
  repository: PromotionRepository;
  unitOfWork: PromotionUnitOfWork;
  identity: { me(context: AuthContext): Promise<Principal> };
  clock: () => Date;
  /** PM-2 members and loyalty points. */
  members: MemberRepository;
  /** Customer handoff B02/B03: address book and favourites. */
  account: AccountRepository;
}

type StaffPrincipal = Extract<Principal, { kind: "STAFF" }>;

export interface PromotionListQuery {
  effectiveStatus?: EffectiveStatus[] | undefined;
  channel?: SalesChannel | undefined;
  branchId?: string | undefined;
  q?: string | undefined;
  sort: "-createdAt" | "startsOn" | "-priority";
  page: number;
  pageSize: number;
}

export type PromotionInput = Omit<PromotionFields, "code"> & { code: string; activate: boolean };
export type PromotionUpdate = {
  [K in keyof PromotionFields]?: PromotionFields[K] | undefined;
} & { lockVersion: number };

const invalidState = (message: string) => pmError(409, "PM_INVALID_STATE", message);
const referenceNotFound = (field: string) =>
  pmError(404, "PM_REFERENCE_NOT_FOUND", "Dữ liệu tham chiếu không tồn tại.", { field });
const codeTaken = () => pmError(409, "PM_CODE_TAKEN", "Mã khuyến mãi đã tồn tại.");
const inUse = (field: string) =>
  pmError(409, "PM_IN_USE", "Khuyến mãi đã có lượt dùng nên không đổi được trường này.", {
    field,
  });

/** The fields of a stored promotion, to merge a patch into (BR-P07). */
const fieldsOf = (record: PromotionRecord): PromotionFields => ({
  code: record.code,
  name: record.name,
  description: record.description,
  benefit: record.benefit,
  naturalRuleText: record.naturalRuleText,
  discountType: record.discountType,
  discountValue: record.discountValue,
  buyQuantity: record.buyQuantity,
  giftQuantity: record.giftQuantity,
  productId: record.productId,
  categoryId: record.categoryId,
  minQuantity: record.minQuantity,
  channels: record.channels,
  branchMode: record.branchMode,
  branchIds: record.branchIds,
  startsOn: record.startsOn,
  endsOn: record.endsOn,
  hourFrom: record.hourFrom,
  hourTo: record.hourTo,
  budgetVnd: record.budgetVnd,
  usageLimit: record.usageLimit,
  usageScope: record.usageScope,
  oncePerMember: record.oncePerMember,
  stackWithMemberTier: record.stackWithMemberTier,
  stacking: record.stacking,
  priority: record.priority,
});

function assertConfig(fields: PromotionFields, requireBranches: boolean) {
  const problems = configProblems(
    { ...fields, branchIds: fields.branchMode === "ALL" ? [] : fields.branchIds },
    { requireBranches },
  );
  if (problems.length)
    throw new AppError(422, "VALIDATION_ERROR", "Request validation failed.", problems);
}

export function createPromotionService(deps: PromotionDeps) {
  const { repository, unitOfWork, clock } = deps;

  async function staff(context: AuthContext): Promise<StaffPrincipal> {
    const principal = await deps.identity.me(context);
    if (principal.kind !== "STAFF" || !hasPermission(principal, "promotions.read"))
      throw forbidden();
    return principal;
  }
  async function admin(context: AuthContext): Promise<StaffPrincipal> {
    const principal = await deps.identity.me(context);
    if (principal.kind !== "STAFF" || !hasPermission(principal, "promotions.manage"))
      throw forbidden();
    return principal;
  }
  const isAdmin = (principal: StaffPrincipal) => hasPermission(principal, "promotions.manage");
  const assigned = (principal: StaffPrincipal) => [
    ...new Set(principal.user.assignments.flatMap((a) => (a.branchId ? [a.branchId] : []))),
  ];
  /** Branches a non-admin may look at; the requested one must be theirs. */
  function branchScope(principal: StaffPrincipal, requested?: string): string[] | null {
    if (isAdmin(principal)) return requested ? [requested] : null;
    const mine = assigned(principal);
    if (requested && !mine.includes(requested)) throw forbidden();
    return requested ? [requested] : mine;
  }

  async function snapshot(repo: PromotionRepository, records: PromotionRecord[], now: Date) {
    const today = vietnamClock(now);
    const [usage, activeBranchIds] = await Promise.all([
      repo.usageSummary(
        records.map((r) => r.id),
        today.date,
      ),
      repo.activeBranchIds(),
    ]);
    const usageOf = (record: PromotionRecord) => usage.get(record.id) as UsageSummary;
    return {
      today,
      usageOf,
      statusOf: (record: PromotionRecord) =>
        effectiveStatus(record, usageOf(record), today, activeBranchIds),
    };
  }

  async function adminView(repo: PromotionRepository, id: string, now = clock()) {
    const record = await repo.find(id);
    if (!record) throw notFound();
    const { usageOf, statusOf } = await snapshot(repo, [record], now);
    return adminPromotionView(record, usageOf(record), statusOf(record));
  }

  async function loadFor(
    repo: PromotionRepository,
    id: string,
    lockVersion: number,
    allowed: PromotionStatus[],
    message: string,
  ) {
    const record = await repo.find(id);
    if (!record) throw notFound();
    if (!allowed.includes(record.status)) throw invalidState(message);
    if (record.lockVersion !== lockVersion)
      throw pmError(409, "PM_VERSION_CONFLICT", "Khuyến mãi đã được người khác thay đổi.", {
        current: await adminView(repo, id),
      });
    return record;
  }

  async function assertReferences(repo: PromotionRepository, fields: Partial<PromotionFields>) {
    if (fields.productId && (await repo.productStatus(fields.productId)) === null)
      throw referenceNotFound("productId");
    if (fields.categoryId && !(await repo.categoryExists(fields.categoryId)))
      throw referenceNotFound("categoryId");
    if (fields.branchIds?.length && (await repo.missingBranches(fields.branchIds)).length)
      throw referenceNotFound("branchIds");
  }

  /** BR-P06. */
  async function assertActivatable(
    repo: PromotionRepository,
    fields: PromotionFields,
    today: VietnamClock,
  ) {
    const reasons: string[] = [];
    const active = await repo.activeBranchIds();
    if (!active.some((id) => appliesAtBranch(fields, id)))
      reasons.push("Phạm vi không có chi nhánh nào đang hoạt động.");
    if (fields.productId && (await repo.productStatus(fields.productId)) === "DRAFT")
      reasons.push("Món áp dụng đang ở trạng thái nháp.");
    if (fields.endsOn < today.date) reasons.push("Ngày kết thúc đã qua.");
    if (reasons.length)
      throw pmError(422, "PM_NOT_ACTIVATABLE", "Khuyến mãi chưa đủ điều kiện kích hoạt.", {
        reasons,
      });
  }

  const audit = (
    repo: PromotionRepository,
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

  return {
    ...createMemberService(deps),
    ...createAccountService(deps),

    // --- P1, P2 -----------------------------------------------------------
    async listPromotions(context: AuthContext, query: PromotionListQuery) {
      const principal = await staff(context);
      const admin = isAdmin(principal);
      const scope = branchScope(principal, query.branchId);
      const now = clock();
      const records = (await repository.list({ channel: query.channel, q: query.q })).filter(
        (record) =>
          (admin || record.status !== "DRAFT") &&
          (scope === null || scope.some((id) => appliesAtBranch(record, id))),
      );
      const { usageOf, statusOf } = await snapshot(repository, records, now);
      const rows = records
        .map((record) => ({ record, status: statusOf(record) }))
        .filter(({ status }) => !query.effectiveStatus || query.effectiveStatus.includes(status));
      if (query.sort === "startsOn")
        rows.sort((a, b) => a.record.startsOn.localeCompare(b.record.startsOn));
      if (query.sort === "-priority") rows.sort((a, b) => b.record.priority - a.record.priority);
      const page = rows.slice((query.page - 1) * query.pageSize, query.page * query.pageSize);
      return {
        total: rows.length,
        items: page.map(({ record, status }) =>
          admin
            ? adminPromotionView(record, usageOf(record), status)
            : branchPromotionView(record, usageOf(record), status, scope ?? []),
        ),
      };
    },

    async getPromotion(context: AuthContext, id: string) {
      const principal = await staff(context);
      const record = await repository.find(id);
      if (!record) throw notFound();
      const { usageOf, statusOf } = await snapshot(repository, [record], clock());
      if (isAdmin(principal)) return adminPromotionView(record, usageOf(record), statusOf(record));
      const mine = assigned(principal);
      if (record.status === "DRAFT" || !mine.some((id) => appliesAtBranch(record, id)))
        throw notFound();
      return branchPromotionView(record, usageOf(record), statusOf(record), mine);
    },

    // --- P3 ---------------------------------------------------------------
    async createPromotion(context: AuthContext, input: PromotionInput) {
      const principal = await admin(context);
      const { activate, ...rest } = input;
      const fields: PromotionFields = {
        ...rest,
        code: normalizeCode(rest.code),
        branchIds: rest.branchMode === "ALL" ? [] : [...new Set(rest.branchIds)],
      };
      assertConfig(fields, true);
      const id = await unitOfWork.run(async (repo) => {
        if (await repo.codeTaken(fields.code)) throw codeTaken();
        await assertReferences(repo, fields);
        const now = clock();
        if (activate) await assertActivatable(repo, fields, vietnamClock(now));
        const created = await repo.create({
          ...fields,
          status: activate ? "ACTIVE" : "DRAFT",
          createdById: principal.user.id,
          activatedAt: activate ? now : null,
        });
        const record = { id: created, code: fields.code };
        await audit(repo, principal, record, "PROMOTION_CREATED", fields.name);
        if (activate) await audit(repo, principal, record, "PROMOTION_ACTIVATED", fields.name);
        return created;
      });
      return adminView(repository, id);
    },

    // --- P4 ---------------------------------------------------------------
    async updatePromotion(context: AuthContext, id: string, input: PromotionUpdate) {
      const principal = await admin(context);
      const { lockVersion, ...patch } = input;
      await unitOfWork.run(async (repo) => {
        const record = await loadFor(
          repo,
          id,
          lockVersion,
          ["DRAFT", "ACTIVE"],
          "Khuyến mãi đã kết thúc, không sửa được.",
        );
        const changes: PromotionPatch = Object.fromEntries(
          Object.entries(patch).filter(([, value]) => value !== undefined),
        );
        if (changes.code !== undefined) changes.code = normalizeCode(changes.code);
        if (changes.branchIds !== undefined) changes.branchIds = [...new Set(changes.branchIds)];
        const merged: PromotionFields = { ...fieldsOf(record), ...changes } as PromotionFields;
        if (merged.branchMode === "ALL") {
          merged.branchIds = [];
          if (record.branchIds.length) changes.branchIds = [];
        }
        assertConfig(merged, changes.branchMode !== undefined || changes.branchIds !== undefined);
        if (
          changes.code !== undefined &&
          changes.code !== record.code &&
          (await repo.codeTaken(changes.code, id))
        )
          throw codeTaken();
        await assertReferences(repo, changes);

        const now = clock();
        const today = vietnamClock(now);
        const usage = (await repo.usageSummary([id], today.date)).get(id) as UsageSummary;
        if (usage.everUsed) {
          for (const field of ["code", "usageScope", "oncePerMember", "discountType"] as const)
            if (merged[field] !== record[field]) throw inUse(field);
        }
        if (merged.budgetVnd < usage.budgetUsedVnd) throw inUse("budgetVnd");
        if (merged.usageLimit < usedInScope(merged, usage)) throw inUse("usageLimit");
        if (record.status === "ACTIVE") await assertActivatable(repo, merged, today);

        if (!(await repo.update(id, lockVersion, { ...changes, updatedById: principal.user.id })))
          throw pmError(409, "PM_VERSION_CONFLICT", "Khuyến mãi đã được người khác thay đổi.");
        const changed = Object.keys(changes).filter(
          (key) =>
            JSON.stringify(changes[key as keyof PromotionPatch]) !==
            JSON.stringify(fieldsOf(record)[key as keyof PromotionFields]),
        );
        await audit(repo, principal, record, "PROMOTION_UPDATED", merged.name, { fields: changed });
      });
      return adminView(repository, id);
    },

    // --- P5, P6, P7 -------------------------------------------------------
    async deletePromotion(context: AuthContext, id: string, lockVersion: number) {
      const principal = await admin(context);
      await unitOfWork.run(async (repo) => {
        const record = await loadFor(
          repo,
          id,
          lockVersion,
          ["DRAFT"],
          "Chỉ xóa được khuyến mãi nháp.",
        );
        if (!(await repo.remove(id, lockVersion)))
          throw pmError(409, "PM_VERSION_CONFLICT", "Khuyến mãi đã được người khác thay đổi.");
        await audit(repo, principal, record, "PROMOTION_DELETED", record.name);
      });
    },

    async activatePromotion(context: AuthContext, id: string, input: { lockVersion: number }) {
      const principal = await admin(context);
      await unitOfWork.run(async (repo) => {
        const record = await loadFor(
          repo,
          id,
          input.lockVersion,
          ["DRAFT"],
          "Chỉ kích hoạt được khuyến mãi nháp.",
        );
        const now = clock();
        await assertActivatable(repo, fieldsOf(record), vietnamClock(now));
        if (
          !(await repo.update(id, input.lockVersion, {
            status: "ACTIVE",
            activatedAt: now,
            updatedById: principal.user.id,
          }))
        )
          throw pmError(409, "PM_VERSION_CONFLICT", "Khuyến mãi đã được người khác thay đổi.");
        await audit(repo, principal, record, "PROMOTION_ACTIVATED", record.name);
      });
      return adminView(repository, id);
    },

    async endPromotion(
      context: AuthContext,
      id: string,
      input: { lockVersion: number; reason: string },
    ) {
      const principal = await admin(context);
      await unitOfWork.run(async (repo) => {
        const record = await loadFor(
          repo,
          id,
          input.lockVersion,
          ["ACTIVE"],
          "Chỉ kết thúc được khuyến mãi đang kích hoạt.",
        );
        if (
          !(await repo.update(id, input.lockVersion, {
            status: "ENDED",
            endedAt: clock(),
            updatedById: principal.user.id,
          }))
        )
          throw pmError(409, "PM_VERSION_CONFLICT", "Khuyến mãi đã được người khác thay đổi.");
        await audit(repo, principal, record, "PROMOTION_ENDED", input.reason);
      });
      return adminView(repository, id);
    },

    // --- P8 ---------------------------------------------------------------
    async setBranchScope(
      context: AuthContext,
      input: {
        branchId: string;
        enabled: boolean;
        promotions: { id: string; lockVersion: number }[];
      },
    ) {
      const principal = await admin(context);
      await unitOfWork.run(async (repo) => {
        if (!(await repo.findBranch(input.branchId))) throw referenceNotFound("branchId");
        for (const target of input.promotions) {
          const record = await repo.find(target.id);
          if (!record) throw referenceNotFound("promotions");
          if (record.status === "ENDED")
            throw invalidState("Khuyến mãi đã kết thúc, không sửa được.");
          if (record.lockVersion !== target.lockVersion)
            throw pmError(409, "PM_VERSION_CONFLICT", "Khuyến mãi đã được người khác thay đổi.", {
              promotionId: record.id,
            });
          const next = toggleBranch(record, input.branchId, input.enabled);
          if (!next) continue;
          if (
            !(await repo.update(record.id, record.lockVersion, {
              ...next,
              updatedById: principal.user.id,
            }))
          )
            throw pmError(409, "PM_VERSION_CONFLICT", "Khuyến mãi đã được người khác thay đổi.", {
              promotionId: record.id,
            });
          await audit(repo, principal, record, "PROMOTION_BRANCH_SCOPE_CHANGED", record.name, {
            branchId: input.branchId,
            enabled: input.enabled,
            branchMode: next.branchMode,
          });
        }
      });
      const now = clock();
      return Promise.all(input.promotions.map((target) => adminView(repository, target.id, now)));
    },

    // --- P9 ---------------------------------------------------------------
    async listRedemptions(
      context: AuthContext,
      id: string,
      query: {
        status?: "APPLIED" | "RELEASED" | undefined;
        branchId?: string | undefined;
        from?: string | undefined;
        to?: string | undefined;
        page: number;
        pageSize: number;
      },
    ) {
      await admin(context);
      if (!(await repository.find(id))) throw notFound();
      return repository.redemptions(id, query);
    },

    // --- P10 --------------------------------------------------------------
    async availablePromotions(
      context: AuthContext | undefined,
      query: { branchId: string; channel: SalesChannel },
    ) {
      const principal = context ? await deps.identity.me(context) : null;
      if (principal?.kind === "STAFF") {
        if (!hasPermission(principal, "promotions.read")) throw forbidden();
        branchScope(principal, query.branchId);
      } else if (query.channel !== "ONLINE") throw forbidden();
      const branch = await repository.findBranch(query.branchId);
      if (!branch?.isActive)
        throw new AppError(
          404,
          "CA_BRANCH_NOT_FOUND",
          "Chi nhánh không tồn tại hoặc đang tạm ngừng hoạt động.",
        );
      const records = (await repository.list({ channel: query.channel })).filter(
        (record) => record.status === "ACTIVE" && appliesAtBranch(record, query.branchId),
      );
      const { today, usageOf, statusOf } = await snapshot(repository, records, clock());
      return records
        .filter((record) => {
          const usage = usageOf(record);
          return (
            statusOf(record) === "ACTIVE" &&
            today.time >= record.hourFrom &&
            beforeHourTo(today.time, record.hourTo) &&
            !(
              record.usageScope === "BRANCH" &&
              (usage.byBranch[query.branchId] ?? 0) >= record.usageLimit
            ) &&
            !(record.usageScope === "DAILY" && usage.dayCount >= record.usageLimit)
          );
        })
        .sort((a, b) => b.priority - a.priority || a.code.localeCompare(b.code))
        .map(availablePromotionView);
    },
  };
}

export type PromotionService = ReturnType<typeof createPromotionService>;
