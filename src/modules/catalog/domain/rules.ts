/** Write-side business rules of the catalog (BR-02..05, 12, 13, 15, 16, 17). Pure; throws AppError. */
import { AppError, notFound } from "../../../shared/application/errors.js";
import type {
  InventoryItemRef,
  LockTarget,
  PriceItemInput,
  RecipeItemInput,
  RecipeStatus,
  RecipeTarget,
  VariantInput,
} from "./admin.js";
import {
  toMilli,
  type ProductOptionGroupConfig,
  type ProductType,
  type SizeCode,
} from "./catalog.js";
import { isPricedKind, type CatalogContext } from "./pricing.js";

export const caError = (status: number, code: string, message: string, details?: unknown) =>
  new AppError(status, code, message, details);

// --- Optimistic locking and state machine (BR-12, 13, 17) -------------------

export function assertVersion(actual: number, expected: number) {
  if (actual !== expected) throw versionConflict();
}
export const versionConflict = () =>
  caError(409, "CA_VERSION_CONFLICT", "Dữ liệu đã được người khác cập nhật. Vui lòng tải lại.");

export function assertState<S extends string>(current: S, allowed: readonly S[]) {
  if (!allowed.includes(current))
    throw caError(409, "CA_INVALID_STATE", "Không thể thực hiện thao tác ở trạng thái hiện tại.", {
      status: current,
    });
}

/** BR-15: reviewer must differ from the author when the setting is on. */
export function assertReviewer(createdById: string, reviewerId: string, requireSeparate: boolean) {
  if (requireSeparate && createdById === reviewerId)
    throw caError(403, "CA_SELF_APPROVAL_FORBIDDEN", "Người duyệt phải khác người tạo.");
}

export type WorkflowAction =
  "update" | "delete" | "submit" | "withdraw" | "approve" | "reject" | "apply";
const transitions: Record<WorkflowAction, readonly RecipeStatus[]> = {
  update: ["DRAFT"],
  delete: ["DRAFT"],
  submit: ["DRAFT"],
  withdraw: ["PENDING_APPROVAL"],
  approve: ["PENDING_APPROVAL"],
  reject: ["PENDING_APPROVAL"],
  /** Submit + approve in one step, for a single owner who is both author and approver. */
  apply: ["DRAFT"],
};
export const allowedFrom = (action: WorkflowAction) => transitions[action];

/** BR-12: an approved list never becomes effective in the past. */
export const approvedEffectiveFrom = (effectiveFrom: Date, now: Date) =>
  effectiveFrom.getTime() < now.getTime() ? now : effectiveFrom;

// --- Products: sizes, options, combos (BR-02..05) ---------------------------

const DEFAULT_SIZE_NAME: Record<SizeCode, string> = { M: "Size M", L: "Size L", ONE: "Combo" };
export const defaultDisplayName = (type: ProductType, sizeCode: SizeCode, productName: string) =>
  type === "FOOD" ? productName : DEFAULT_SIZE_NAME[sizeCode];

const invalidSizes = (message: string) => caError(422, "CA_INVALID_SIZE_SET", message);

/** BR-02 on the full size set of a product. */
export function validateSizeSet(type: ProductType, sizes: readonly SizeCode[]) {
  if (new Set(sizes).size !== sizes.length) throw invalidSizes("Món có size bị trùng.");
  if (type === "DRINK") {
    if (sizes.length < 1 || sizes.length > 2 || sizes.some((size) => size === "ONE"))
      throw invalidSizes("Đồ uống phải có size M, L hoặc cả hai.");
  } else if (sizes.length !== 1 || sizes[0] !== "ONE")
    throw invalidSizes("Combo và đồ ăn phải có đúng một size ONE.");
}

export function normalizeVariants(
  type: ProductType,
  productName: string,
  variants: readonly {
    sizeCode: SizeCode;
    displayName?: string | undefined;
    sortOrder?: number | undefined;
  }[],
): VariantInput[] {
  const list =
    variants.length === 0 && type !== "DRINK" ? [{ sizeCode: "ONE" as const }] : variants;
  validateSizeSet(
    type,
    list.map((variant) => variant.sizeCode),
  );
  return list.map((variant, index) => ({
    sizeCode: variant.sizeCode,
    displayName:
      variant.displayName?.trim() || defaultDisplayName(type, variant.sizeCode, productName),
    sortOrder: variant.sortOrder ?? index + 1,
  }));
}

