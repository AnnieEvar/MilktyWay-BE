# Report (RP) — Mô hình dữ liệu

Thuộc [đặc tả Report](README.md). Đặt tên theo [03-naming-conventions](../../backend-standards/03-naming-conventions.md).

RP-1 **không có bảng tổng hợp** (D-R8): báo cáo bán hàng đọc thẳng từ bảng của OR, PM, CA, BR. Module chỉ thêm bảng **phiếu chi**, bảng đánh số phiếu, và một chỉ mục cho `orders`.

## 1. ERD

```mermaid
erDiagram
  branches ||--o{ expenses : "phiếu chi"
  branches ||--o{ expense_sequences : "đánh số"
  branches ||--o{ orders : "bán"
  orders ||--|{ order_items : "gồm"
  orders ||--o{ order_promotions : "dùng KM"
  promotions ||--o{ order_promotions : "lượt"
  products ||--o{ order_items : "món"
  categories ||--o{ products : "nhóm"
  cash_shifts |o--o{ orders : "trong ca"
  customers |o--o{ orders : "hội viên"
```

## 2. Enum

| Enum (tên SQL) | Giá trị | Ghi chú |
|---|---|---|
| `expense_category` | `RENT`, `PAYROLL`, `UTILITIES`, `MAINTENANCE`, `WASTE`, `SUPPLIES` | BR-R14. Nhãn FE: Mặt bằng, Lương, Điện nước, Bảo trì máy, Hủy cận date, Vật tư quầy |
| `expense_status` | `PENDING`, `APPROVED`, `REJECTED`, `VOIDED` | BR-R16. Nhãn FE: Chờ Duyệt, Đã Duyệt Chi, Từ Chối, Đã Hủy |

## 3. Bảng

### 3.1 `expenses`

| Cột | Kiểu | Null | Ghi chú |
|---|---|---|---|
| `expense_id` | uuid | | PK |
| `code` | text | | UNIQUE. `PC-CN01-0021` (BR-R15) |
| `branch_id` | uuid | | FK `branches`, `ON DELETE RESTRICT` |
| `category` | `expense_category` | | |
| `amount_vnd` | bigint | | 1.000–10.000.000.000 |
| `expense_date` | date | | Ngày VN của khoản chi; lãi/lỗ xếp theo ngày này |
| `description` | text | | 3–500 |
| `attachment_name` | text | ✓ | Tên file, ≤ 200 (D-R5) |
| `status` | `expense_status` | | Mặc định `PENDING` |
| `created_by` | uuid | | Người lập (không FK, như các module khác) |
| `reviewed_by` | uuid | ✓ | Người duyệt / từ chối |
| `reviewed_at` | timestamptz(3) | ✓ | |
| `review_note` | text | ✓ | Bắt buộc khi `REJECTED` |
| `voided_by` | uuid | ✓ | |
| `voided_at` | timestamptz(3) | ✓ | |
| `void_reason` | text | ✓ | Bắt buộc khi `VOIDED` |
| `lock_version` | int | | Mặc định 0 |
| `created_at`, `updated_at` | timestamptz(3) | | |

Index: `(branch_id, expense_date)`, `(status, created_at)`.

### 3.2 `expense_sequences`

Giống `order_sequences`: `branch_id` (PK, FK `branches`), `last_value int`. Lấy số bằng `INSERT … ON CONFLICT DO UPDATE … RETURNING` trong transaction tạo phiếu.

## 4. Prisma schema nháp

