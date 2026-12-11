# Promotion (PM) — Mô hình dữ liệu

Thuộc [đặc tả Promotion](README.md). Đặt tên theo [03-naming-conventions](../../backend-standards/03-naming-conventions.md): model Prisma số ít PascalCase, field camelCase, bảng SQL số nhiều snake_case, khóa chính vật lý dạng `promotion_id`.

## 1. ERD

```mermaid
erDiagram
  promotions ||--o{ promotion_branches : "phạm vi CN"
  branches ||--o{ promotion_branches : "được chọn"
  products |o--o{ promotions : "áp cho món"
  categories |o--o{ promotions : "áp cho danh mục"
  promotions ||--o{ order_promotions : "lượt dùng"
  orders ||--o{ order_promotions : "đã áp"
  branches ||--o{ order_promotions : "dùng tại"
  customers |o--o{ order_promotions : "hội viên dùng"
```

- **Không có bộ đếm** `usage_count` / `budget_used` trên `promotions` (D-P6). Số lượt và ngân sách đã dùng luôn đếm từ `order_promotions` trạng thái `APPLIED`.
- **Cột người thao tác** (`created_by`, `updated_by`) chỉ lưu UUID, không khóa ngoại tới `users`, giống CA và OR.
- **Voucher sau này** (D-P4): thêm bảng `vouchers` và cột `order_promotions.voucher_id` (nullable). Không phải sửa cấu trúc hiện có.

## 2. Enum

| Enum (tên SQL) | Giá trị | Ghi chú |
|---|---|---|
| `promotion_status` | `DRAFT`, `ACTIVE`, `ENDED` | Trạng thái lưu. `SCHEDULED` chỉ là trạng thái hiệu lực (01 §4) |
| `promotion_discount_type` | `PERCENT`, `FIXED`, `BUY_X_GET_Y` | BR-P02 |
| `promotion_branch_mode` | `ALL`, `INCLUDE`, `EXCLUDE` | BR-P04 |
| `promotion_usage_scope` | `CHAIN`, `BRANCH`, `DAILY` | BR-P05 |
| `promotion_stacking` | `EXCLUSIVE`, `STACKABLE` | BR-P12 |
| `order_promotion_status` | `APPLIED`, `RELEASED` | BR-P17, BR-P18 |
| `sales_channel` (đã có ở CA) | `COUNTER`, `TAKEAWAY`, `ONLINE` | Dùng lại, cột mảng `channels` |

## 3. Bảng

### 3.1 `promotions`

| Cột | Kiểu | Null | Ghi chú |
|---|---|---|---|
| `promotion_id` | uuid | | PK |
| `code` | text | | UNIQUE. Chữ hoa, `^[A-Z0-9-]{3,30}$` (BR-P01) |
| `name` | text | | 1–120 |
| `description` | text | | Mặc định `''`, ≤ 1000 |
| `status` | `promotion_status` | | Mặc định `DRAFT` |
| `discount_type` | `promotion_discount_type` | | |
| `discount_value` | int | | `PERCENT` 1–100; `FIXED` 1.000–10.000.000; `BUY_X_GET_Y` 0 |
| `buy_quantity` | int | ✓ | Chỉ `BUY_X_GET_Y`, 1–20 |
| `gift_quantity` | int | ✓ | Chỉ `BUY_X_GET_Y`, 1–20 |
| `product_id` | uuid | ✓ | FK `products`, `ON DELETE RESTRICT` |
| `category_id` | uuid | ✓ | FK `categories`, `ON DELETE RESTRICT`. Không cùng có giá trị với `product_id` |
| `min_quantity` | int | | Mặc định 1, 1–99 |
| `channels` | `sales_channel[]` | | Không rỗng, không trùng |
| `branch_mode` | `promotion_branch_mode` | | Mặc định `ALL` |
| `starts_on` | date | | Ngày VN |
| `ends_on` | date | | Ngày VN, ≥ `starts_on` |
| `hour_from` | text | | `HH:mm` giờ VN |
| `hour_to` | text | | `HH:mm`, > `hour_from` |
| `budget_vnd` | int | | 1–1.000.000.000 |
| `usage_limit` | int | | 1–1.000.000, hiểu theo `usage_scope` |
| `usage_scope` | `promotion_usage_scope` | | Mặc định `CHAIN` |
| `once_per_member` | boolean | | Mặc định `false` |
| `stack_with_member_tier` | boolean | | Mặc định `false` (như FE) |
| `stacking` | `promotion_stacking` | | Mặc định `EXCLUSIVE` |
| `priority` | smallint | | 1–5, mặc định 1 |
| `created_by` | uuid | | ADMIN tạo |
| `updated_by` | uuid | ✓ | ADMIN sửa gần nhất |
| `activated_at` | timestamptz(3) | ✓ | Lần kích hoạt |
| `ended_at` | timestamptz(3) | ✓ | Lúc ADMIN kết thúc tay |
| `lock_version` | int | | Mặc định 0, tăng mỗi lần ghi (BR-P07) |
| `created_at`, `updated_at` | timestamptz(3) | | |