const invalidOptions = (message: string, optionGroupId?: string) =>
  caError(422, "CA_OPTION_CONFIG_INVALID", message, optionGroupId ? { optionGroupId } : undefined);

/** BR-04 and BR-05 on a complete product option configuration. */
export function validateOptionConfig(
  ctx: CatalogContext,
  type: ProductType,
  configs: readonly ProductOptionGroupConfig[],
) {
  if (type === "FOOD" && configs.length > 0) throw invalidOptions("Đồ ăn không có tùy chọn.");
  const seenGroups = new Set<string>();
  for (const config of configs) {
    const group = ctx.groups.get(config.optionGroupId);
    if (!group) throw notFound();
    const id = group.id;
    if (seenGroups.has(id)) throw invalidOptions("Nhóm tùy chọn bị trùng.", id);
    seenGroups.add(id);
    if (!group.isActive) throw invalidOptions("Nhóm tùy chọn đã ngừng dùng.", id);
    if (type === "COMBO" && group.kind !== "SUGAR_LEVEL" && group.kind !== "ICE_LEVEL")
      throw invalidOptions("Combo chỉ có tùy chọn đường và đá.", id);
    if (config.values.length === 0) throw invalidOptions("Nhóm phải có ít nhất một giá trị.", id);
    const seenValues = new Set<string>();
    for (const link of config.values) {
      const value = ctx.values.get(link.optionValueId);
      if (!value) throw notFound();
      if (value.optionGroupId !== id)
        throw invalidOptions("Giá trị không thuộc nhóm tùy chọn đã chọn.", id);
      if (seenValues.has(value.id)) throw invalidOptions("Giá trị tùy chọn bị trùng.", id);
      if (!value.isActive) throw invalidOptions("Giá trị tùy chọn đã ngừng dùng.", id);
      seenValues.add(value.id);
    }
    if (config.maxQuantityPerValue < 1) throw invalidOptions("Số phần tối đa phải ≥ 1.", id);
    if (config.minSelect < 0 || (config.maxSelect !== null && config.minSelect > config.maxSelect))
      throw invalidOptions("Cần 0 ≤ minSelect ≤ maxSelect.", id);
    if (config.minSelect > config.values.length)
      throw invalidOptions("minSelect lớn hơn số giá trị được bật.", id);
    const defaults = config.values.filter((link) => link.isDefault).length;
    if (group.selectionMode === "SINGLE") {
      if (config.maxSelect !== 1 || config.maxQuantityPerValue !== 1)
        throw invalidOptions("Nhóm chọn một phải có maxSelect = 1 và maxQuantityPerValue = 1.", id);
      if (defaults > 1) throw invalidOptions("Nhóm chọn một chỉ có tối đa một mặc định.", id);
      if (config.isRequired && defaults !== 1)
        throw invalidOptions("Nhóm chọn một bắt buộc phải có đúng một giá trị mặc định.", id);
    } else if (config.maxSelect !== null && defaults > config.maxSelect)
      throw invalidOptions("Số giá trị mặc định vượt quá maxSelect.", id);
  }
}

/**
 * Codes of ACTIVE products that would break if the option group or value were turned off:
 * the group is required for them, or the value is the default of one of their required groups
 * (quotes apply that default automatically, so every quote would fail).
 */
export function activeProductsDependingOn(
  ctx: CatalogContext,
  target: { optionGroupId: string } | { optionValueId: string },
): string[] {
  const codes: string[] = [];
  for (const product of ctx.products.values()) {
    if (product.status !== "ACTIVE") continue;
    const depends = product.optionGroups.some((config) =>
      "optionGroupId" in target
        ? config.optionGroupId === target.optionGroupId && config.isRequired
        : config.isRequired &&
          config.values.some(
            (link) => link.isDefault && link.optionValueId === target.optionValueId,
          ),
    );
    if (depends) codes.push(product.code);
  }
  return codes.sort();
}

export const optionInUse = (message: string, productCodes: string[]) =>
  caError(409, "CA_OPTION_IN_USE", message, { products: productCodes });

const invalidCombo = (message: string) => caError(422, "CA_COMBO_INVALID", message);