```prisma
enum ExpenseCategory {
  RENT
  PAYROLL
  UTILITIES
  MAINTENANCE
  WASTE
  SUPPLIES

  @@map("expense_category")
}

enum ExpenseStatus {
  PENDING
  APPROVED
  REJECTED
  VOIDED

  @@map("expense_status")
}

model Expense {
  id             String          @id @default(uuid()) @map("expense_id") @db.Uuid
  code           String          @unique
  branchId       String          @map("branch_id") @db.Uuid
  category       ExpenseCategory
  amountVnd      BigInt          @map("amount_vnd")
  expenseDate    DateTime        @map("expense_date") @db.Date
  description    String
  attachmentName String?         @map("attachment_name")
  status         ExpenseStatus   @default(PENDING)
  createdById    String          @map("created_by") @db.Uuid
  reviewedById   String?         @map("reviewed_by") @db.Uuid
  reviewedAt     DateTime?       @map("reviewed_at") @db.Timestamptz(3)
  reviewNote     String?         @map("review_note")
  voidedById     String?         @map("voided_by") @db.Uuid
  voidedAt       DateTime?       @map("voided_at") @db.Timestamptz(3)
  voidReason     String?         @map("void_reason")
  lockVersion    Int             @default(0) @map("lock_version")
  createdAt      DateTime        @default(now()) @map("created_at") @db.Timestamptz(3)
  updatedAt      DateTime        @updatedAt @map("updated_at") @db.Timestamptz(3)
  branch         Branch          @relation(fields: [branchId], references: [id], onDelete: Restrict)

  @@index([branchId, expenseDate])
  @@index([status, createdAt])
  @@map("expenses")
}

model ExpenseSequence {
  branchId  String @id @map("branch_id") @db.Uuid
  lastValue Int    @default(0) @map("last_value")
  branch    Branch @relation(fields: [branchId], references: [id], onDelete: Restrict)

  @@map("expense_sequences")
}
```

Quan hệ ngược: `Branch.expenses Expense[]`, `Branch.expenseSequence ExpenseSequence?`.

`amount_vnd` là `bigint` để tổng chi phí không tràn `int`. Repository đổi sang `Number`; giới hạn 10 tỷ mỗi phiếu nằm trong phạm vi an toàn.

## 5. SQL bổ sung trong migration

```sql
ALTER TABLE expenses
  ADD CONSTRAINT expenses_amount CHECK (amount_vnd BETWEEN 1000 AND 10000000000),
  ADD CONSTRAINT expenses_description_length CHECK (char_length(description) BETWEEN 3 AND 500),
  ADD CONSTRAINT expenses_attachment_length CHECK (attachment_name IS NULL OR char_length(attachment_name) <= 200),
  ADD CONSTRAINT expenses_review CHECK (
    (status = 'PENDING' AND reviewed_by IS NULL AND reviewed_at IS NULL)
    OR (status <> 'PENDING' AND reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL)),
  ADD CONSTRAINT expenses_rejected_note CHECK (status <> 'REJECTED' OR review_note IS NOT NULL),
  ADD CONSTRAINT expenses_void CHECK (
    (status = 'VOIDED') = (voided_by IS NOT NULL AND voided_at IS NOT NULL AND void_reason IS NOT NULL)),
  ADD CONSTRAINT expenses_lock_version CHECK (lock_version >= 0);
ALTER TABLE expense_sequences ADD CONSTRAINT expense_sequences_value CHECK (last_value >= 0);

-- Báo cáo bán hàng lọc đơn ghi nhận theo ngày kinh doanh (BR-R01).
CREATE INDEX orders_completed_business_date_idx
  ON orders (business_date, branch_id) WHERE status = 'COMPLETED';

-- Như các migration trước: dữ liệu nghiệp vụ chỉ đi qua Express.
DO $block$
DECLARE api_role text;
BEGIN
  FOREACH api_role IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = api_role) THEN
      EXECUTE format('REVOKE ALL ON TABLE expenses, expense_sequences FROM %I', api_role);
    END IF;
  END LOOP;
END $block$;
```

## 6. Cấu hình

