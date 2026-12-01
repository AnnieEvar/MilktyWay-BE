# Catalog (CA) — Mô hình dữ liệu

Thuộc [đặc tả Catalog](README.md). Đặt tên theo [03-naming-conventions](../../backend-standards/03-naming-conventions.md): model Prisma số ít PascalCase, field camelCase, bảng SQL số nhiều snake_case, khóa chính vật lý dạng `product_id`.

## 1. ERD

```mermaid
erDiagram
  categories ||--o{ products : "nhóm"
  products ||--|{ product_variants : "có size"
  products ||--o{ product_option_groups : "cấu hình"
  option_groups ||--o{ product_option_groups : "được dùng"
  option_groups ||--|{ option_values : "gồm"
  products ||--o{ product_option_values : "cho phép"
  option_values ||--o{ product_option_values : "được phép"
  products ||--o{ combo_items : "combo gồm"
  product_variants ||--o{ combo_items : "thành phần"
  price_lists ||--|{ price_list_items : "gồm"
  product_variants ||--o{ price_list_items : "định giá"
  option_values ||--o{ price_list_items : "định giá"
  products ||--o{ price_list_items : "ghi đè cho"
  branches ||--o{ price_lists : "phạm vi (sau này)"
  product_variants ||--o{ recipes : "công thức size"
  option_values ||--o{ recipes : "công thức topping"
  inventory_items ||--o{ recipes : "bán thành phẩm"
  recipes ||--|{ recipe_items : "gồm"
  recipes ||--o{ recipe_steps : "bước pha"
  inventory_items ||--o{ recipe_items : "dùng trong"
  units ||--o{ inventory_items : "đơn vị gốc"
  branches ||--o{ branch_menu_locks : "có"
  products ||--o{ branch_menu_locks : "khóa"
  product_variants ||--o{ branch_menu_locks : "khóa"
  option_values ||--o{ branch_menu_locks : "khóa"
```

`branches` thuộc module branch; `units` và `inventory_items` thuộc module inventory, được tạo sớm với số cột tối thiểu. Các cột người thao tác (`created_by`, `reviewed_by`, `locked_by`, …) lưu UUID người dùng **không có** khóa ngoại, giống `audit_logs.actor_id`, để CA không phải thêm quan hệ ngược vào model `User` của module auth.

## 2. Enum

| Enum (tên SQL) | Giá trị |
|---|---|
| `ProductType` (`product_type`) | `DRINK`, `COMBO`, `FOOD` |
| `ProductStatus` (`product_status`) | `DRAFT`, `ACTIVE`, `INACTIVE` |
| `SizeCode` (`size_code`) | `M`, `L`, `ONE` |
| `ProductTag` (`product_tag`) | `BEST_SELLER`, `FAVORITE`, `NEW`, `SEASONAL`, `REFRESHING`, `SAVING` |
| `OptionGroupKind` (`option_group_kind`) | `SUGAR_LEVEL`, `ICE_LEVEL`, `TOPPING`, `OTHER` |
| `OptionSelectionMode` (`option_selection_mode`) | `SINGLE`, `MULTIPLE` |
| `PriceListStatus` (`price_list_status`) | `DRAFT`, `PENDING_APPROVAL`, `APPROVED`, `REJECTED` |
| `SalesChannel` (`sales_channel`) | `COUNTER`, `TAKEAWAY`, `ONLINE` (cho giá theo kênh sau này; module order dùng chung) |
| `RecipeTargetType` (`recipe_target_type`) | `VARIANT`, `OPTION_VALUE`, `INVENTORY_ITEM` |
| `RecipeStatus` (`recipe_status`) | `DRAFT`, `PENDING_APPROVAL`, `APPROVED`, `REJECTED`, `SUPERSEDED` |
| `RecipeScaleBy` (`recipe_scale_by`) | `NONE`, `SUGAR_LEVEL`, `ICE_LEVEL` |
| `MenuLockReason` (`menu_lock_reason`) | `OUT_OF_STOCK`, `EQUIPMENT_ISSUE`, `QUALITY_ISSUE`, `OTHER` |
| `InventoryItemKind` (`inventory_item_kind`) | `RAW`, `PREPARED`, `PACKAGING` |
| `UnitDimension` (`unit_dimension`) | `MASS`, `VOLUME`, `COUNT` |