Index: `(status, ends_on)`.

### 3.2 `promotion_branches`

| Cột | Kiểu | Null | Ghi chú |
|---|---|---|---|
| `promotion_id` | uuid | | PK, FK `promotions` `ON DELETE CASCADE` |
| `branch_id` | uuid | | PK, FK `branches` `ON DELETE RESTRICT` |

Chỉ có ý nghĩa khi `branch_mode` là `INCLUDE` hoặc `EXCLUDE`. Khi `ALL` thì BE xóa hết dòng của KM.

### 3.3 `order_promotions`

Một dòng là **một lượt dùng** của một KM trên một đơn.

| Cột | Kiểu | Null | Ghi chú |
|---|---|---|---|
| `order_promotion_id` | uuid | | PK |
| `order_id` | uuid | | FK `orders`, `ON DELETE RESTRICT` |
| `promotion_id` | uuid | | FK `promotions`, `ON DELETE RESTRICT` (KM đã có lượt dùng thì không xóa được; chỉ KM nháp mới xóa, mà nháp không có lượt) |
| `branch_id` | uuid | | FK `branches`. Chép từ đơn, để đếm `BRANCH` |
| `business_date` | date | | Chép từ đơn, để đếm `DAILY` |
| `customer_id` | uuid | ✓ | FK `customers`. Hội viên của đơn, để kiểm `oncePerMember` |
| `code` | text | | Ảnh chụp mã |
| `name` | text | | Ảnh chụp tên |
| `discount_type` | `promotion_discount_type` | | Ảnh chụp |
| `promotion_version` | int | | `lock_version` của KM lúc áp |
| `discount_vnd` | int | | > 0 |
| `eligible_subtotal_vnd` | int | | ≥ 0. Phần tiền đủ điều kiện lúc tính |
| `status` | `order_promotion_status` | | Mặc định `APPLIED` |
| `released_at` | timestamptz(3) | ✓ | Có giá trị khi và chỉ khi `RELEASED` |
| `created_at` | timestamptz(3) | | |

- UNIQUE `(order_id, promotion_id)`: một đơn dùng một KM tối đa một lượt.
- Index `(promotion_id, status)`, `(promotion_id, branch_id, status)`, `(promotion_id, business_date, status)`, `(promotion_id, customer_id, status)`, `(order_id)`.

## 4. Prisma schema nháp

