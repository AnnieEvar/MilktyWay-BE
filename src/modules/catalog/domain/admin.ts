/** Records used by the staff (admin) side of the catalog. Plain data, no framework types. */
import type {
  OptionGroup,
  OptionGroupKind,
  OptionSelectionMode,
  OptionValue,
  Product,
  ProductOptionGroupConfig,
  ProductTag,
  ProductType,
  ProductVariant,
  RecipeScaleBy,
  SizeCode,
} from "./catalog.js";

/** Partial update where an absent field may also be passed as undefined. */
export type Patch<T> = { [K in keyof T]?: T[K] | undefined };

export interface Page<T> {
  items: T[];
  total: number;
}
export interface PageInput {
  page: number;
  pageSize: number;
}

// --- Categories -------------------------------------------------------------

export interface CategoryRecord {
  id: string;
  code: string;
  name: string;
  description: string | null;
  sortOrder: number;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}
export interface CategoryInput {
  code: string;
  name: string;
  description: string | null;
  sortOrder: number;
  isActive: boolean;
}

// --- Option groups ----------------------------------------------------------

export interface OptionValueRecord extends OptionValue {
  /** Decimal string with 3 decimals, e.g. "0.500"; null for priced kinds. */
  recipeFactor: string | null;
}
export interface OptionGroupRecord extends OptionGroup {
  values: OptionValueRecord[];
}
export interface OptionGroupInput {
  code: string;
  name: string;
  kind: OptionGroupKind;
  selectionMode: OptionSelectionMode;
  sortOrder: number;
}
export interface OptionValueInput {
  code: string;
  name: string;
  recipeFactor: string | null;
  sortOrder: number;
}

// --- Products ---------------------------------------------------------------

export interface ProductRecord extends Product {
  imageKey: string | null;
  lockVersion: number;
  createdById: string;
  createdAt: Date;
  updatedAt: Date;
}
export interface ProductFilter extends PageInput {
  q?: string | undefined;
  categoryId?: string | undefined;
  type?: ProductType | undefined;
  status?: Product["status"] | undefined;
  sort: "sortOrder" | "code" | "name" | "updatedAt" | "createdAt";
}
export interface ProductFields {
  name: string;
  description: string;
  categoryId: string;
  tags: ProductTag[];
  isFeatured: boolean;
  featuredRank: number | null;
  sortOrder: number;
}
export interface VariantInput {
  sizeCode: SizeCode;
  displayName: string;
  sortOrder: number;
}
export interface NewProduct extends ProductFields {
  code: string;
  type: ProductType;
  createdById: string;
  variants: VariantInput[];
  optionGroups: ProductOptionGroupConfig[];
  comboItems: { variantId: string; quantity: number }[];
}
/** Fields a guarded product update may change. */
export type ProductPatch = Patch<ProductFields> & {
  status?: Product["status"];
  imageKey?: string | null;
  imageUrl?: string | null;
};
export interface VariantRecord extends ProductVariant {
  productType: ProductType;
  productStatus: Product["status"];
}
export interface RecipeHeader {
  id: string;
  code: string;
  versionNo: number;
}

// --- Approval workflow ------------------------------------------------------

export type PriceListStatus = "DRAFT" | "PENDING_APPROVAL" | "APPROVED" | "REJECTED";
export type RecipeStatus = PriceListStatus | "SUPERSEDED";

export interface ReviewFields {
  createdById: string;
  submittedAt: Date | null;
  reviewedById: string | null;
  reviewedAt: Date | null;
  reviewNote: string | null;
  lockVersion: number;
  createdAt: Date;
  updatedAt: Date;
}

// --- Price lists ------------------------------------------------------------

export interface PriceItemInput {
  variantId: string | null;
  optionValueId: string | null;
  productId: string | null;
  priceVnd: number;
}
export interface PriceListItemRecord extends PriceItemInput {
  id: string;
}
export interface PriceListRecord extends ReviewFields {
  id: string;
  code: string;
  name: string;
  branchId: string | null;
  channel: string | null;
  effectiveFrom: Date;
  status: PriceListStatus;
  note: string;
  itemCount: number;
  items: PriceListItemRecord[];
}
export interface PriceListFields {
  name: string;
  effectiveFrom: Date;
  note: string;
}
export type PriceListPatch = Patch<PriceListFields> & {
  items?: PriceItemInput[];
  status?: PriceListStatus;
  submittedAt?: Date | null;
  reviewedById?: string | null;
  reviewedAt?: Date | null;
  reviewNote?: string | null;
};