| Biến | Mặc định | Giới hạn | Dùng cho |
|---|---|---|---|
| `REPORT_ESTIMATED_COGS_PERCENT` | 40 | 0–95 | Giá vốn ước tính (D-R4) |
| `REPORT_ESTIMATED_TAX_PERCENT` | 20 | 0–50 | Thuế ước tính (D-R4) |
| `REPORT_LOW_MARGIN_MONTHS` | 3 | 1–12 | Cờ `LOW_MARGIN` (BR-R13) |

## 7. Ghi chú truy vấn

Viết bằng `$queryRaw` có tham số (Prisma `groupBy` không nhóm theo biểu thức thời gian được). Tiền cộng bằng `sum(...)::bigint`, repository đổi sang `Number`.

**Đơn ghi nhận theo nhóm** (R2), ví dụ nhóm theo ngày:

```sql
SELECT o.business_date AS key,
       count(*)::int AS order_count,
       sum(o.subtotal_vnd)::bigint AS gross,
       sum(o.member_discount_vnd)::bigint AS member_discount,
       sum(o.promotion_discount_vnd)::bigint AS promotion_discount,
       sum(o.shipping_fee_vnd)::bigint AS shipping,
       sum(o.total_vnd)::bigint AS collected
FROM orders o
WHERE o.status = 'COMPLETED'
  AND o.business_date BETWEEN $from AND $to
  AND ($branchIds::uuid[] IS NULL OR o.branch_id = ANY($branchIds))
  AND ($channel::sales_channel IS NULL OR o.channel = $channel)
GROUP BY 1;
```

- `week`: `date_trunc('week', business_date)`; `month`: `date_trunc('month', …)`; `quarter`: `date_trunc('quarter', …)`.
- `hour`: `extract(hour FROM created_at AT TIME ZONE 'Asia/Ho_Chi_Minh')`.
- `splitBy=branch`: thêm `branch_id` vào `GROUP BY`.
- `branch`, `channel`, `shift`: nhóm theo cột tương ứng; `shift` thêm `JOIN cash_shifts`, `pos_terminals`.
- Số món, số ly: truy vấn riêng trên `order_items JOIN orders`, cùng điều kiện và cùng khóa nhóm.
- Đơn hủy: cùng truy vấn với `status = 'CANCELLED'`, nhóm thêm theo `cancel_reason`.
- Nhóm trống được điền 0 trong code (BR-R05), không dùng `generate_series`.

**Món** (R3): `order_items JOIN orders` `GROUP BY product_id` / `variant_id` / `products.category_id`; chạy hai lần (kỳ này, kỳ trước) để tính xu hướng.

**Khuyến mãi** (R4): `order_promotions op JOIN orders o` với `op.status = 'APPLIED'`, `GROUP BY op.promotion_id`: `count(*)`, `sum(op.discount_vnd)`, `sum(o.subtotal_vnd)`; đơn chưa kết thúc tính riêng `pendingUses`.

**Hội viên** (R5):
- `returningMemberOrders`: đơn ghi nhận trong kỳ của khách có `EXISTS` đơn ghi nhận với `business_date < from`.
- `retentionByWeek`: lấy cặp (khách, tuần có đơn) trong kỳ cùng ngày đơn ghi nhận đầu tiên của khách; khách "quay lại" ở tuần W khi ngày đầu tiên đó < thứ Hai của W.
- Hạng hiện tại: `sum(points)` của `loyalty_transactions` theo khách rồi qua hàm `tierForPoints` của OR (tính trong code).
- Chi nhánh mua nhiều nhất: `mode() WITHIN GROUP (ORDER BY branch_id)`.

**Lãi/lỗ** (R6): một truy vấn đơn ghi nhận nhóm theo `(branch_id, date_trunc('month', business_date))`, một truy vấn phiếu chi `APPROVED` nhóm theo `(branch_id, date_trunc('month', expense_date), category)`; ghép và tính trong domain.

**Xuất danh sách đơn**: dùng hàm dựng điều kiện lọc của `listOrders` (OR) để file khớp màn hình; đọc theo lô 1.000 dòng.