Nhãn tiếng Việt trên giao diện (ví dụ `REFRESHING` → "Tươi mát") do FE tự map, không lưu trong DB.

## 3. Bảng

### 3.1 `categories`

| Cột | Kiểu | Ràng buộc | Ghi chú |
|---|---|---|---|
| `category_id` | uuid | PK | |
| `code` | text | unique | slug kebab, ví dụ `milk-tea` |
| `name` | text | not null | "Trà sữa" |
| `description` | text | null | |
| `sort_order` | int | mặc định 0 | |
| `is_active` | boolean | mặc định true | |
| `created_at`, `updated_at` | timestamptz(3) | | |

### 3.2 `products`

| Cột | Kiểu | Ràng buộc | Ghi chú |
|---|---|---|---|
| `product_id` | uuid | PK | |
| `code` | text | unique, không đổi | `TS01` |
| `name` | text | not null | |
| `description` | text | mặc định `''` | |
| `type` | `product_type` | không đổi | |
| `status` | `product_status` | mặc định `DRAFT` | |
| `category_id` | uuid | FK `categories` | |
| `image_key` | text | null | khóa object trên R2, dùng để xóa/thay ảnh |
| `image_url` | text | null | URL công khai |
| `tags` | `product_tag[]` | mặc định `{}` | |
| `is_featured` | boolean | mặc định false | món nổi bật trang chủ / tab "hot" POS |
| `featured_rank` | int | null, > 0 | thứ tự trong danh sách nổi bật |
| `sort_order` | int | mặc định 0 | thứ tự "Đề xuất" |
| `lock_version` | int | mặc định 0 | khóa lạc quan |
| `created_by` | uuid | not null | id người dùng, không có FK |
| `created_at`, `updated_at` | timestamptz(3) | | |

Index: `(category_id, status)`.

### 3.3 `product_variants`

| Cột | Kiểu | Ràng buộc | Ghi chú |
|---|---|---|---|
| `variant_id` | uuid | PK | |
| `product_id` | uuid | FK `products` | |
| `size_code` | `size_code` | không đổi | |
| `sku` | text | unique | `TS01-M` |
| `display_name` | text | not null | "Size M" |
| `is_active` | boolean | mặc định true | |
| `sort_order` | int | mặc định 0 | |
| `created_at`, `updated_at` | timestamptz(3) | | |

Unique: `(product_id, size_code)`.

### 3.4 `option_groups` và `option_values`

`option_groups`: `option_group_id` PK, `code` unique (`SUGAR`), `name`, `kind`, `selection_mode`, `sort_order`, `is_active`, thời gian tạo/sửa.

`option_values`: `option_value_id` PK, `option_group_id` FK, `code` (`50`, `LESS`, `BLACK_PEARL`), `name`, `recipe_factor` numeric(4,3) null (bắt buộc với giá trị đường/đá, khoảng 0–2), `sort_order`, `is_active`, thời gian tạo/sửa. Unique `(option_group_id, code)`.

### 3.5 `product_option_groups` và `product_option_values`

`product_option_groups`: PK `(product_id, option_group_id)`; `is_required` boolean; `min_select` int ≥ 0; `max_select` int null (không giới hạn) ≥ max(1, min_select); `max_quantity_per_value` int ≥ 1, mặc định 1; `sort_order`.

`product_option_values`: PK `(product_id, option_value_id)`; `is_default` boolean; `sort_order`. Nhóm của giá trị phải đã được cấu hình cho món (service kiểm tra, BR-05).

### 3.6 `combo_items`

`combo_item_id` PK; `combo_product_id` FK `products`; `component_variant_id` FK `product_variants`; `quantity` int 1–20. Unique `(combo_product_id, component_variant_id)`.

### 3.7 `price_lists` và `price_list_items`

`price_lists`:

| Cột | Kiểu | Ràng buộc | Ghi chú |
|---|---|---|---|
| `price_list_id` | uuid | PK | |
| `code` | text | unique | `PL-2026-0001`, server sinh |
| `name` | text | not null | |
| `branch_id` | uuid | null, FK `branches` | MVP bắt buộc null |
| `channel` | `sales_channel` | null | MVP bắt buộc null |
| `effective_from` | timestamptz(3) | not null | |
| `status` | `price_list_status` | mặc định `DRAFT` | |
| `note` | text | mặc định `''` | |
| `created_by` | uuid | | |
| `submitted_at` | timestamptz(3) | null | |
| `reviewed_by`, `reviewed_at`, `review_note` | | null | |
| `lock_version` | int | mặc định 0 | |
| `created_at`, `updated_at` | timestamptz(3) | | |

`price_list_items`: `price_list_item_id` PK; `price_list_id` FK (xóa theo khi xóa bản nháp); `variant_id` null FK; `option_value_id` null FK; `product_id` null FK (chỉ đi cùng `option_value_id`, nghĩa là giá ghi đè cho riêng món đó); `price_vnd` int 0–10.000.000.

Ràng buộc bằng SQL: có đúng một trong `variant_id` / `option_value_id`; có `product_id` thì phải có `option_value_id`; mỗi bảng giá có tối đa một dòng cho mỗi size; tối đa một dòng cho mỗi (giá trị tùy chọn, món hoặc null).

### 3.8 `recipes`, `recipe_items`, `recipe_steps`

`recipes`:

| Cột | Kiểu | Ràng buộc | Ghi chú |
|---|---|---|---|
| `recipe_id` | uuid | PK | |
| `code` | text | unique | `RC-TS01-M-V2`, server sinh |
| `target_type` | `recipe_target_type` | | |
| `variant_id` / `option_value_id` / `output_item_id` | uuid | đúng một cột khác null, khớp `target_type` | |
| `version_no` | int | ≥ 1, duy nhất theo đối tượng | |
| `yield_quantity` | numeric(12,3) | > 0 | bằng 1 với VARIANT/OPTION_VALUE |
| `status` | `recipe_status` | mặc định `DRAFT` | |
| `change_reason` | text | not null | |
| `created_by`, `submitted_at`, `reviewed_by`, `reviewed_at`, `review_note`, `approved_at` | | | |
| `lock_version` | int | mặc định 0 | |
| `created_at`, `updated_at` | timestamptz(3) | | |

Partial unique index: mỗi đối tượng chỉ có một công thức `APPROVED`.

`recipe_items`: `recipe_item_id` PK; `recipe_id` FK xóa theo; `inventory_item_id` FK; `quantity` numeric(12,3) > 0, theo đơn vị gốc của nguyên liệu; `scale_by` mặc định `NONE`; `note` mặc định `''`; `sort_order`. Unique `(recipe_id, inventory_item_id)`.

`recipe_steps`: `recipe_step_id` PK; `recipe_id` FK xóa theo; `step_no` int ≥ 1; `instruction` text. Unique `(recipe_id, step_no)`.

### 3.9 `branch_menu_locks`

| Cột | Kiểu | Ràng buộc |
|---|---|---|
| `lock_id` | uuid | PK |
| `branch_id` | uuid | FK `branches` |
| `product_id` | uuid | null, FK |
| `variant_id` | uuid | null, FK; phải có `product_id`; phải thuộc món đó (service kiểm tra) |
| `option_value_id` | uuid | null, FK |
| `reason` | `menu_lock_reason` | |
| `note` | text | mặc định `''` |
| `locked_by`, `locked_at` | uuid, timestamptz(3) | |
| `released_by`, `released_at`, `release_note` | | null |

Có đúng một trong `product_id` / `option_value_id`. Partial unique index: mỗi (chi nhánh, món, size, giá trị tùy chọn) có tối đa một khóa đang hiệu lực (`released_at IS NULL`), coi các giá trị null là bằng nhau. Index `(branch_id, released_at)`.

### 3.10 Bảng tối thiểu của module inventory

