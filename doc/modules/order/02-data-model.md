# Order (OR) — Mô hình dữ liệu

Thuộc [đặc tả Order](README.md). Đặt tên theo [03-naming-conventions](../../backend-standards/03-naming-conventions.md): model Prisma số ít PascalCase, field camelCase, bảng SQL số nhiều snake_case, khóa chính vật lý dạng `order_id`.

## 1. ERD

```mermaid
erDiagram
  branches ||--o{ orders : "nhận"
  customers |o--o{ orders : "đặt"
  pos_terminals |o--o{ orders : "lập tại"
  cash_shifts |o--o{ orders : "trong ca"
  orders ||--|{ order_items : "gồm"
  product_variants ||--o{ order_items : "bán"
  products ||--o{ order_items : "bán"
  order_items ||--o{ order_item_options : "tùy chọn"
  option_values ||--o{ order_item_options : "đã chọn"
  orders ||--|{ order_status_events : "lịch sử"
  orders ||--o{ order_cancel_requests : "yêu cầu hủy"
  orders ||--o{ payments : "thanh toán"
  cash_shifts |o--o{ payments : "thu trong ca"
  branches ||--o{ order_sequences : "đánh số"
  customers ||--o{ loyalty_transactions : "sổ điểm"
  orders |o--o{ loyalty_transactions : "phát sinh"
```

**Bảng thuộc module khác, tạo sớm với số cột tối thiểu:**
- `payments` thuộc module **PA**;
- `loyalty_transactions` thuộc module **PM**.

**Cột người thao tác không có khóa ngoại tới `users`.** Các cột `created_by`, `actor_id`, `reviewed_by`, `voided_by` chỉ lưu UUID, giống cách CA làm, để OR không phải thêm quan hệ ngược vào model `User` của module auth.

**Khóa ngoại tới catalog** (`variant_id`, `product_id`, `option_value_id`) dùng `ON DELETE RESTRICT`. CA chỉ cho xóa món `DRAFT`, mà món `DRAFT` thì không bán được, nên không bao giờ vướng.

## 2. Enum

| Enum (tên SQL) | Giá trị | Ghi chú |
|---|---|---|
| `sales_channel` (đã có ở CA) | `COUNTER`, `TAKEAWAY`, `ONLINE` | Dùng lại |
| `order_status` | `AWAITING_PAYMENT`, `PENDING_CONFIRMATION`, `CONFIRMED`, `PREPARING`, `READY`, `DELIVERING`, `COMPLETED`, `CANCELLED` | 01 §4 |
| `order_cancel_reason` | `CUSTOMER_REQUEST`, `STORE_REJECTED`, `STORE_CANCELLED`, `OUT_OF_STOCK`, `DELIVERY_FAILED`, `PAYMENT_EXPIRED`, `CONFIRMATION_TIMEOUT` | |
| `payment_method` | `CASH`, `CARD`, `BANK_TRANSFER`, `MOMO`, `COD` | Quầy: `CASH`/`CARD`/`BANK_TRANSFER`. Online: `COD` (OR-1), `MOMO`/`BANK_TRANSFER` (OR-2) |
| `order_payment_status` | `UNPAID`, `PAID`, `VOIDED`, `PARTIALLY_REFUNDED`, `REFUNDED` | Tóm tắt trên đơn. Hai giá trị cuối do PA ghi |
| `payment_status` | `PENDING`, `SUCCEEDED`, `FAILED`, `CANCELLED`, `VOIDED` | Trạng thái từng khoản. `PENDING`/`FAILED`/`CANCELLED` dùng cho phiên QR (OR-2) |
| `order_actor_type` | `STAFF`, `CUSTOMER`, `SYSTEM` | |
| `cancel_request_status` | `PENDING`, `APPROVED`, `REJECTED` | |
| `member_tier` | `BRONZE`, `SILVER`, `GOLD`, `VIP` | Nhãn UI: Thành viên, Bạc, Vàng, VIP |
| `loyalty_transaction_type` | `EARN`, `REVOKE`, `REDEEM`, `ADJUST` | OR-1 chỉ ghi `EARN` |

## 3. Bảng

### 3.1 `orders`