/** BR-06 (CA-FR-06): combo components are sizes of DRINK/FOOD products, no nesting. */
export function validateComboItems(
  ctx: CatalogContext,
  type: ProductType,
  items: readonly { variantId: string; quantity: number }[],
  selfProductId?: string,
) {
  if (type !== "COMBO") {
    if (items.length > 0) throw invalidCombo("Chỉ combo mới có thành phần.");
    return;
  }
  const seen = new Set<string>();
  for (const item of items) {
    const entry = ctx.variants.get(item.variantId);
    if (!entry) throw notFound();
    if (entry.product.type === "COMBO" || entry.product.id === selfProductId)
      throw invalidCombo("Thành phần combo phải là size của món đồ uống hoặc đồ ăn.");
    if (seen.has(item.variantId)) throw invalidCombo("Thành phần combo bị trùng.");
    if (!Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > 20)
      throw invalidCombo("Số lượng mỗi thành phần từ 1 đến 20.");
    seen.add(item.variantId);
  }
}

// --- Price lists (BR-07, BR-12) ---------------------------------------------

export const MAX_PRICE_VND = 10_000_000;
const invalidPriceTarget = (message: string, index: number) =>
  caError(422, "CA_PRICE_TARGET_INVALID", message, { index });

export const priceTargetKey = (item: Omit<PriceItemInput, "priceVnd">) =>
  item.variantId ? `v:${item.variantId}` : `o:${item.optionValueId}:${item.productId ?? "*"}`;

/** Each line targets exactly one size, or one priced option value (optionally for one product). */
export function validatePriceItems(ctx: CatalogContext, items: readonly PriceItemInput[]) {
  const seen = new Set<string>();
  items.forEach((item, index) => {
    if (Boolean(item.variantId) === Boolean(item.optionValueId))
      throw invalidPriceTarget("Mỗi dòng giá chỉ có một size hoặc một tùy chọn.", index);
    if (item.productId && !item.optionValueId)
      throw invalidPriceTarget("Giá riêng theo món chỉ dùng cho tùy chọn.", index);
    if (item.variantId) {
      const entry = ctx.variants.get(item.variantId);
      if (!entry) throw invalidPriceTarget("Size không tồn tại.", index);
    } else {
      const value = ctx.values.get(item.optionValueId as string);
      const group = value ? ctx.groups.get(value.optionGroupId) : undefined;
      if (!value || !group) throw invalidPriceTarget("Tùy chọn không tồn tại.", index);
      if (!isPricedKind(group))
        throw invalidPriceTarget("Đường và đá luôn miễn phí, không có dòng giá.", index);
      if (item.productId) {
        const product = ctx.products.get(item.productId);
        if (!product || product.type === "COMBO" || product.type === "FOOD")
          throw invalidPriceTarget("Giá riêng chỉ áp cho món đồ uống.", index);
      }
    }
    if (!Number.isInteger(item.priceVnd) || item.priceVnd < 0 || item.priceVnd > MAX_PRICE_VND)
      throw invalidPriceTarget("Giá phải là số nguyên từ 0 đến 10.000.000.", index);
    const key = priceTargetKey(item);
    if (seen.has(key)) throw invalidPriceTarget("Đối tượng giá bị trùng.", index);
    seen.add(key);
  });
}

/** Overlays `changes` on `base` by target. */
export function mergePriceItems(
  base: readonly PriceItemInput[],
  changes: readonly PriceItemInput[],
) {
  const merged = new Map(base.map((item) => [priceTargetKey(item), item]));
  for (const item of changes) merged.set(priceTargetKey(item), item);
  return [...merged.values()];
}

// --- Recipes (BR-13) ---------------------------------------------------------

const invalidRecipe = (message: string, details?: unknown) =>
  caError(422, "CA_RECIPE_INVALID", message, details);
const invalidTarget = (message: string) => caError(422, "CA_RECIPE_TARGET_INVALID", message);

/** Normalizes a positive decimal string to 3 decimals, or throws CA_RECIPE_INVALID. */
export function positiveDecimal(value: string, field: string) {
  let milli: number;
  try {
    milli = toMilli(value);
  } catch {
    throw invalidRecipe(`${field} phải là số thập phân tối đa 3 chữ số.`);
  }
  if (milli <= 0 || milli > 999_999_999_999) throw invalidRecipe(`${field} phải lớn hơn 0.`);
  return milli;
}

/**
 * Validates the target of a new recipe. Returns the scale groups the target allows.
 * `outputItem` is the PREPARED inventory item for INVENTORY_ITEM recipes.
 */