```prisma
// ---------------------------------------------------------------------------
// Promotion (PM) — doc/modules/promotion/02-data-model.md
// ---------------------------------------------------------------------------

enum PromotionStatus {
  DRAFT
  ACTIVE
  ENDED

  @@map("promotion_status")
}

enum PromotionDiscountType {
  PERCENT
  FIXED
  BUY_X_GET_Y

  @@map("promotion_discount_type")
}

enum PromotionBranchMode {
  ALL
  INCLUDE
  EXCLUDE

  @@map("promotion_branch_mode")
}

enum PromotionUsageScope {
  CHAIN
  BRANCH
  DAILY

  @@map("promotion_usage_scope")
}

enum PromotionStacking {
  EXCLUSIVE
  STACKABLE

  @@map("promotion_stacking")
}

enum OrderPromotionStatus {
  APPLIED
  RELEASED

  @@map("order_promotion_status")
}

model Promotion {
  id                  String                @id @default(uuid()) @map("promotion_id") @db.Uuid
  code                String                @unique
  name                String
  description         String                @default("")
  status              PromotionStatus       @default(DRAFT)
  discountType        PromotionDiscountType @map("discount_type")
  discountValue       Int                   @map("discount_value")
  buyQuantity         Int?                  @map("buy_quantity")
  giftQuantity        Int?                  @map("gift_quantity")
  productId           String?               @map("product_id") @db.Uuid
  categoryId          String?               @map("category_id") @db.Uuid
  minQuantity         Int                   @default(1) @map("min_quantity")
  channels            SalesChannel[]
  branchMode          PromotionBranchMode   @default(ALL) @map("branch_mode")
  startsOn            DateTime              @map("starts_on") @db.Date
  endsOn              DateTime              @map("ends_on") @db.Date
  hourFrom            String                @map("hour_from")
  hourTo              String                @map("hour_to")
  budgetVnd           Int                   @map("budget_vnd")
  usageLimit          Int                   @map("usage_limit")
  usageScope          PromotionUsageScope   @default(CHAIN) @map("usage_scope")
  oncePerMember       Boolean               @default(false) @map("once_per_member")
  stackWithMemberTier Boolean               @default(false) @map("stack_with_member_tier")
  stacking            PromotionStacking     @default(EXCLUSIVE)
  priority            Int                   @default(1) @db.SmallInt
  createdById         String                @map("created_by") @db.Uuid
  updatedById         String?               @map("updated_by") @db.Uuid
  activatedAt         DateTime?             @map("activated_at") @db.Timestamptz(3)
  endedAt             DateTime?             @map("ended_at") @db.Timestamptz(3)
  lockVersion         Int                   @default(0) @map("lock_version")
  createdAt           DateTime              @default(now()) @map("created_at") @db.Timestamptz(3)
  updatedAt           DateTime              @updatedAt @map("updated_at") @db.Timestamptz(3)
  product             Product?              @relation(fields: [productId], references: [id], onDelete: Restrict)
  category            Category?             @relation(fields: [categoryId], references: [id], onDelete: Restrict)
  branches            PromotionBranch[]
  redemptions         OrderPromotion[]

  @@index([status, endsOn])
  @@map("promotions")
}

model PromotionBranch {
  promotionId String    @map("promotion_id") @db.Uuid
  branchId    String    @map("branch_id") @db.Uuid
  promotion   Promotion @relation(fields: [promotionId], references: [id], onDelete: Cascade)
  branch      Branch    @relation(fields: [branchId], references: [id], onDelete: Restrict)

  @@id([promotionId, branchId])
  @@map("promotion_branches")
}

model OrderPromotion {
  id                  String                @id @default(uuid()) @map("order_promotion_id") @db.Uuid
  orderId             String                @map("order_id") @db.Uuid
  promotionId         String                @map("promotion_id") @db.Uuid
  branchId            String                @map("branch_id") @db.Uuid
  businessDate        DateTime              @map("business_date") @db.Date
  customerId          String?               @map("customer_id") @db.Uuid
  code                String
  name                String
  discountType        PromotionDiscountType @map("discount_type")
  promotionVersion    Int                   @map("promotion_version")
  discountVnd         Int                   @map("discount_vnd")
  eligibleSubtotalVnd Int                   @map("eligible_subtotal_vnd")
  status              OrderPromotionStatus  @default(APPLIED)
  releasedAt          DateTime?             @map("released_at") @db.Timestamptz(3)
  createdAt           DateTime              @default(now()) @map("created_at") @db.Timestamptz(3)
  order               Order                 @relation(fields: [orderId], references: [id], onDelete: Restrict)
  promotion           Promotion             @relation(fields: [promotionId], references: [id], onDelete: Restrict)
  branch              Branch                @relation(fields: [branchId], references: [id], onDelete: Restrict)
  customer            Customer?             @relation(fields: [customerId], references: [id], onDelete: Restrict)

  @@unique([orderId, promotionId])
  @@index([promotionId, status])
  @@index([promotionId, branchId, status])
  @@index([promotionId, businessDate, status])
  @@index([promotionId, customerId, status])
  @@index([orderId])
  @@map("order_promotions")
}
```

Quan hệ ngược cần thêm: `Branch.promotionBranches`, `Branch.orderPromotions`, `Product.promotions`, `Category.promotions`, `Customer.orderPromotions`, `Order.promotions`.

## 5. Thay đổi bảng của OR

| Bảng | Thay đổi | Lý do |
|---|---|---|
| `orders` | Thêm `promotionDiscountVnd Int @default(0) @map("promotion_discount_vnd")` | BR-P14 |
| `orders` | Thay `orders_amounts_check`: thêm `promotion_discount_vnd` vào công thức tổng và vào điều kiện "tổng giảm ≤ tạm tính" (§6) | BR-P14 |
| `order_items` | Không thêm cột. `discount_vnd` từ nay = phần ưu đãi hạng + phần KM của dòng; `order_items_numbers_check` (`discount_vnd BETWEEN 0 AND line_total_vnd`) giữ nguyên | BR-P14 |

Đơn cũ có `promotion_discount_vnd = 0` nên không phải chuyển dữ liệu.