| Cột | Kiểu | Null | Ghi chú |
|---|---|---|---|
| `order_id` | uuid | | PK |
| `code` | text | | UNIQUE. `CN01-261204-0012` (BR-19) |
| `queue_number` | int | | Số gọi món, > 0 |
| `business_date` | date | | Ngày theo giờ VN lúc tạo |
| `branch_id` | uuid | | FK `branches` |
| `channel` | `sales_channel` | | |
| `status` | `order_status` | | |
| `cancel_reason` | `order_cancel_reason` | ✓ | Có khi và chỉ khi `CANCELLED` |
| `cancel_note` | text | ✓ | |
| `payment_method` | `payment_method` | | |
| `payment_status` | `order_payment_status` | | |
| `customer_id` | uuid | ✓ | FK `customers`. Tại quầy: hội viên tìm theo SĐT; online: khách đang đăng nhập |
| `customer_name` | text | ✓ | Tên hiển thị trên bill (tại quầy) |
| `customer_phone` | text | ✓ | SĐT khách đưa tại quầy, đã chuẩn hóa |
| `member_tier` | `member_tier` | ✓ | Hạng chụp lại lúc đặt |
| `recipient_name` | text | ✓ | Chỉ `ONLINE` |
| `recipient_phone` | text | ✓ | Chỉ `ONLINE`, đã chuẩn hóa |
| `delivery_address` | text | ✓ | Chỉ `ONLINE` |
| `note` | text | | Mặc định `''`; ghi chú đơn / ghi chú giao hàng, ≤ 300 |
| `subtotal_vnd` | int | | |
| `member_discount_vnd` | int | | Mặc định 0 |
| `shipping_fee_vnd` | int | | Mặc định 0 |
| `total_vnd` | int | | |
| `terminal_id` | uuid | ✓ | FK `pos_terminals`. Bắt buộc với quầy/mang đi |
| `shift_id` | uuid | ✓ | FK `cash_shifts`. Ca lúc tạo đơn tại quầy |
| `created_by` | uuid | ✓ | Nhân viên tạo (quầy/mang đi) |
| `idempotency_key` | text | | UNIQUE |
| `request_hash` | text | | SHA-256 của nội dung request đã chuẩn hóa |
| `confirm_due_at` | timestamptz | ✓ | Có khi `PENDING_CONFIRMATION` |
| `payment_due_at` | timestamptz | ✓ | Có khi `AWAITING_PAYMENT` (OR-2) |
| `confirmed_at`, `ready_at`, `completed_at`, `cancelled_at` | timestamptz | ✓ | Mốc thời gian chính, dùng cho KDS và báo cáo |
| `lock_version` | int | | Mặc định 0, tăng mỗi lần cập nhật |
| `created_at`, `updated_at` | timestamptz | | |

### 3.2 `order_items`

| Cột | Kiểu | Null | Ghi chú |
|---|---|---|---|
| `order_item_id` | uuid | | PK |
| `order_id` | uuid | | FK `orders` (cascade) |
| `line_no` | int | | 1, 2, … theo thứ tự gửi lên; UNIQUE (`order_id`, `line_no`) |
| `variant_id` | uuid | | FK `product_variants` |
| `product_id` | uuid | | FK `products` |
| `product_code`, `product_name`, `sku` | text | | Snapshot từ CA |
| `product_type` | `product_type` (CA) | | |
| `size_code` | `size_code` (CA) | | |
| `quantity` | int | | 1–99 |
| `base_price_vnd` | int | | Giá size lúc đặt |
| `unit_price_vnd` | int | | Giá size + tùy chọn |
| `line_total_vnd` | int | | `unit_price_vnd × quantity` |
| `discount_vnd` | int | | Phần ưu đãi phân bổ cho cả dòng (BR-07) |
| `note` | text | | Ghi chú pha chế, ≤ 200, mặc định `''` |
| `combo_items` | jsonb | | Snapshot thành phần combo `[{variantId, sku, productName, quantity}]`, mặc định `[]` |

### 3.3 `order_item_options`