// --- Recipes ----------------------------------------------------------------

export type RecipeTargetType = "VARIANT" | "OPTION_VALUE" | "INVENTORY_ITEM";
export interface RecipeTarget {
  targetType: RecipeTargetType;
  variantId: string | null;
  optionValueId: string | null;
  outputItemId: string | null;
}
export interface RecipeItemInput {
  inventoryItemId: string;
  /** Decimal string with 3 decimals. */
  quantity: string;
  scaleBy: RecipeScaleBy;
  note: string;
}
export interface RecipeItemRecord extends RecipeItemInput {
  id: string;
  itemCode: string;
  itemName: string;
  unitCode: string;
}
export interface RecipeRecord extends RecipeTarget, ReviewFields {
  id: string;
  code: string;
  versionNo: number;
  yieldQuantity: string;
  status: RecipeStatus;
  changeReason: string;
  approvedAt: Date | null;
  /** M05: 1 (core) … 3; operational, changed without a new version. */
  priority: number;
  submittedById: string | null;
  /** M03: display names next to the ids; fullName null when the id is no known user. */
  actors: {
    createdBy: { id: string; fullName: string | null };
    submittedBy: { id: string; fullName: string | null } | null;
    reviewedBy: { id: string; fullName: string | null } | null;
  };
  /** Human labels of the target: SKU, option value code, or output item code. */
  sku: string | null;
  optionCode: string | null;
  outputItemCode: string | null;
  items: RecipeItemRecord[];
  steps: { stepNo: number; instruction: string }[];
}
export interface RecipeFilter extends PageInput {
  targetType?: RecipeTargetType | undefined;
  productId?: string | undefined;
  optionValueId?: string | undefined;
  outputItemId?: string | undefined;
  status?: RecipeStatus | undefined;
}
export interface RecipeContent {
  yieldQuantity: string;
  changeReason: string;
  items: RecipeItemInput[];
  steps: string[];
}
export type RecipePatch = Patch<RecipeContent> & {
  status?: RecipeStatus;
  priority?: number;
  submittedById?: string | null;
  submittedAt?: Date | null;
  reviewedById?: string | null;
  reviewedAt?: Date | null;
  reviewNote?: string | null;
  approvedAt?: Date | null;
};
export interface InventoryItemRef {
  id: string;
  code: string;
  name: string;
  kind: "RAW" | "PREPARED" | "PACKAGING";
  isActive: boolean;
  unitCode: string;
}

// --- Menu locks -------------------------------------------------------------

export type MenuLockReason = "OUT_OF_STOCK" | "EQUIPMENT_ISSUE" | "QUALITY_ISSUE" | "OTHER";
export interface LockTarget {
  productId: string | null;
  variantId: string | null;
  optionValueId: string | null;
}
export interface MenuLockRecord extends LockTarget {
  id: string;
  branchId: string;
  productName: string | null;
  sku: string | null;
  optionName: string | null;
  reason: MenuLockReason;
  note: string;
  lockedById: string;
  lockedAt: Date;
  releasedById: string | null;
  releasedAt: Date | null;
  releaseNote: string | null;
}

// --- Audit ------------------------------------------------------------------

export type CatalogAuditAction =
  | "CATALOG_PRICE_LIST_APPROVED"
  | "CATALOG_PRICE_LIST_REJECTED"
  | "CATALOG_RECIPE_APPROVED"
  | "CATALOG_RECIPE_SUBSTITUTED"
  | "CATALOG_RECIPE_REJECTED"
  | "CATALOG_PRODUCT_ACTIVATED"
  | "CATALOG_PRODUCT_DEACTIVATED"
  | "CATALOG_MENU_LOCKED"
  | "CATALOG_MENU_UNLOCKED"
  | "CATALOG_OPTION_FACTOR_CHANGED";
export interface AuditEntry {
  actorId: string;
  targetId: string;
  action: CatalogAuditAction;
  reason: string;
  details: Record<string, unknown>;
}
