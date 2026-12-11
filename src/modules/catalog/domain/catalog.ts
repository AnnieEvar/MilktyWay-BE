/** Catalog domain model: plain data loaded by repositories, consumed by pure rules. */

export type ProductType = "DRINK" | "COMBO" | "FOOD";
export type ProductStatus = "DRAFT" | "ACTIVE" | "INACTIVE";
export type SizeCode = "M" | "L" | "ONE";
export type ProductTag = "BEST_SELLER" | "FAVORITE" | "NEW" | "SEASONAL" | "REFRESHING" | "SAVING";
export type OptionGroupKind = "SUGAR_LEVEL" | "ICE_LEVEL" | "TOPPING" | "OTHER";
export type OptionSelectionMode = "SINGLE" | "MULTIPLE";
export type RecipeScaleBy = "NONE" | "SUGAR_LEVEL" | "ICE_LEVEL";
/** RAW = F0 (used as bought), PREPARED = F1 (made in store), PACKAGING = cups, lids, straws. */
export type InventoryItemKind = "RAW" | "PREPARED" | "PACKAGING";

export interface Category {
  id: string;
  code: string;
  name: string;
  sortOrder: number;
  isActive: boolean;
}

export interface OptionValue {
  id: string;
  optionGroupId: string;
  code: string;
  name: string;
  /** Thousandths, e.g. 0.5 → 500. Null for priced kinds. */
  recipeFactorMilli: number | null;
  sortOrder: number;
  isActive: boolean;
}

export interface OptionGroup {
  id: string;
  code: string;
  name: string;
  kind: OptionGroupKind;
  selectionMode: OptionSelectionMode;
  sortOrder: number;
  isActive: boolean;
}

export interface ProductOptionGroupConfig {
  optionGroupId: string;
  isRequired: boolean;
  minSelect: number;
  maxSelect: number | null;
  maxQuantityPerValue: number;
  sortOrder: number;
  values: { optionValueId: string; isDefault: boolean; sortOrder: number }[];
}

export interface ProductVariant {
  id: string;
  productId: string;
  sku: string;
  sizeCode: SizeCode;
  displayName: string;
  isActive: boolean;
  sortOrder: number;
}

export interface ComboComponent {
  variantId: string;
  quantity: number;
}

export interface Product {
  id: string;
  code: string;
  name: string;
  description: string;
  type: ProductType;
  status: ProductStatus;
  categoryId: string;
  imageUrl: string | null;
  tags: ProductTag[];
  isFeatured: boolean;
  featuredRank: number | null;
  sortOrder: number;
  variants: ProductVariant[];
  optionGroups: ProductOptionGroupConfig[];
  comboItems: ComboComponent[];
}

/** One item of an APPROVED price list, as loaded for resolution. */
export interface PriceEntry {
  priceListId: string;
  variantId: string | null;
  optionValueId: string | null;
  /** Only with optionValueId: per-product override. */
  productId: string | null;
  priceVnd: number;
  effectiveFrom: Date;
  reviewedAt: Date | null;
}

/** Active manual locks of one branch. */
export interface BranchLocks {
  /** Whole-product locks. */
  productIds: ReadonlySet<string>;
  /** Single-size locks. */
  variantIds: ReadonlySet<string>;
  optionValueIds: ReadonlySet<string>;
}

export const NO_LOCKS: BranchLocks = {
  productIds: new Set(),
  variantIds: new Set(),
  optionValueIds: new Set(),
};

export interface RecipeLine {
  inventoryItemId: string;
  itemCode: string;
  itemName: string;
  itemKind: InventoryItemKind;
  unitCode: string;
  /** Thousandths of the item's base unit. */
  quantityMilli: number;
  scaleBy: RecipeScaleBy;
}

export interface ApprovedRecipe {
  id: string;
  /** Thousandths; 1000 for one serving. */
  yieldMilli: number;
  items: RecipeLine[];
  steps: string[];
}

/** Everything the pricing/availability rules need, for one branch at one moment. */
export interface CatalogData {
  categories: Category[];
  groups: OptionGroup[];
  values: OptionValue[];
  products: Product[];
  prices: PriceEntry[];
  locks: BranchLocks;
}

/** Parses a decimal string/number with up to 3 decimals into thousandths. */
export function toMilli(value: string | number): number {
  const text = typeof value === "number" ? value.toString() : value.trim();
  const match = /^(-?)(\d+)(?:\.(\d{1,3}))?$/.exec(text);
  if (!match) throw new Error(`Invalid decimal: ${text}`);
  const [, sign, whole, fraction = ""] = match;
  const milli = Number(whole) * 1000 + Number(fraction.padEnd(3, "0"));
  return sign ? -milli : milli;
}

/** Formats thousandths as a decimal string with exactly 3 decimals, e.g. 187500 → "187.500". */
export function fromMilli(milli: number): string {
  const sign = milli < 0 ? "-" : "";
  const abs = Math.abs(milli);
  return `${sign}${Math.trunc(abs / 1000)}.${(abs % 1000).toString().padStart(3, "0")}`;
}
