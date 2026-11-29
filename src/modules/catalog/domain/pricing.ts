import type {
  BranchLocks,
  CatalogData,
  Category,
  OptionGroup,
  OptionValue,
  PriceEntry,
  Product,
  ProductOptionGroupConfig,
  ProductVariant,
} from "./catalog.js";

// ---------------------------------------------------------------------------
// Effective prices (BR-07)
// ---------------------------------------------------------------------------

export interface ResolvedPrice {
  priceVnd: number;
  priceListId: string;
}

export interface CurrentPriceLine {
  variantId: string | null;
  optionValueId: string | null;
  productId: string | null;
  priceVnd: number;
}

export interface PriceBook {
  variantPrice(variantId: string): number | null;
  /** Price of a priced option value for a product: override first, then chain default. */
  optionPrice(optionValueId: string, productId: string): number | null;
  variantEntry(variantId: string): ResolvedPrice | null;
  optionEntry(
    optionValueId: string,
    productId: string,
  ): (ResolvedPrice & { source: "OVERRIDE" | "DEFAULT" }) | null;
  /** Every effective price line (one per target), e.g. to copy into a new draft. */
  current(): CurrentPriceLine[];
}

/** Latest effectiveFrom ≤ at wins; ties go to the latest reviewedAt. */
export function resolvePriceBook(entries: readonly PriceEntry[], at: Date): PriceBook {
  const ordered = entries
    .filter((entry) => entry.effectiveFrom.getTime() <= at.getTime())
    .sort(
      (a, b) =>
        b.effectiveFrom.getTime() - a.effectiveFrom.getTime() ||
        (b.reviewedAt?.getTime() ?? 0) - (a.reviewedAt?.getTime() ?? 0),
    );
  const variants = new Map<string, PriceEntry>();
  const options = new Map<string, PriceEntry>();
  for (const entry of ordered) {
    if (entry.variantId) {
      if (!variants.has(entry.variantId)) variants.set(entry.variantId, entry);
    } else if (entry.optionValueId) {
      const key = `${entry.optionValueId}:${entry.productId ?? "*"}`;
      if (!options.has(key)) options.set(key, entry);
    }
  }
  const resolved = (entry: PriceEntry): ResolvedPrice => ({
    priceVnd: entry.priceVnd,
    priceListId: entry.priceListId,
  });
  const optionEntry: PriceBook["optionEntry"] = (optionValueId, productId) => {
    const override = options.get(`${optionValueId}:${productId}`);
    if (override) return { ...resolved(override), source: "OVERRIDE" };
    const fallback = options.get(`${optionValueId}:*`);
    return fallback ? { ...resolved(fallback), source: "DEFAULT" } : null;
  };
  return {
    variantPrice: (variantId) => variants.get(variantId)?.priceVnd ?? null,
    optionPrice: (optionValueId, productId) =>
      optionEntry(optionValueId, productId)?.priceVnd ?? null,
    variantEntry: (variantId) => {
      const entry = variants.get(variantId);
      return entry ? resolved(entry) : null;
    },
    optionEntry,
    current: () =>
      [...variants.values(), ...options.values()].map((entry) => ({
        variantId: entry.variantId,
        optionValueId: entry.optionValueId,
        productId: entry.productId,
        priceVnd: entry.priceVnd,
      })),
  };
}

// ---------------------------------------------------------------------------
// Context
// ---------------------------------------------------------------------------

export interface CatalogContext {
  categories: Map<string, Category>;
  groups: Map<string, OptionGroup>;
  values: Map<string, OptionValue>;
  products: Map<string, Product>;
  variants: Map<string, { product: Product; variant: ProductVariant }>;
  prices: PriceBook;
  locks: BranchLocks;
}

export function buildCatalogContext(data: CatalogData, at: Date): CatalogContext {
  const products = new Map(data.products.map((product) => [product.id, product]));
  const variants = new Map<string, { product: Product; variant: ProductVariant }>();
  for (const product of data.products)
    for (const variant of product.variants) variants.set(variant.id, { product, variant });
  return {
    categories: new Map(data.categories.map((category) => [category.id, category])),
    groups: new Map(data.groups.map((group) => [group.id, group])),
    values: new Map(data.values.map((value) => [value.id, value])),
    products,
    variants,
    prices: resolvePriceBook(data.prices, at),
    locks: data.locks,
  };
}

export const isPricedKind = (group: OptionGroup) =>
  group.kind === "TOPPING" || group.kind === "OTHER";