`units`: `unit_id` PK, `code` unique (`g`, `ml`, `piece`), `name`, `dimension`.

`inventory_items`: `inventory_item_id` PK, `code` unique (`NL-…` nguyên liệu thô, `BTP-…` bán thành phẩm, `BB-…` bao bì), `name`, `kind`, `base_unit_id` FK `units`, `is_active`, thời gian tạo/sửa. Module inventory mở rộng các bảng này sau (tồn tối thiểu, hạn dùng, lô).

## 4. Prisma schema nháp

Thêm vào `prisma/schema.prisma` ở giai đoạn P1 (sau khi `feat/r2-image-storage` đã merge). Model `Branch` thêm hai field `priceLists PriceList[]` và `menuLocks BranchMenuLock[]`.

```prisma
enum ProductType {
  DRINK
  COMBO
  FOOD
  @@map("product_type")
}

enum ProductStatus {
  DRAFT
  ACTIVE
  INACTIVE
  @@map("product_status")
}

enum SizeCode {
  M
  L
  ONE
  @@map("size_code")
}

enum ProductTag {
  BEST_SELLER
  FAVORITE
  NEW
  SEASONAL
  REFRESHING
  SAVING
  @@map("product_tag")
}

enum OptionGroupKind {
  SUGAR_LEVEL
  ICE_LEVEL
  TOPPING
  OTHER
  @@map("option_group_kind")
}

enum OptionSelectionMode {
  SINGLE
  MULTIPLE
  @@map("option_selection_mode")
}

enum PriceListStatus {
  DRAFT
  PENDING_APPROVAL
  APPROVED
  REJECTED
  @@map("price_list_status")
}

enum SalesChannel {
  COUNTER
  TAKEAWAY
  ONLINE
  @@map("sales_channel")
}

enum RecipeTargetType {
  VARIANT
  OPTION_VALUE
  INVENTORY_ITEM
  @@map("recipe_target_type")
}

enum RecipeStatus {
  DRAFT
  PENDING_APPROVAL
  APPROVED
  REJECTED
  SUPERSEDED
  @@map("recipe_status")
}

enum RecipeScaleBy {
  NONE
  SUGAR_LEVEL
  ICE_LEVEL
  @@map("recipe_scale_by")
}

enum MenuLockReason {
  OUT_OF_STOCK
  EQUIPMENT_ISSUE
  QUALITY_ISSUE
  OTHER
  @@map("menu_lock_reason")
}

enum InventoryItemKind {
  RAW
  PREPARED
  PACKAGING
  @@map("inventory_item_kind")
}

enum UnitDimension {
  MASS
  VOLUME
  COUNT
  @@map("unit_dimension")
}

model Category {
  id          String    @id @default(uuid()) @map("category_id") @db.Uuid
  code        String    @unique
  name        String
  description String?
  sortOrder   Int       @default(0) @map("sort_order")
  isActive    Boolean   @default(true) @map("is_active")
  createdAt   DateTime  @default(now()) @map("created_at") @db.Timestamptz(3)
  updatedAt   DateTime  @updatedAt @map("updated_at") @db.Timestamptz(3)
  products    Product[]
  @@map("categories")
}

model Product {
  id             String               @id @default(uuid()) @map("product_id") @db.Uuid
  code           String               @unique
  name           String
  description    String               @default("")
  type           ProductType
  status         ProductStatus        @default(DRAFT)
  categoryId     String               @map("category_id") @db.Uuid
  imageKey       String?              @map("image_key")
  imageUrl       String?              @map("image_url")
  tags           ProductTag[]         @default([])
  isFeatured     Boolean              @default(false) @map("is_featured")
  featuredRank   Int?                 @map("featured_rank")
  sortOrder      Int                  @default(0) @map("sort_order")
  lockVersion    Int                  @default(0) @map("lock_version")
  createdById    String               @map("created_by") @db.Uuid
  createdAt      DateTime             @default(now()) @map("created_at") @db.Timestamptz(3)
  updatedAt      DateTime             @updatedAt @map("updated_at") @db.Timestamptz(3)
  category       Category             @relation(fields: [categoryId], references: [id])
  variants       ProductVariant[]
  optionGroups   ProductOptionGroup[]
  optionValues   ProductOptionValue[]
  comboItems     ComboItem[]          @relation("ComboProduct")
  priceOverrides PriceListItem[]      @relation("PriceItemProduct")
  menuLocks      BranchMenuLock[]
  @@index([categoryId, status])
  @@map("products")
}

model ProductVariant {
  id           String           @id @default(uuid()) @map("variant_id") @db.Uuid
  productId    String           @map("product_id") @db.Uuid
  sizeCode     SizeCode         @map("size_code")
  sku          String           @unique
  displayName  String           @map("display_name")
  isActive     Boolean          @default(true) @map("is_active")
  sortOrder    Int              @default(0) @map("sort_order")
  createdAt    DateTime         @default(now()) @map("created_at") @db.Timestamptz(3)
  updatedAt    DateTime         @updatedAt @map("updated_at") @db.Timestamptz(3)
  product      Product          @relation(fields: [productId], references: [id])
  priceItems   PriceListItem[]
  recipes      Recipe[]
  usedInCombos ComboItem[]      @relation("ComboComponent")
  menuLocks    BranchMenuLock[]
  @@unique([productId, sizeCode])
  @@map("product_variants")
}

model OptionGroup {
  id            String               @id @default(uuid()) @map("option_group_id") @db.Uuid
  code          String               @unique
  name          String
  kind          OptionGroupKind
  selectionMode OptionSelectionMode  @map("selection_mode")
  sortOrder     Int                  @default(0) @map("sort_order")
  isActive      Boolean              @default(true) @map("is_active")
  createdAt     DateTime             @default(now()) @map("created_at") @db.Timestamptz(3)
  updatedAt     DateTime             @updatedAt @map("updated_at") @db.Timestamptz(3)
  values        OptionValue[]
  products      ProductOptionGroup[]
  @@map("option_groups")
}

model OptionValue {
  id            String               @id @default(uuid()) @map("option_value_id") @db.Uuid
  optionGroupId String               @map("option_group_id") @db.Uuid
  code          String
  name          String
  recipeFactor  Decimal?             @map("recipe_factor") @db.Decimal(4, 3)
  sortOrder     Int                  @default(0) @map("sort_order")
  isActive      Boolean              @default(true) @map("is_active")
  createdAt     DateTime             @default(now()) @map("created_at") @db.Timestamptz(3)
  updatedAt     DateTime             @updatedAt @map("updated_at") @db.Timestamptz(3)
  group         OptionGroup          @relation(fields: [optionGroupId], references: [id])
  productLinks  ProductOptionValue[]
  priceItems    PriceListItem[]
  recipes       Recipe[]
  menuLocks     BranchMenuLock[]
  @@unique([optionGroupId, code])
  @@map("option_values")
}

model ProductOptionGroup {
  productId           String      @map("product_id") @db.Uuid
  optionGroupId       String      @map("option_group_id") @db.Uuid
  isRequired          Boolean     @map("is_required")
  minSelect           Int         @default(0) @map("min_select")
  maxSelect           Int?        @map("max_select")
  maxQuantityPerValue Int         @default(1) @map("max_quantity_per_value")
  sortOrder           Int         @default(0) @map("sort_order")
  product             Product     @relation(fields: [productId], references: [id], onDelete: Cascade)
  group               OptionGroup @relation(fields: [optionGroupId], references: [id])
  @@id([productId, optionGroupId])
  @@map("product_option_groups")
}

model ProductOptionValue {
  productId     String      @map("product_id") @db.Uuid
  optionValueId String      @map("option_value_id") @db.Uuid
  isDefault     Boolean     @default(false) @map("is_default")
  sortOrder     Int         @default(0) @map("sort_order")
  product       Product     @relation(fields: [productId], references: [id], onDelete: Cascade)
  value         OptionValue @relation(fields: [optionValueId], references: [id])
  @@id([productId, optionValueId])
  @@map("product_option_values")
}

model ComboItem {
  id                 String         @id @default(uuid()) @map("combo_item_id") @db.Uuid
  comboProductId     String         @map("combo_product_id") @db.Uuid
  componentVariantId String         @map("component_variant_id") @db.Uuid
  quantity           Int
  combo              Product        @relation("ComboProduct", fields: [comboProductId], references: [id], onDelete: Cascade)
  component          ProductVariant @relation("ComboComponent", fields: [componentVariantId], references: [id])
  @@unique([comboProductId, componentVariantId])
  @@map("combo_items")
}

model PriceList {
  id            String          @id @default(uuid()) @map("price_list_id") @db.Uuid
  code          String          @unique
  name          String
  branchId      String?         @map("branch_id") @db.Uuid
  channel       SalesChannel?
  effectiveFrom DateTime        @map("effective_from") @db.Timestamptz(3)
  status        PriceListStatus @default(DRAFT)
  note          String          @default("")
  createdById   String          @map("created_by") @db.Uuid
  submittedAt   DateTime?       @map("submitted_at") @db.Timestamptz(3)
  reviewedById  String?         @map("reviewed_by") @db.Uuid
  reviewedAt    DateTime?       @map("reviewed_at") @db.Timestamptz(3)
  reviewNote    String?         @map("review_note")
  lockVersion   Int             @default(0) @map("lock_version")
  createdAt     DateTime        @default(now()) @map("created_at") @db.Timestamptz(3)
  updatedAt     DateTime        @updatedAt @map("updated_at") @db.Timestamptz(3)
  branch        Branch?         @relation(fields: [branchId], references: [id])
  items         PriceListItem[]
  @@index([status, effectiveFrom])
  @@map("price_lists")
}

model PriceListItem {
  id            String          @id @default(uuid()) @map("price_list_item_id") @db.Uuid
  priceListId   String          @map("price_list_id") @db.Uuid
  variantId     String?         @map("variant_id") @db.Uuid
  optionValueId String?         @map("option_value_id") @db.Uuid
  productId     String?         @map("product_id") @db.Uuid
  priceVnd      Int             @map("price_vnd")
  priceList     PriceList       @relation(fields: [priceListId], references: [id], onDelete: Cascade)
  variant       ProductVariant? @relation(fields: [variantId], references: [id])
  optionValue   OptionValue?    @relation(fields: [optionValueId], references: [id])
  product       Product?        @relation("PriceItemProduct", fields: [productId], references: [id])
  @@index([variantId])
  @@index([optionValueId, productId])
  @@map("price_list_items")
}

model Recipe {
  id            String           @id @default(uuid()) @map("recipe_id") @db.Uuid
  code          String           @unique
  targetType    RecipeTargetType @map("target_type")
  variantId     String?          @map("variant_id") @db.Uuid
  optionValueId String?          @map("option_value_id") @db.Uuid
  outputItemId  String?          @map("output_item_id") @db.Uuid
  versionNo     Int              @map("version_no")
  yieldQuantity Decimal          @map("yield_quantity") @db.Decimal(12, 3)
  status        RecipeStatus     @default(DRAFT)
  changeReason  String           @map("change_reason")
  createdById   String           @map("created_by") @db.Uuid
  submittedAt   DateTime?        @map("submitted_at") @db.Timestamptz(3)
  reviewedById  String?          @map("reviewed_by") @db.Uuid
  reviewedAt    DateTime?        @map("reviewed_at") @db.Timestamptz(3)
  reviewNote    String?          @map("review_note")
  approvedAt    DateTime?        @map("approved_at") @db.Timestamptz(3)
  lockVersion   Int              @default(0) @map("lock_version")
  createdAt     DateTime         @default(now()) @map("created_at") @db.Timestamptz(3)
  updatedAt     DateTime         @updatedAt @map("updated_at") @db.Timestamptz(3)
  variant       ProductVariant?  @relation(fields: [variantId], references: [id])
  optionValue   OptionValue?     @relation(fields: [optionValueId], references: [id])
  outputItem    InventoryItem?   @relation("RecipeOutput", fields: [outputItemId], references: [id])
  items         RecipeItem[]
  steps         RecipeStep[]
  @@index([status])
  @@map("recipes")
}

model RecipeItem {
  id              String        @id @default(uuid()) @map("recipe_item_id") @db.Uuid
  recipeId        String        @map("recipe_id") @db.Uuid
  inventoryItemId String        @map("inventory_item_id") @db.Uuid
  quantity        Decimal       @db.Decimal(12, 3)
  scaleBy         RecipeScaleBy @default(NONE) @map("scale_by")
  note            String        @default("")
  sortOrder       Int           @default(0) @map("sort_order")
  recipe          Recipe        @relation(fields: [recipeId], references: [id], onDelete: Cascade)
  inventoryItem   InventoryItem @relation(fields: [inventoryItemId], references: [id])
  @@unique([recipeId, inventoryItemId])
  @@map("recipe_items")
}

model RecipeStep {
  id          String @id @default(uuid()) @map("recipe_step_id") @db.Uuid
  recipeId    String @map("recipe_id") @db.Uuid
  stepNo      Int    @map("step_no")
  instruction String
  recipe      Recipe @relation(fields: [recipeId], references: [id], onDelete: Cascade)
  @@unique([recipeId, stepNo])
  @@map("recipe_steps")
}

model BranchMenuLock {
  id            String          @id @default(uuid()) @map("lock_id") @db.Uuid
  branchId      String          @map("branch_id") @db.Uuid
  productId     String?         @map("product_id") @db.Uuid
  variantId     String?         @map("variant_id") @db.Uuid
  optionValueId String?         @map("option_value_id") @db.Uuid
  reason        MenuLockReason
  note          String          @default("")
  lockedById    String          @map("locked_by") @db.Uuid
  lockedAt      DateTime        @default(now()) @map("locked_at") @db.Timestamptz(3)
  releasedById  String?         @map("released_by") @db.Uuid
  releasedAt    DateTime?       @map("released_at") @db.Timestamptz(3)
  releaseNote   String?         @map("release_note")
  branch        Branch          @relation(fields: [branchId], references: [id])
  product       Product?        @relation(fields: [productId], references: [id])
  variant       ProductVariant? @relation(fields: [variantId], references: [id])
  optionValue   OptionValue?    @relation(fields: [optionValueId], references: [id])
  @@index([branchId, releasedAt])
  @@map("branch_menu_locks")
}

// Owned by the inventory module; created early with minimal columns.
model Unit {
  id        String          @id @default(uuid()) @map("unit_id") @db.Uuid
  code      String          @unique
  name      String
  dimension UnitDimension
  items     InventoryItem[]
  @@map("units")
}

model InventoryItem {
  id          String            @id @default(uuid()) @map("inventory_item_id") @db.Uuid
  code        String            @unique
  name        String
  kind        InventoryItemKind
  baseUnitId  String            @map("base_unit_id") @db.Uuid
  isActive    Boolean           @default(true) @map("is_active")
  createdAt   DateTime          @default(now()) @map("created_at") @db.Timestamptz(3)
  updatedAt   DateTime          @updatedAt @map("updated_at") @db.Timestamptz(3)
  baseUnit    Unit              @relation(fields: [baseUnitId], references: [id])
  recipeItems RecipeItem[]
  producedBy  Recipe[]          @relation("RecipeOutput")
  @@map("inventory_items")
}
```

