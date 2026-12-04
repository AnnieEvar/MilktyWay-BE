# Order (OR) — Hướng dẫn kiểm thử

Thuộc [đặc tả Order](README.md). Có ba mức kiểm thử, từ nhanh nhất đến gần thực tế nhất.

## 1. Test tự động

Chạy trong thư mục gốc repo. Trên Windows, mở terminal ở `D:\OAD\MilktyTea-BE` (ổ đĩa viết hoa), vì Vitest lỗi nếu đường dẫn là `d:\…`.

| Lệnh | Kiểm tra gì | Cần DB? |
|---|---|---|
| `npm test` | Logic thuần: hạng và ưu đãi hội viên, phí giao, phân bổ ưu đãi theo dòng, tích điểm, máy trạng thái, quyền hủy, mã đơn, ngày giờ VN, hash idempotency; tài liệu OpenAPI hợp lệ và đủ 17 endpoint OR | Không |
| `npm run test:integration` | Toàn bộ API qua HTTP thật trên PostgreSQL tạm: tự tạo DB, chạy migration, nạp seed (2 lần để thử idempotent), chạy test rồi xóa DB | Không (tự tạo) |
| `npm run check` | Format, lint, typecheck, validate schema, hai bộ test trên, build | Không |

Bộ integration thỉnh thoảng bị crash native trên Windows (worker thoát với mã `3221226505`). Đây là lỗi môi trường, chạy lại là qua.

### Test nghiệm thu (AT) nằm ở đâu

Test API của OR dùng chi nhánh riêng `ORA`–`ORD` (tạo trong test), nhân viên riêng và đồng hồ giả, nên không đụng khóa món của seed và có thể tua thời gian để thử hạn tiếp nhận.

| AT | File test | Tên test (`describe`) |
|---|---|---|
| AT-OR-01 → 05 | `tests/integration/order.integration.test.ts` | "Q1 quote" |
| AT-OR-06 | `tests/unit/order-domain.test.ts` | ưu đãi GOLD/BRONZE |
| AT-OR-07, 10 → 13, 34, 35 | `order.integration.test.ts` | "C1 online orders", "S1 POS orders" |
| AT-OR-08, 09, 14 → 17 | `order.integration.test.ts` | "S1 POS orders" |
| AT-OR-18, 20 | `order.integration.test.ts` | "S4/S5 accept and reject" |
| AT-OR-19 | `order.integration.test.ts` | "BR-16 overdue sweep" |
| AT-OR-21 → 23, 32 | `order.integration.test.ts` | "S6/S8 kitchen and delivery" |
| AT-OR-24 → 27 | `order.integration.test.ts` | "S7 cancel" |
| AT-OR-28, 29 | `order.integration.test.ts` | "C4, S10–S12 customer cancel requests" |
| AT-OR-30, 31 | `order.integration.test.ts` | "C2/C3 the customer's own orders" |
| AT-OR-33 | `order.integration.test.ts` | "S3 order detail", "S2/S9 lists and counts" |
| Seed + ràng buộc SQL | `tests/integration/order-schema.integration.test.ts` | CHECK, trigger chỉ-thêm của lịch sử, chỉ mục duy nhất |

## 2. Thử thủ công trên DB dev (Supabase)

1. `.env` có `DATABASE_URL`, `DIRECT_URL`, `CORS_ORIGINS` (có `http://localhost:1800`), `OTP_PROVIDER=development` và 4 biến `ORDER_*` (để mặc định cũng được, xem `.env.example`).
2. Tạo bảng và dữ liệu demo (migration `202612040001_add_orders` + seed quầy, khách, điểm, 7 đơn mẫu ở CN01):
   ```bash
   npm run db:deploy
   npm run db:seed
   ```
3. Tạo một nhân viên POS và một quản lý cho CN01. Mật khẩu chỉ đặt qua biến môi trường, không ghi vào file:
   ```powershell
   $env:STAFF_PASSWORD = "<mật khẩu ≥ 12 ký tự>"
   $env:STAFF_EMAIL="pos.cn01@milktyway.local"; $env:STAFF_ROLE="POS_STAFF"; $env:STAFF_NAME="POS CN01"; $env:STAFF_CODE="POS01"; $env:STAFF_BRANCH_CODE="CN01"; npm run provision:staff
   $env:STAFF_EMAIL="ql.cn01@milktyway.local"; $env:STAFF_ROLE="BRANCH_MANAGER"; $env:STAFF_NAME="QL CN01"; $env:STAFF_CODE="QL01"; $env:STAFF_BRANCH_CODE="CN01"; npm run provision:staff
   ```