/** Price of a value for a product; sugar/ice are always free (BR-07). */
export function optionPriceFor(
  ctx: CatalogContext,
  product: Product,
  value: OptionValue,
): number | null {
  const group = ctx.groups.get(value.optionGroupId);
  if (!group || !isPricedKind(group)) return 0;
  return ctx.prices.optionPrice(value.id, product.id);
}

// ---------------------------------------------------------------------------
// Availability (BR-09)
// ---------------------------------------------------------------------------

export type ProductUnavailableReason =
  "LOCKED" | "VARIANTS_UNAVAILABLE" | "COMPONENT_UNAVAILABLE" | "PRICE_MISSING";
export type VariantUnavailableReason =
  | "PRODUCT_UNAVAILABLE"
  | "VARIANT_INACTIVE"
  | "VARIANT_LOCKED"
  | "PRICE_MISSING"
  | "COMPONENT_UNAVAILABLE";

/** Product-level gate: ACTIVE, active category, not locked. */
export function isProductSellable(ctx: CatalogContext, product: Product): boolean {
  return (
    product.status === "ACTIVE" &&
    (ctx.categories.get(product.categoryId)?.isActive ?? false) &&
    !ctx.locks.productIds.has(product.id)
  );
}

export function variantUnavailableReason(
  ctx: CatalogContext,
  product: Product,
  variant: ProductVariant,
  depth = 0,
): VariantUnavailableReason | null {
  if (!isProductSellable(ctx, product)) return "PRODUCT_UNAVAILABLE";
  if (!variant.isActive) return "VARIANT_INACTIVE";
  if (ctx.locks.variantIds.has(variant.id)) return "VARIANT_LOCKED";
  if (ctx.prices.variantPrice(variant.id) === null) return "PRICE_MISSING";
  if (product.type === "COMBO") {
    if (depth > 0 || product.comboItems.length === 0) return "COMPONENT_UNAVAILABLE";
    for (const component of product.comboItems) {
      const entry = ctx.variants.get(component.variantId);
      if (!entry || entry.product.type === "COMBO") return "COMPONENT_UNAVAILABLE";
      if (variantUnavailableReason(ctx, entry.product, entry.variant, depth + 1) !== null)
        return "COMPONENT_UNAVAILABLE";
    }
  }
  return null;
}

export function productUnavailableReason(
  ctx: CatalogContext,
  product: Product,
): ProductUnavailableReason | null {
  if (ctx.locks.productIds.has(product.id)) return "LOCKED";
  const reasons = product.variants
    .filter((variant) => variant.isActive)
    .map((variant) => variantUnavailableReason(ctx, product, variant));
  if (reasons.some((reason) => reason === null)) return null;
  if (reasons.includes("COMPONENT_UNAVAILABLE")) return "COMPONENT_UNAVAILABLE";
  if (reasons.length > 0 && reasons.every((reason) => reason === "PRICE_MISSING"))
    return "PRICE_MISSING";
  return "VARIANTS_UNAVAILABLE";
}

/** An option value is selectable at the branch: active value and group, not locked. */
export function isOptionValueAvailable(ctx: CatalogContext, value: OptionValue): boolean {
  const group = ctx.groups.get(value.optionGroupId);
  return value.isActive && (group?.isActive ?? false) && !ctx.locks.optionValueIds.has(value.id);
}

// ---------------------------------------------------------------------------
// Selection (BR-06) and line pricing (BR-08)
// ---------------------------------------------------------------------------

export type LineErrorCode =
  | "CA_VARIANT_NOT_FOUND"
  | "CA_PRODUCT_UNAVAILABLE"
  | "CA_VARIANT_UNAVAILABLE"
  | "CA_OPTION_NOT_ALLOWED"
  | "CA_OPTION_UNAVAILABLE"
  | "CA_OPTION_REQUIRED"
  | "CA_OPTION_LIMIT_EXCEEDED"
  | "CA_PRICE_NOT_FOUND"
  | "CA_PRICE_CHANGED"
  | "CA_QUANTITY_INVALID";

const LINE_MESSAGES: Record<LineErrorCode, string> = {
  CA_VARIANT_NOT_FOUND: "Món hoặc size không tồn tại.",
  CA_PRODUCT_UNAVAILABLE: "Món hiện không bán tại chi nhánh đã chọn.",
  CA_VARIANT_UNAVAILABLE: "Size này hiện không bán tại chi nhánh đã chọn.",
  CA_OPTION_NOT_ALLOWED: "Tùy chọn không áp dụng cho món này.",
  CA_OPTION_UNAVAILABLE: "Tùy chọn này đang tạm hết tại chi nhánh.",
  CA_OPTION_REQUIRED: "Vui lòng chọn đủ các tùy chọn bắt buộc.",
  CA_OPTION_LIMIT_EXCEEDED: "Số lượng tùy chọn vượt quá giới hạn cho phép.",
  CA_PRICE_NOT_FOUND: "Món chưa có giá bán.",
  CA_PRICE_CHANGED: "Giá món đã thay đổi.",
  CA_QUANTITY_INVALID: "Số lượng phải là số nguyên từ 1 đến 999.",
};