| Cột | Kiểu | Ghi chú |
|---|---|---|
| `order_item_option_id` | uuid | PK |
| `order_item_id` | uuid | FK `order_items` (cascade) |
| `option_value_id` | uuid | FK `option_values` |
| `option_group_code`, `code`, `name` | text | Snapshot, ví dụ `SUGAR`, `50`, `50%` |
| `quantity` | int | Số phần, ≥ 1 |
| `unit_price_vnd` | int | Giá một phần lúc đặt (đường/đá = 0) |
| `is_default_applied` | boolean | BE tự áp mặc định |
| `sort_order` | int | Thứ tự hiển thị theo nhóm rồi giá trị |

### 3.4 `order_status_events`

| Cột | Kiểu | Null | Ghi chú |
|---|---|---|---|
| `order_status_event_id` | uuid | | PK |
| `order_id` | uuid | | FK `orders` |
| `from_status` | `order_status` | ✓ | Null ở sự kiện tạo đơn |
| `to_status` | `order_status` | | |
| `actor_type` | `order_actor_type` | | |
| `actor_id` | uuid | ✓ | userId hoặc customerId; null với `SYSTEM` và khách vãng lai |
| `reason` | text | ✓ | Mã lý do (ví dụ `STORE_REJECTED`) hoặc tên hành động |
| `note` | text | | Mặc định `''` |
| `created_at` | timestamptz | | |

Chỉ thêm, không sửa, không xóa.

### 3.5 `order_cancel_requests`

| Cột | Kiểu | Null | Ghi chú |
|---|---|---|---|
| `cancel_request_id` | uuid | | PK |
| `order_id` | uuid | | FK `orders` |
| `customer_id` | uuid | | FK `customers`, người gửi |
| `reason` | text | | 10–500 ký tự |
| `status` | `cancel_request_status` | | |
| `created_at` | timestamptz | | |
| `reviewed_by` | uuid | ✓ | Nhân viên xử lý; null khi hệ thống tự từ chối |
| `reviewed_at` | timestamptz | ✓ | |
| `review_note` | text | ✓ | Bắt buộc khi `REJECTED` |

Tối đa một yêu cầu `PENDING` mỗi đơn (partial unique index).

### 3.6 `order_sequences`

| Cột | Kiểu | Ghi chú |
|---|---|---|
| `branch_id` | uuid | PK, FK `branches` |
| `business_date` | date | PK |
| `last_value` | int | Tăng bằng `INSERT … ON CONFLICT DO UPDATE SET last_value = last_value + 1 RETURNING last_value` |

### 3.7 `payments` (module PA, tối thiểu)

| Cột | Kiểu | Null | Ghi chú |
|---|---|---|---|
| `payment_id` | uuid | | PK |
| `order_id` | uuid | | FK `orders` |
| `method` | `payment_method` | | |
| `status` | `payment_status` | | |
| `amount_vnd` | int | | > 0 |
| `tendered_vnd` | int | ✓ | Tiền khách đưa (`CASH`) |
| `change_vnd` | int | ✓ | Tiền thối (`CASH`) |
| `shift_id` | uuid | ✓ | FK `cash_shifts`; ca nhận tiền |
| `provider_ref` | text | ✓ | Mã giao dịch phía cổng (OR-2); UNIQUE khi khác null |
| `expires_at` | timestamptz | ✓ | Hạn phiên QR (OR-2) |
| `failure_reason` | text | ✓ | |
| `created_by` | uuid | ✓ | Nhân viên ghi nhận |
| `created_at` | timestamptz | | |
| `completed_at` | timestamptz | ✓ | Lúc `SUCCEEDED` |
| `voided_at` | timestamptz | ✓ | |
| `voided_by` | uuid | ✓ | |

### 3.8 `loyalty_transactions` (module PM, tối thiểu)

| Cột | Kiểu | Null | Ghi chú |
|---|---|---|---|
| `loyalty_transaction_id` | uuid | | PK |
| `customer_id` | uuid | | FK `customers` |
| `order_id` | uuid | ✓ | FK `orders` |
| `type` | `loyalty_transaction_type` | | |
| `points` | int | | Dương khi cộng, âm khi trừ; khác 0 |
| `note` | text | | Mặc định `''` |
| `created_at` | timestamptz | | |

Số dư điểm = `SUM(points)` theo khách. UNIQUE (`order_id`, `type`) khi `order_id` khác null, để không cộng điểm hai lần cho một đơn.

