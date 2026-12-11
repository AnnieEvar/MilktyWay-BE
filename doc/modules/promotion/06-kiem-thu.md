# Promotion (PM) — Hướng dẫn kiểm thử

Thuộc [đặc tả Promotion](README.md). Cách chạy giống [OR 06](../order/06-kiem-thu.md).

## 1. Test tự động

Chạy ở thư mục gốc repo. Trên Windows, mở terminal ở `D:\OAD\MilktyTea-BE` (ổ đĩa viết hoa).

| Lệnh | Kiểm tra gì |
|---|---|
| `npm test` | Hàm thuần của PM: kiểm tra mã, chọn mã cộng dồn, tính 3 loại giảm, phân bổ xuống dòng, trạng thái hiệu lực, bật/tắt chi nhánh, giờ VN; OpenAPI hợp lệ |
| `npm run test:integration` | API thật trên PostgreSQL tạm: migration `202612110001_add_promotions`, seed 5 KM (chạy 2 lần), toàn bộ AT của PM |

Test API của PM dùng chi nhánh riêng `PMA`–`PMC`, nhân viên riêng và KM tự tạo (mã `T-…`), nên không đụng seed.

| AT | File test | Tên test |
|---|---|---|
| AT-PM-01 → 11 | `tests/integration/promotion.integration.test.ts` | "PM codes on quotes" |
| AT-PM-12 → 14, tính tiền AT-PM-01 → 05 | `tests/unit/promotion-domain.test.ts` | "promotion pricing" |
| AT-PM-15 → 25, 34 | `promotion.integration.test.ts` | "PM codes on orders" |
| AT-PM-26 → 33, 35 → 37 | `promotion.integration.test.ts` | "PM management" |

## 2. Thử thủ công trên DB dev

1. Áp migration và seed (thêm 5 KM `TRASUA20`, `MUA2TANG1`, `ONLINE10K`, `NOEL2026`, `HE2026`):
   ```bash
   npm run db:deploy
   npm run db:seed
   ```
2. Cần một ADMIN và nhân viên POS + quản lý CN01 (xem [OR 06 §2](../order/06-kiem-thu.md)). QLCN mở ca cho quầy của POS trước khi bán.
3. `npm run dev`, mở [promotion.http](promotion.http) trong VS Code (extension **REST Client**), sửa `@password` (đừng commit), bấm **Send Request** theo thứ tự; hoặc dùng Scalar ở `http://localhost:3000/docs`, nhóm **PM - Promotions**.

| Bước | Mong đợi |
|---|---|
| 4 | Danh sách có 5 KM seed; `NOEL2026` `DRAFT`, `HE2026` `ENDED` |
| 6 | `TRASUA20` `APPLIED`, chỉ giảm dòng trà sữa 20% |
| 7 | `MUA2TANG1` `APPLIED`, `TRASUA20` `NOT_SELECTED` (`PM_NOT_STACKABLE`) |
| 9 | `201`, `promotionDiscountVnd` > 0, `promotions[0].status` `APPLIED` |
| 10 | `usage.count` tăng 1 |
| 11, 12 | Đơn `CANCELLED`, `promotions[0].status` `RELEASED`; `usage.count` giảm lại |
| 13 → 15 | Tạo nháp → kích hoạt → kết thúc |

Truy vấn kiểm tra trong Supabase SQL editor:

```sql
select p.code, op.status, op.discount_vnd, o.code as order_code, op.created_at, op.released_at
from order_promotions op join promotions p using (promotion_id) join orders o using (order_id)
order by op.created_at desc limit 20;
select action, reason, details, created_at from audit_logs
where action like 'PROMOTION_%' order by created_at desc limit 10;
```

## 3. Kiểm tra cùng FE

| Màn hình | Endpoint | Cách kiểm |
|---|---|---|
| QLY: Khuyến mãi | P1–P7, P9 | Tạo nháp, kích hoạt, sửa (mở hai tab: tab sau lưu → `409 PM_VERSION_CONFLICT`), kết thúc. KM đã có lượt dùng: không đổi được mã |
| QLY: KM theo chi nhánh | P8 | Tắt một KM `ALL` tại CN02 → thành `EXCLUDE` [CN02]; bật lại → `EXCLUDE` [] |
| QLY: POS | P10, Q1, S1 | Gợi ý mã từ P10; nhập mã → báo giá hiện kết quả từng mã; bán xong `usage.count` tăng; hủy đơn → giảm |
| Customer (nếu có ô nhập mã) | P10, Q1, C1 | Nhập `ONLINE10K` khi chưa đăng nhập → `PM_MEMBER_REQUIRED`; đăng nhập hội viên → giảm 10.000 |