export interface LineError {
  code: LineErrorCode;
  message: string;
  optionValueId?: string;
}
const lineError = (code: LineErrorCode, optionValueId?: string): LineError => ({
  code,
  message: LINE_MESSAGES[code],
  ...(optionValueId ? { optionValueId } : {}),
});

export interface QuoteLineInput {
  variantId: string;
  quantity: number;
  options: { optionValueId: string; quantity?: number | undefined }[];
  clientUnitPriceVnd?: number | undefined;
}

export interface SelectedOption {
  group: OptionGroup;
  config: ProductOptionGroupConfig;
  value: OptionValue;
  quantity: number;
  isDefaultApplied: boolean;
}

/** Validates options for a product and applies defaults. Errors do not stop collection. */
export function resolveSelection(
  ctx: CatalogContext,
  product: Product,
  requested: QuoteLineInput["options"],
): { selected: SelectedOption[]; errors: LineError[] } {
  const errors: LineError[] = [];
  const configs = new Map(product.optionGroups.map((config) => [config.optionGroupId, config]));
  const allowed = new Set(
    product.optionGroups.flatMap((config) => config.values.map((v) => v.optionValueId)),
  );

  const merged = new Map<string, number>();
  for (const option of requested)
    merged.set(
      option.optionValueId,
      (merged.get(option.optionValueId) ?? 0) + (option.quantity ?? 1),
    );

  const byGroup = new Map<string, SelectedOption[]>();
  for (const [optionValueId, quantity] of merged) {
    const value = ctx.values.get(optionValueId);
    const group = value ? ctx.groups.get(value.optionGroupId) : undefined;
    const config = value ? configs.get(value.optionGroupId) : undefined;
    if (
      !value ||
      !group ||
      !config ||
      !allowed.has(optionValueId) ||
      !value.isActive ||
      !group.isActive
    ) {
      errors.push(lineError("CA_OPTION_NOT_ALLOWED", optionValueId));
      continue;
    }
    if (ctx.locks.optionValueIds.has(optionValueId))
      errors.push(lineError("CA_OPTION_UNAVAILABLE", optionValueId));
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > config.maxQuantityPerValue)
      errors.push(lineError("CA_OPTION_LIMIT_EXCEEDED", optionValueId));
    const list = byGroup.get(group.id) ?? [];
    list.push({ group, config, value, quantity, isDefaultApplied: false });
    byGroup.set(group.id, list);
  }

  const ordered = [...product.optionGroups].sort((a, b) => a.sortOrder - b.sortOrder);
  const selected: SelectedOption[] = [];
  for (const config of ordered) {
    const group = ctx.groups.get(config.optionGroupId);
    if (!group) continue;
    let chosen = byGroup.get(group.id) ?? [];
    if (chosen.length === 0 && config.isRequired && group.selectionMode === "SINGLE") {
      const fallback = config.values.find((v) => v.isDefault);
      const value = fallback ? ctx.values.get(fallback.optionValueId) : undefined;
      if (value) {
        if (!isOptionValueAvailable(ctx, value))
          errors.push(lineError("CA_OPTION_UNAVAILABLE", value.id));
        chosen = [{ group, config, value, quantity: 1, isDefaultApplied: true }];
      }
    }
    const min = Math.max(config.minSelect, config.isRequired ? 1 : 0);
    if (chosen.length < min) errors.push(lineError("CA_OPTION_REQUIRED"));
    const max = group.selectionMode === "SINGLE" ? 1 : config.maxSelect;
    if (max !== null && chosen.length > max) errors.push(lineError("CA_OPTION_LIMIT_EXCEEDED"));
    const valueOrder = new Map(config.values.map((v) => [v.optionValueId, v.sortOrder]));
    chosen.sort((a, b) => (valueOrder.get(a.value.id) ?? 0) - (valueOrder.get(b.value.id) ?? 0));
    selected.push(...chosen);
  }
  return { selected, errors };
}