## 5. SQL bổ sung trong migration

Prisma không diễn đạt được các ràng buộc này; tạo migration bằng `prisma migrate dev --create-only`, thêm đoạn SQL dưới đây rồi review. `NULLS NOT DISTINCT` cần PostgreSQL 15+ (Supabase và DB test nhúng `embedded-postgres` 17 đều đáp ứng).

```sql
-- products / variants / options / combos
ALTER TABLE products ADD CONSTRAINT products_featured_rank_check CHECK (featured_rank IS NULL OR featured_rank > 0);
ALTER TABLE product_option_groups ADD CONSTRAINT product_option_groups_limits_check CHECK (
  min_select >= 0 AND max_quantity_per_value >= 1
  AND (max_select IS NULL OR (max_select >= 1 AND max_select >= min_select)));
ALTER TABLE option_values ADD CONSTRAINT option_values_recipe_factor_check CHECK (recipe_factor IS NULL OR recipe_factor BETWEEN 0 AND 2);
ALTER TABLE combo_items ADD CONSTRAINT combo_items_quantity_check CHECK (quantity BETWEEN 1 AND 20);

-- price lists
ALTER TABLE price_list_items ADD CONSTRAINT price_list_items_target_check CHECK (
  (variant_id IS NOT NULL) <> (option_value_id IS NOT NULL)
  AND (product_id IS NULL OR option_value_id IS NOT NULL));
ALTER TABLE price_list_items ADD CONSTRAINT price_list_items_price_check CHECK (price_vnd BETWEEN 0 AND 10000000);
CREATE UNIQUE INDEX price_list_items_variant_key ON price_list_items (price_list_id, variant_id) WHERE variant_id IS NOT NULL;
CREATE UNIQUE INDEX price_list_items_option_key ON price_list_items (price_list_id, option_value_id, product_id) NULLS NOT DISTINCT WHERE option_value_id IS NOT NULL;

-- recipes
ALTER TABLE recipes ADD CONSTRAINT recipes_target_check CHECK (
  (target_type = 'VARIANT'        AND variant_id IS NOT NULL AND option_value_id IS NULL AND output_item_id IS NULL) OR
  (target_type = 'OPTION_VALUE'   AND option_value_id IS NOT NULL AND variant_id IS NULL AND output_item_id IS NULL) OR
  (target_type = 'INVENTORY_ITEM' AND output_item_id IS NOT NULL AND variant_id IS NULL AND option_value_id IS NULL));
ALTER TABLE recipes ADD CONSTRAINT recipes_numbers_check CHECK (version_no >= 1 AND yield_quantity > 0);
CREATE UNIQUE INDEX recipes_target_version_key ON recipes (target_type, COALESCE(variant_id, option_value_id, output_item_id), version_no);
CREATE UNIQUE INDEX recipes_one_approved_per_target ON recipes (target_type, COALESCE(variant_id, option_value_id, output_item_id)) WHERE status = 'APPROVED';
ALTER TABLE recipe_items ADD CONSTRAINT recipe_items_quantity_check CHECK (quantity > 0);
ALTER TABLE recipe_steps ADD CONSTRAINT recipe_steps_step_no_check CHECK (step_no >= 1);

-- branch menu locks
ALTER TABLE branch_menu_locks ADD CONSTRAINT branch_menu_locks_target_check CHECK (
  num_nonnulls(product_id, option_value_id) = 1
  AND (variant_id IS NULL OR product_id IS NOT NULL));
CREATE UNIQUE INDEX branch_menu_locks_active_key ON branch_menu_locks (branch_id, product_id, variant_id, option_value_id) NULLS NOT DISTINCT WHERE released_at IS NULL;
```

Cấp quyền theo đúng cách của migration `202611230001_auth_foundation`: role runtime chỉ có DML trên bảng mới, không có DDL; các role của Data API không có quyền gì.

## 6. Ghi chú truy vấn

- **Tìm giá hiệu lực** (BR-07): `SELECT DISTINCT ON (target) … FROM price_list_items i JOIN price_lists l … WHERE l.status = 'APPROVED' AND l.effective_from <= $at AND l.branch_id IS NULL AND l.channel IS NULL ORDER BY target, l.effective_from DESC, l.reviewed_at DESC`. Endpoint menu lấy toàn bộ giá của một chi nhánh trong một truy vấn, không truy vấn theo từng món.
- **Khóa đang hiệu lực:** `WHERE branch_id = $1 AND released_at IS NULL`, dùng index `(branch_id, released_at)`.
- **Công thức đang áp dụng của một đối tượng:** dùng partial unique index `recipes_one_approved_per_target`.
- Giao dịch duyệt khóa dòng cần duyệt (`SELECT … FOR UPDATE` trên bảng giá hoặc công thức) và kiểm tra lại trạng thái bên trong giao dịch.