## 6. SQL bổ sung trong migration

Prisma không tạo được các ràng buộc sau; thêm tay vào migration.

```sql
ALTER TABLE promotions
  ADD CONSTRAINT promotions_code_format CHECK (code ~ '^[A-Z0-9-]{3,30}$'),
  ADD CONSTRAINT promotions_name_length CHECK (char_length(name) BETWEEN 1 AND 120),
  ADD CONSTRAINT promotions_description_length CHECK (char_length(description) <= 1000),
  ADD CONSTRAINT promotions_discount_value CHECK (
    (discount_type = 'PERCENT' AND discount_value BETWEEN 1 AND 100
       AND buy_quantity IS NULL AND gift_quantity IS NULL) OR
    (discount_type = 'FIXED' AND discount_value BETWEEN 1000 AND 10000000
       AND buy_quantity IS NULL AND gift_quantity IS NULL) OR
    (discount_type = 'BUY_X_GET_Y' AND discount_value = 0
       AND buy_quantity BETWEEN 1 AND 20 AND gift_quantity BETWEEN 1 AND 20)),
  ADD CONSTRAINT promotions_single_target CHECK (product_id IS NULL OR category_id IS NULL),
  ADD CONSTRAINT promotions_min_quantity CHECK (min_quantity BETWEEN 1 AND 99),
  ADD CONSTRAINT promotions_channels CHECK (cardinality(channels) BETWEEN 1 AND 3),
  ADD CONSTRAINT promotions_dates CHECK (starts_on <= ends_on),
  ADD CONSTRAINT promotions_hours CHECK (
    hour_from ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' AND
    hour_to ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' AND hour_from < hour_to),
  ADD CONSTRAINT promotions_budget CHECK (budget_vnd BETWEEN 1 AND 1000000000),
  ADD CONSTRAINT promotions_usage_limit CHECK (usage_limit BETWEEN 1 AND 1000000),
  ADD CONSTRAINT promotions_priority CHECK (priority BETWEEN 1 AND 5),
  ADD CONSTRAINT promotions_lock_version CHECK (lock_version >= 0);

ALTER TABLE order_promotions
  ADD CONSTRAINT order_promotions_discount CHECK (discount_vnd > 0),
  ADD CONSTRAINT order_promotions_eligible CHECK (eligible_subtotal_vnd >= 0),
  ADD CONSTRAINT order_promotions_released CHECK ((status = 'RELEASED') = (released_at IS NOT NULL));

-- orders: thay ràng buộc tiền của migration 202612040001_add_orders
ALTER TABLE orders DROP CONSTRAINT orders_amounts_check;
ALTER TABLE orders ADD CONSTRAINT orders_amounts_check CHECK (
  subtotal_vnd >= 0 AND member_discount_vnd >= 0 AND promotion_discount_vnd >= 0
  AND shipping_fee_vnd >= 0 AND total_vnd >= 0
  AND member_discount_vnd + promotion_discount_vnd <= subtotal_vnd
  AND total_vnd = GREATEST(0, subtotal_vnd - member_discount_vnd - promotion_discount_vnd + shipping_fee_vnd));
```

Cột `promotion_discount_vnd` do Prisma tạo (`@default(0)`), migration chỉ thay ràng buộc.

- So sánh `hour_from < hour_to` dạng chuỗi đúng vì cả hai luôn đủ `HH:mm`.
- Không có CHECK "kênh không trùng" vì SQL khó viết gọn; BE kiểm tra (zod) trước khi ghi.

## 7. Ghi chú truy vấn

- **Đếm lượt khi áp mã** (trong transaction tạo đơn): một truy vấn gộp cho mọi KM của request:
  `SELECT promotion_id, count(*), sum(discount_vnd), count(*) FILTER (WHERE branch_id = $b), count(*) FILTER (WHERE business_date = $d), bool_or(customer_id = $c) FROM order_promotions WHERE status = 'APPLIED' AND promotion_id = ANY($ids) GROUP BY promotion_id`.
- **Danh sách KM** (bảng nhỏ, cỡ vài chục đến vài trăm dòng): đọc hết KM thỏa bộ lọc lưu được trong SQL (kênh, chi nhánh, từ khóa), cộng số liệu dùng bằng một truy vấn `GROUP BY`, rồi tính `effectiveStatus` và lọc theo nó trong code. Phân trang sau khi lọc.
- **Trả lượt**: `UPDATE order_promotions SET status = 'RELEASED', released_at = $now WHERE order_id = $o AND status = 'APPLIED'`.
