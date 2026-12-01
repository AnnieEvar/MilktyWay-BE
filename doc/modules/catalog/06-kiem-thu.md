# Catalog (CA) — Hướng dẫn kiểm thử

Thuộc [đặc tả Catalog](README.md). Có ba mức kiểm thử, từ nhanh nhất đến gần thực tế nhất.

## 1. Test tự động

Chạy trong thư mục gốc repo. Trên Windows, mở terminal ở `D:\OAD\MilktyTea-BE` (ổ đĩa viết hoa), vì Vitest lỗi nếu đường dẫn là `d:\…`.

| Lệnh | Kiểm tra gì | Cần DB? |
|---|---|---|
| `npm test` | Logic thuần: giá hiệu lực, lựa chọn, tính giá dòng, còn/hết, readiness, định lượng, quy tắc ghi (size, tùy chọn, combo, dòng giá, công thức, khóa món, duyệt) | Không |
| `npm run test:integration` | Toàn bộ API qua HTTP thật trên PostgreSQL tạm: tự tạo DB, chạy migration, nạp seed (2 lần để thử idempotent), tạo tài khoản test, chạy test rồi xóa DB | Không (tự tạo) |
| `npm run check` | Format, lint, typecheck, validate schema, hai bộ test trên, build | Không |

Nếu lần chạy integration đầu tiên bị crash ở bước khởi động embedded-postgres (lỗi native trên Windows), chạy lại là qua.

### Test nghiệm thu (AT) nằm ở đâu

| AT | File test | Tên test |
|---|---|---|
| AT-01 → 06, 20 | `tests/integration/catalog.integration.test.ts` | "public catalog menu", "public price quotes" |
| AT-07, 12, 17, 18, 22, 25 | `tests/integration/catalog-admin.integration.test.ts` | "product lifecycle" |
| AT-08, 09, 10, 19, 21, 24 | `catalog-admin.integration.test.ts` | "price lists", "R3 creates a DRAFT product…" |
| AT-11 | `catalog-admin.integration.test.ts` | "recipes" |
| AT-13, 14 | `catalog-admin.integration.test.ts` | "branch menu locks" |
| AT-23 | `catalog-admin.integration.test.ts` | "catalog permissions" |
| AT-15, 16 | `tests/unit/catalog-domain.test.ts` | định lượng trên fixture seed |

Test quản trị dùng đồng hồ riêng (`2026-12-20T03:00Z`) để thử giá có hiệu lực trong tương lai, và dùng `ImageStorage` giả nên không cần R2 thật.

## 2. Thử thủ công trên DB dev (Supabase)

1. `.env` có `DATABASE_URL`, `DIRECT_URL`, `CORS_ORIGINS` (có `http://localhost:1800`), và `CATALOG_REQUIRE_SEPARATE_APPROVER=true`.
2. Tạo bảng và dữ liệu demo:
   ```bash
   npm run db:deploy
   npm run db:seed
   ```
3. Tạo 2 ADMIN (người lập và người duyệt) và 1 quản lý chi nhánh. Mật khẩu chỉ đặt qua biến môi trường, không ghi vào file:
   ```powershell
   $env:STAFF_PASSWORD = "<mật khẩu ≥ 12 ký tự>"
   $env:STAFF_EMAIL="admin1@milktyway.local"; $env:STAFF_ROLE="ADMIN"; $env:STAFF_NAME="Admin 1"; $env:STAFF_CODE="AD01"; npm run provision:staff
   $env:STAFF_EMAIL="admin2@milktyway.local"; $env:STAFF_ROLE="ADMIN"; $env:STAFF_NAME="Admin 2"; $env:STAFF_CODE="AD02"; npm run provision:staff
   $env:STAFF_EMAIL="ql.cn01@milktyway.local"; $env:STAFF_ROLE="BRANCH_MANAGER"; $env:STAFF_NAME="QL CN01"; $env:STAFF_CODE="QL01"; $env:STAFF_BRANCH_CODE="CN01"; npm run provision:staff
   ```
4. `npm run dev`, rồi mở [catalog.http](catalog.http) trong VS Code (cài extension **REST Client**). Sửa `@password` thành mật khẩu ở bước 3 (đừng commit), rồi bấm **Send Request** theo thứ tự 1 → 16.

Kết quả mong đợi ở các bước chính:

| Bước | Mong đợi |
|---|---|
| 2 | 14 món, có giá; món bị khóa ở chi nhánh đó có `isAvailable: false` |
| 3 | `isValid: true`, đường `50` và đá `NORMAL` có `isDefaultApplied: true` |
| 10 | `403 CA_SELF_APPROVAL_FORBIDDEN` |
| 11 | `status: "APPROVED"` |
| 12 | Giá size M = 41000 với `priceListId` của bảng vừa duyệt |
| 14 | Món vừa khóa có `unavailableReason: "LOCKED"` |
| 16 | Danh sách nguyên liệu, lượng dạng chuỗi `"300.000"` |

Kiểm tra nhật ký trong Supabase SQL editor:

```sql
select action, reason, created_at from audit_logs order by created_at desc limit 10;
```

## 3. Kiểm tra cùng FE

| Màn hình | Endpoint | Cách kiểm |
|---|---|---|
| Customer: menu, chi tiết món | P1, P2 | Đổi chi nhánh: giá/còn-hết đổi theo; món bị khóa hiện "Tạm hết" |
| Customer/POS: giỏ hàng | P3 | Gửi `clientUnitPriceVnd` cũ, nhận `priceChanged: true` thì FE hiện giá mới |
| QLY: quản lý món | R1–R12, C, G | Tạo món → thêm giá + công thức → duyệt → mở bán → món xuất hiện trên menu Customer |
| QLY: bảng giá, công thức | L1–L10, E1–E9 | Duyệt bằng tài khoản thứ hai |
| QLY: khóa món chi nhánh | B1–B3 | Quản lý CN01 không thao tác được CN02 (403) |
| QLY: ảnh món | R13, R14 | Cần `R2_ENABLED=true` và cấu hình R2; nếu tắt sẽ trả `503 CA_IMAGE_STORAGE_DISABLED` |