4. `npm run dev`, rồi chọn một trong hai cách:
   - mở [order.http](order.http) trong VS Code (extension **REST Client**), sửa `@password` thành mật khẩu ở bước 3 (đừng commit), bấm **Send Request** theo thứ tự 1 → 24;
   - hoặc mở Scalar ở `http://localhost:3000/docs`, nhóm **OR - Orders**.

Kết quả mong đợi ở các bước chính của `order.http`:

| Bước | Mong đợi |
|---|---|
| 3 | `shippingFeeVnd` 15000 nếu `subtotalVnd` < 150000, ngược lại 0; `member: null` |
| 4 | `201`, `status: "PENDING_CONFIRMATION"`, `confirmDueAt` sau `createdAt` 5 phút. Gửi lại đúng request đó (cùng key) → `200` cùng đơn |
| 8 | `CONFIRMED`. Nếu quá 5 phút → `409 OR_CONFIRMATION_EXPIRED`; khoảng 30 giây sau đơn tự `CANCELLED` với `CONFIRMATION_TIMEOUT` |
| 14 | `member.tier: "SILVER"`, `memberDiscountVnd` 5000 |
| 15 | `201`, `CONFIRMED`, `PAID`, `payments[0].changeVnd` = 200000 − tổng |
| 16 | `CANCELLED`, `paymentStatus: "VOIDED"`, `payments[0].status: "VOIDED"` |
| 18 | Lấy `code` trong file `.data/otp/<challengeId>.json` |
| 19 | Có đơn ở bước 4 (giao tới 0900000002) và các đơn seed của khách này |
| 21 | `201`, `cancelRequest.status: "PENDING"`, `canRequestCancel: false` |
| 23 | Đơn `CANCELLED`, `cancelReason: "CUSTOMER_REQUEST"` |

Kiểm tra nhật ký và lịch sử trong Supabase SQL editor:

```sql
select action, reason, created_at from audit_logs order by created_at desc limit 10;
select o.code, e.from_status, e.to_status, e.actor_type, e.reason, e.created_at
from order_status_events e join orders o using (order_id)
order by e.created_at desc limit 20;
```

## 3. Kiểm tra cùng FE

| Màn hình | Endpoint | Cách kiểm |
|---|---|---|
| Customer: giỏ hàng, thanh toán | Q1, C1 | Đổi chi nhánh, đăng nhập/đăng xuất: phí giao và ưu đãi đổi theo. Bấm "Đặt hàng" hai lần nhanh (cùng `Idempotency-Key`) chỉ ra một đơn. Đổi giá ở QLY giữa chừng → `409 OR_TOTAL_CHANGED`, FE hiện giá mới từ `details.quote` |
| Customer: đơn của tôi | C2, C3, C4 | Ba tab ACTIVE/COMPLETED/CANCELLED; chi tiết có timeline; nút "Yêu cầu hủy" theo `canRequestCancel`; poll C3 mỗi 30 giây |
| QLY: POS | Q1, S1 | Chưa mở ca → `OR_SHIFT_NOT_OPEN`; nhập SĐT hội viên → hiện hạng và ưu đãi; tiền mặt thiếu → `OR_PAYMENT_INSUFFICIENT` |
| QLY: đơn online chờ nhận | S9, S2, S4, S5 | Badge poll S9 mỗi 15 giây; nhận hoặc từ chối (bắt buộc ghi chú); để quá 5 phút thì đơn tự hủy |
| QLY: KDS | S8, S6 | Bắt đầu → xong → giao/bàn giao; hai máy cùng bấm thì máy sau nhận `409 OR_STATUS_CHANGED` và tải lại |
| QLY: hủy đơn, yêu cầu hủy | S7, S10–S12 | POS hủy đơn đang pha → 403; quản lý hủy được. Đóng ca rồi hủy đơn đã thu → `OR_REFUND_REQUIRED` |
| QLY: danh sách đơn | S2, S3 | Lọc theo trạng thái/kênh/ngày, tìm theo mã đơn hoặc SĐT; mở chi tiết bằng mã đơn |