## 4. Prisma schema nháp

Thêm vào `prisma/schema.prisma`. Quan hệ ngược cần thêm vào model đã có:
- `Branch`: `orders`, `orderSequences`;
- `Customer`: `orders`, `cancelRequests`, `loyaltyTransactions`;
- `PosTerminal`: `orders`;
- `CashShift`: `orders`, `payments`;
- `Product`, `ProductVariant`: `orderItems`;
- `OptionValue`: `orderItemOptions`.

```prisma
enum OrderStatus {
  AWAITING_PAYMENT
  PENDING_CONFIRMATION
  CONFIRMED
  PREPARING
  READY
  DELIVERING
  COMPLETED
  CANCELLED

  @@map("order_status")
}

enum OrderCancelReason {
  CUSTOMER_REQUEST
  STORE_REJECTED
  STORE_CANCELLED
  OUT_OF_STOCK
  DELIVERY_FAILED
  PAYMENT_EXPIRED
  CONFIRMATION_TIMEOUT

  @@map("order_cancel_reason")
}

enum PaymentMethod {
  CASH
  CARD
  BANK_TRANSFER
  MOMO
  COD

  @@map("payment_method")
}

enum OrderPaymentStatus {
  UNPAID
  PAID
  VOIDED
  PARTIALLY_REFUNDED
  REFUNDED

  @@map("order_payment_status")
}

enum PaymentStatus {
  PENDING
  SUCCEEDED
  FAILED
  CANCELLED
  VOIDED

  @@map("payment_status")
}

enum OrderActorType {
  STAFF
  CUSTOMER
  SYSTEM

  @@map("order_actor_type")
}

enum CancelRequestStatus {
  PENDING
  APPROVED
  REJECTED

  @@map("cancel_request_status")
}

enum MemberTier {
  BRONZE
  SILVER
  GOLD
  VIP

  @@map("member_tier")
}

enum LoyaltyTransactionType {
  EARN
  REVOKE
  REDEEM
  ADJUST

  @@map("loyalty_transaction_type")
}

model Order {
  id                String              @id @default(uuid()) @map("order_id") @db.Uuid
  code              String              @unique
  queueNumber       Int                 @map("queue_number")
  businessDate      DateTime            @map("business_date") @db.Date
  branchId          String              @map("branch_id") @db.Uuid
  channel           SalesChannel
  status            OrderStatus
  cancelReason      OrderCancelReason?  @map("cancel_reason")
  cancelNote        String?             @map("cancel_note")
  paymentMethod     PaymentMethod       @map("payment_method")
  paymentStatus     OrderPaymentStatus  @map("payment_status")
  customerId        String?             @map("customer_id") @db.Uuid
  customerName      String?             @map("customer_name")
  customerPhone     String?             @map("customer_phone")
  memberTier        MemberTier?         @map("member_tier")
  recipientName     String?             @map("recipient_name")
  recipientPhone    String?             @map("recipient_phone")
  deliveryAddress   String?             @map("delivery_address")
  note              String              @default("")
  subtotalVnd       Int                 @map("subtotal_vnd")
  memberDiscountVnd Int                 @default(0) @map("member_discount_vnd")
  shippingFeeVnd    Int                 @default(0) @map("shipping_fee_vnd")
  totalVnd          Int                 @map("total_vnd")
  terminalId        String?             @map("terminal_id") @db.Uuid
  shiftId           String?             @map("shift_id") @db.Uuid
  createdById       String?             @map("created_by") @db.Uuid
  idempotencyKey    String              @unique @map("idempotency_key")
  requestHash       String              @map("request_hash")
  confirmDueAt      DateTime?           @map("confirm_due_at") @db.Timestamptz(3)
  paymentDueAt      DateTime?           @map("payment_due_at") @db.Timestamptz(3)
  confirmedAt       DateTime?           @map("confirmed_at") @db.Timestamptz(3)
  readyAt           DateTime?           @map("ready_at") @db.Timestamptz(3)
  completedAt       DateTime?           @map("completed_at") @db.Timestamptz(3)
  cancelledAt       DateTime?           @map("cancelled_at") @db.Timestamptz(3)
  lockVersion       Int                 @default(0) @map("lock_version")
  createdAt         DateTime            @default(now()) @map("created_at") @db.Timestamptz(3)
  updatedAt         DateTime            @updatedAt @map("updated_at") @db.Timestamptz(3)
  branch            Branch              @relation(fields: [branchId], references: [id])
  customer          Customer?           @relation(fields: [customerId], references: [id])
  terminal          PosTerminal?        @relation(fields: [terminalId], references: [id])
  shift             CashShift?          @relation(fields: [shiftId], references: [id])
  items             OrderItem[]
  events            OrderStatusEvent[]
  cancelRequests    OrderCancelRequest[]
  payments          Payment[]
  loyaltyTransactions LoyaltyTransaction[]

  @@index([branchId, status, createdAt])
  @@index([customerId, createdAt])
  @@index([recipientPhone, createdAt])
  @@index([customerPhone, createdAt])
  @@map("orders")
}

model OrderItem {
  id           String            @id @default(uuid()) @map("order_item_id") @db.Uuid
  orderId      String            @map("order_id") @db.Uuid
  lineNo       Int               @map("line_no")
  variantId    String            @map("variant_id") @db.Uuid
  productId    String            @map("product_id") @db.Uuid
  productCode  String            @map("product_code")
  productName  String            @map("product_name")
  productType  ProductType       @map("product_type")
  sku          String
  sizeCode     SizeCode          @map("size_code")
  quantity     Int
  basePriceVnd Int               @map("base_price_vnd")
  unitPriceVnd Int               @map("unit_price_vnd")
  lineTotalVnd Int               @map("line_total_vnd")
  discountVnd  Int               @default(0) @map("discount_vnd")
  note         String            @default("")
  comboItems   Json              @default("[]") @map("combo_items")
  order        Order             @relation(fields: [orderId], references: [id], onDelete: Cascade)
  variant      ProductVariant    @relation(fields: [variantId], references: [id])
  product      Product           @relation(fields: [productId], references: [id])
  options      OrderItemOption[]

  @@unique([orderId, lineNo])
  @@map("order_items")
}

model OrderItemOption {
  id               String      @id @default(uuid()) @map("order_item_option_id") @db.Uuid
  orderItemId      String      @map("order_item_id") @db.Uuid
  optionValueId    String      @map("option_value_id") @db.Uuid
  optionGroupCode  String      @map("option_group_code")
  code             String
  name             String
  quantity         Int
  unitPriceVnd     Int         @map("unit_price_vnd")
  isDefaultApplied Boolean     @default(false) @map("is_default_applied")
  sortOrder        Int         @default(0) @map("sort_order")
  item             OrderItem   @relation(fields: [orderItemId], references: [id], onDelete: Cascade)
  value            OptionValue @relation(fields: [optionValueId], references: [id])

  @@map("order_item_options")
}

model OrderStatusEvent {
  id         String         @id @default(uuid()) @map("order_status_event_id") @db.Uuid
  orderId    String         @map("order_id") @db.Uuid
  fromStatus OrderStatus?   @map("from_status")
  toStatus   OrderStatus    @map("to_status")
  actorType  OrderActorType @map("actor_type")
  actorId    String?        @map("actor_id") @db.Uuid
  reason     String?
  note       String         @default("")
  createdAt  DateTime       @default(now()) @map("created_at") @db.Timestamptz(3)
  order      Order          @relation(fields: [orderId], references: [id])

  @@index([orderId, createdAt])
  @@map("order_status_events")
}

model OrderCancelRequest {
  id          String              @id @default(uuid()) @map("cancel_request_id") @db.Uuid
  orderId     String              @map("order_id") @db.Uuid
  customerId  String              @map("customer_id") @db.Uuid
  reason      String
  status      CancelRequestStatus @default(PENDING)
  createdAt   DateTime            @default(now()) @map("created_at") @db.Timestamptz(3)
  reviewedById String?            @map("reviewed_by") @db.Uuid
  reviewedAt  DateTime?           @map("reviewed_at") @db.Timestamptz(3)
  reviewNote  String?             @map("review_note")
  order       Order               @relation(fields: [orderId], references: [id])
  customer    Customer            @relation(fields: [customerId], references: [id])

  @@index([orderId, createdAt])
  @@index([status, createdAt])
  @@map("order_cancel_requests")
}

model OrderSequence {
  branchId     String   @map("branch_id") @db.Uuid
  businessDate DateTime @map("business_date") @db.Date
  lastValue    Int      @map("last_value")
  branch       Branch   @relation(fields: [branchId], references: [id])

  @@id([branchId, businessDate])
  @@map("order_sequences")
}

// Owned by the payment module (PA); created early with minimal columns.
model Payment {
  id            String        @id @default(uuid()) @map("payment_id") @db.Uuid
  orderId       String        @map("order_id") @db.Uuid
  method        PaymentMethod
  status        PaymentStatus
  amountVnd     Int           @map("amount_vnd")
  tenderedVnd   Int?          @map("tendered_vnd")
  changeVnd     Int?          @map("change_vnd")
  shiftId       String?       @map("shift_id") @db.Uuid
  providerRef   String?       @unique @map("provider_ref")
  expiresAt     DateTime?     @map("expires_at") @db.Timestamptz(3)
  failureReason String?       @map("failure_reason")
  createdById   String?       @map("created_by") @db.Uuid
  createdAt     DateTime      @default(now()) @map("created_at") @db.Timestamptz(3)
  completedAt   DateTime?     @map("completed_at") @db.Timestamptz(3)
  voidedAt      DateTime?     @map("voided_at") @db.Timestamptz(3)
  voidedById    String?       @map("voided_by") @db.Uuid
  order         Order         @relation(fields: [orderId], references: [id])
  shift         CashShift?    @relation(fields: [shiftId], references: [id])

  @@index([orderId])
  @@index([shiftId, status])
  @@map("payments")
}

// Owned by the promotion/loyalty module (PM); created early with minimal columns.
model LoyaltyTransaction {
  id         String                 @id @default(uuid()) @map("loyalty_transaction_id") @db.Uuid
  customerId String                 @map("customer_id") @db.Uuid
  orderId    String?                @map("order_id") @db.Uuid
  type       LoyaltyTransactionType
  points     Int
  note       String                 @default("")
  createdAt  DateTime               @default(now()) @map("created_at") @db.Timestamptz(3)
  customer   Customer               @relation(fields: [customerId], references: [id])
  order      Order?                 @relation(fields: [orderId], references: [id])

  @@index([customerId, createdAt])
  @@map("loyalty_transactions")
}
```