export function validateRecipeTarget(
  ctx: CatalogContext,
  target: RecipeTarget,
  outputItem: InventoryItemRef | null,
): ReadonlySet<"SUGAR_LEVEL" | "ICE_LEVEL"> {
  const ids = [target.variantId, target.optionValueId, target.outputItemId].filter(Boolean);
  if (ids.length !== 1) throw invalidTarget("Công thức phải có đúng một đối tượng.");
  if (target.targetType === "VARIANT") {
    const entry = target.variantId ? ctx.variants.get(target.variantId) : undefined;
    if (!entry) throw notFound();
    if (entry.product.type === "COMBO")
      throw invalidTarget("Combo không có công thức riêng; dùng công thức của thành phần.");
    const kinds = new Set<"SUGAR_LEVEL" | "ICE_LEVEL">();
    for (const config of entry.product.optionGroups) {
      const kind = ctx.groups.get(config.optionGroupId)?.kind;
      if (kind === "SUGAR_LEVEL" || kind === "ICE_LEVEL") kinds.add(kind);
    }
    return kinds;
  }
  if (target.targetType === "OPTION_VALUE") {
    const value = target.optionValueId ? ctx.values.get(target.optionValueId) : undefined;
    if (!value) throw notFound();
    const group = ctx.groups.get(value.optionGroupId);
    if (!group || !isPricedKind(group))
      throw invalidTarget("Chỉ topping và tùy chọn tính tiền mới có công thức.");
    return new Set();
  }
  if (!target.outputItemId || !outputItem) throw notFound();
  if (outputItem.kind !== "PREPARED")
    throw invalidTarget("Công thức bán thành phẩm phải tạo ra nguyên liệu loại PREPARED.");
  return new Set();
}

export function validateRecipeContent(
  target: RecipeTarget,
  yieldQuantity: string,
  items: readonly RecipeItemInput[],
  inventory: ReadonlyMap<string, InventoryItemRef>,
  scaleKinds: ReadonlySet<string>,
) {
  const yieldMilli = positiveDecimal(yieldQuantity, "yieldQuantity");
  if (target.targetType !== "INVENTORY_ITEM" && yieldMilli !== 1000)
    throw invalidRecipe("Công thức của size và topping tính cho 1 phần (yieldQuantity = 1).");
  if (items.length === 0) throw invalidRecipe("Công thức phải có ít nhất một nguyên liệu.");
  const seen = new Set<string>();
  items.forEach((item, index) => {
    const ref = inventory.get(item.inventoryItemId);
    if (!ref) throw notFound();
    if (!ref.isActive) throw invalidRecipe("Nguyên liệu đã ngừng dùng.", { index });
    if (seen.has(ref.id)) throw invalidRecipe("Nguyên liệu bị trùng.", { index });
    if (ref.id === target.outputItemId)
      throw invalidRecipe("Bán thành phẩm không được dùng chính nó.", { index });
    seen.add(ref.id);
    positiveDecimal(item.quantity, `items[${index}].quantity`);
    if (item.scaleBy !== "NONE" && !scaleKinds.has(item.scaleBy))
      throw invalidRecipe("scaleBy chỉ dùng cho nhóm đường/đá mà món có.", { index });
  });
}

// --- Menu locks (BR-16) ------------------------------------------------------

const invalidLock = (message: string) => caError(422, "CA_LOCK_TARGET_INVALID", message);

export function validateLockTarget(ctx: CatalogContext, target: LockTarget) {
  if (Boolean(target.productId) === Boolean(target.optionValueId))
    throw invalidLock("Khóa một món (có thể kèm size) hoặc một tùy chọn.");
  if (target.variantId && !target.productId) throw invalidLock("Khóa size phải kèm món.");
  if (target.productId) {
    const product = ctx.products.get(target.productId);
    if (!product) throw notFound();
    if (target.variantId && !product.variants.some((variant) => variant.id === target.variantId))
      throw invalidLock("Size không thuộc món đã chọn.");
    return;
  }
  const value = ctx.values.get(target.optionValueId as string);
  if (!value) throw notFound();
  const group = ctx.groups.get(value.optionGroupId);
  if (!group || !isPricedKind(group))
    throw invalidLock("Chỉ khóa được topping hoặc tùy chọn tính tiền.");
}