export interface LineSnapshot {
  productId: string;
  productCode: string;
  productName: string;
  productType: Product["type"];
  variantId: string;
  sku: string;
  sizeCode: ProductVariant["sizeCode"];
  options: {
    optionGroupCode: string;
    optionValueId: string;
    code: string;
    name: string;
    quantity: number;
    unitPriceVnd: number;
    isDefaultApplied: boolean;
  }[];
  comboItems: { variantId: string; sku: string; productName: string; quantity: number }[];
  basePriceVnd: number;
  unitPriceVnd: number;
}

export interface PricedLine {
  index: number;
  status: "OK" | "INVALID";
  errors: LineError[];
  snapshot: LineSnapshot | null;
  quantity: number;
  lineTotalVnd: number | null;
  priceChanged: boolean;
}

export function priceLine(ctx: CatalogContext, line: QuoteLineInput, index: number): PricedLine {
  const invalid = (errors: LineError[]): PricedLine => ({
    index,
    status: "INVALID",
    errors,
    snapshot: null,
    quantity: line.quantity,
    lineTotalVnd: null,
    priceChanged: false,
  });
  const entry = ctx.variants.get(line.variantId);
  if (!entry) return invalid([lineError("CA_VARIANT_NOT_FOUND")]);
  const { product, variant } = entry;

  const errors: LineError[] = [];
  if (!Number.isInteger(line.quantity) || line.quantity < 1 || line.quantity > 999)
    errors.push(lineError("CA_QUANTITY_INVALID"));
  const reason = variantUnavailableReason(ctx, product, variant);
  if (reason === "PRODUCT_UNAVAILABLE" || reason === "COMPONENT_UNAVAILABLE")
    errors.push(lineError("CA_PRODUCT_UNAVAILABLE"));
  else if (reason === "VARIANT_INACTIVE" || reason === "VARIANT_LOCKED")
    errors.push(lineError("CA_VARIANT_UNAVAILABLE"));

  const selection = resolveSelection(ctx, product, line.options);
  errors.push(...selection.errors);

  const basePrice = ctx.prices.variantPrice(variant.id);
  if (basePrice === null) errors.push(lineError("CA_PRICE_NOT_FOUND"));
  let optionsTotal = 0;
  const options: LineSnapshot["options"] = [];
  for (const option of selection.selected) {
    const unitPrice = product.type === "COMBO" ? 0 : optionPriceFor(ctx, product, option.value);
    if (unitPrice === null) errors.push(lineError("CA_PRICE_NOT_FOUND", option.value.id));
    optionsTotal += (unitPrice ?? 0) * option.quantity;
    options.push({
      optionGroupCode: option.group.code,
      optionValueId: option.value.id,
      code: option.value.code,
      name: option.value.name,
      quantity: option.quantity,
      unitPriceVnd: unitPrice ?? 0,
      isDefaultApplied: option.isDefaultApplied,
    });
  }

  if (errors.length > 0 || basePrice === null)
    return { ...invalid(errors), quantity: line.quantity };

  const unitPriceVnd = basePrice + optionsTotal;
  const priceChanged =
    line.clientUnitPriceVnd !== undefined && line.clientUnitPriceVnd !== unitPriceVnd;
  return {
    index,
    status: "OK",
    errors: priceChanged ? [lineError("CA_PRICE_CHANGED")] : [],
    snapshot: {
      productId: product.id,
      productCode: product.code,
      productName: product.name,
      productType: product.type,
      variantId: variant.id,
      sku: variant.sku,
      sizeCode: variant.sizeCode,
      options,
      comboItems: comboItemsView(ctx, product),
      basePriceVnd: basePrice,
      unitPriceVnd,
    },
    quantity: line.quantity,
    lineTotalVnd: unitPriceVnd * line.quantity,
    priceChanged,
  };
}

export function comboItemsView(ctx: CatalogContext, product: Product): LineSnapshot["comboItems"] {
  return product.comboItems.map((component) => {
    const entry = ctx.variants.get(component.variantId);
    return {
      variantId: component.variantId,
      sku: entry?.variant.sku ?? "",
      productName: entry?.product.name ?? "",
      quantity: component.quantity,
    };
  });
}

export function priceLines(ctx: CatalogContext, lines: readonly QuoteLineInput[]) {
  const priced = lines.map((line, index) => priceLine(ctx, line, index));
  return {
    isValid: priced.every((line) => line.status === "OK"),
    subtotalVnd: priced.reduce(
      (sum, line) => sum + (line.status === "OK" ? (line.lineTotalVnd ?? 0) : 0),
      0,
    ),
    lines: priced,
  };
}