## 5. SQL bổ sung trong migration

Prisma không sinh được các ràng buộc dưới đây; thêm tay vào cuối migration, giống cách CA làm.

```sql
-- Tiền và số lượng
ALTER TABLE orders ADD CONSTRAINT orders_amounts_check CHECK (
  subtotal_vnd >= 0 AND member_discount_vnd >= 0 AND shipping_fee_vnd >= 0 AND total_vnd >= 0
  AND member_discount_vnd <= subtotal_vnd
  AND total_vnd = GREATEST(0, subtotal_vnd - member_discount_vnd + shipping_fee_vnd));
ALTER TABLE orders ADD CONSTRAINT orders_queue_number_check CHECK (queue_number > 0);

-- Kênh quyết định cột nào bắt buộc
ALTER TABLE orders ADD CONSTRAINT orders_channel_check CHECK (
  (channel = 'ONLINE'
     AND recipient_name IS NOT NULL AND recipient_phone IS NOT NULL AND delivery_address IS NOT NULL
     AND terminal_id IS NULL AND shift_id IS NULL AND created_by IS NULL)
  OR (channel IN ('COUNTER', 'TAKEAWAY')
     AND terminal_id IS NOT NULL AND shift_id IS NOT NULL AND created_by IS NOT NULL
     AND recipient_name IS NULL AND recipient_phone IS NULL AND delivery_address IS NULL
     AND shipping_fee_vnd = 0));
ALTER TABLE orders ADD CONSTRAINT orders_phone_check CHECK (
  (recipient_phone IS NULL OR recipient_phone ~ '^0[0-9]{9}$')
  AND (customer_phone IS NULL OR customer_phone ~ '^0[0-9]{9}$'));

-- Lý do hủy đi kèm trạng thái hủy
ALTER TABLE orders ADD CONSTRAINT orders_cancel_check CHECK (
  (status = 'CANCELLED') = (cancel_reason IS NOT NULL AND cancelled_at IS NOT NULL));

-- Quét đơn quá hạn
CREATE INDEX orders_confirm_due_idx ON orders (confirm_due_at) WHERE status = 'PENDING_CONFIRMATION';
CREATE INDEX orders_payment_due_idx ON orders (payment_due_at) WHERE status = 'AWAITING_PAYMENT';

-- Dòng đơn
ALTER TABLE order_items ADD CONSTRAINT order_items_numbers_check CHECK (
  line_no >= 1 AND quantity BETWEEN 1 AND 99
  AND base_price_vnd >= 0 AND unit_price_vnd >= base_price_vnd
  AND line_total_vnd = unit_price_vnd * quantity
  AND discount_vnd BETWEEN 0 AND line_total_vnd);
ALTER TABLE order_item_options ADD CONSTRAINT order_item_options_numbers_check CHECK (
  quantity >= 1 AND unit_price_vnd >= 0);

-- Yêu cầu hủy: tối đa một yêu cầu đang chờ cho mỗi đơn
CREATE UNIQUE INDEX order_cancel_requests_one_pending_key
  ON order_cancel_requests (order_id) WHERE status = 'PENDING';
ALTER TABLE order_cancel_requests ADD CONSTRAINT order_cancel_requests_review_check CHECK (
  status <> 'REJECTED' OR review_note IS NOT NULL);

-- Sổ đánh số
ALTER TABLE order_sequences ADD CONSTRAINT order_sequences_value_check CHECK (last_value > 0);

-- Thanh toán
ALTER TABLE payments ADD CONSTRAINT payments_amount_check CHECK (
  amount_vnd > 0
  AND (tendered_vnd IS NULL OR tendered_vnd >= amount_vnd)
  AND (change_vnd IS NULL OR change_vnd = tendered_vnd - amount_vnd));
ALTER TABLE payments ADD CONSTRAINT payments_void_check CHECK (
  (status = 'VOIDED') = (voided_at IS NOT NULL));

-- Điểm: một đơn chỉ phát sinh một giao dịch mỗi loại
CREATE UNIQUE INDEX loyalty_transactions_order_type_key
  ON loyalty_transactions (order_id, type) WHERE order_id IS NOT NULL;
ALTER TABLE loyalty_transactions ADD CONSTRAINT loyalty_transactions_points_check CHECK (points <> 0);

-- Lịch sử trạng thái chỉ được thêm, với mọi role kết nối
CREATE FUNCTION order_status_events_append_only() RETURNS trigger LANGUAGE plpgsql AS $fn$
BEGIN
  RAISE EXCEPTION 'order_status_events is append-only';
END $fn$;
CREATE TRIGGER order_status_events_append_only
  BEFORE UPDATE OR DELETE ON order_status_events
  FOR EACH ROW EXECUTE FUNCTION order_status_events_append_only();
```

Dùng trigger thay cho `REVOKE`, vì tên role runtime khác nhau giữa Supabase và DB test. Cuối migration còn có khối `REVOKE ALL … FROM anon, authenticated, service_role` giống các migration AU/BR/CA: dữ liệu nghiệp vụ chỉ đi qua Express.

## 6. Ghi chú truy vấn

- **"Đơn của tôi":** `WHERE customer_id = :id OR recipient_phone = :phone`. Có 2 index riêng, Postgres sẽ dùng BitmapOr.
- **Hàng đợi KDS:** `WHERE branch_id = :b AND status IN ('CONFIRMED','PREPARING','READY') ORDER BY confirmed_at`. Dùng index `(branch_id, status, created_at)`; số dòng mỗi chi nhánh nhỏ.
- **Đếm đơn chờ (BR-03):** `COUNT(*) WHERE branch_id = :b AND status = 'PENDING_CONFIRMATION'`. Chạy trong transaction Serializable cùng lúc tạo đơn, để hai đơn đặt cùng lúc không vượt giới hạn.
- **Số dư điểm:** `SUM(points) WHERE customer_id = :id`. Ít dòng mỗi khách; PM có thể thêm bảng số dư sau.
