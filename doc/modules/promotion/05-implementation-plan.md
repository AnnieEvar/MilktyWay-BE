# Promotion (PM) — Kế hoạch triển khai

Thuộc [đặc tả Promotion](README.md). Mục tiêu: **POS nhập được mã KM trên API thật sớm nhất**, rồi mới tới màn quản lý đầy đủ.

Làm trên nhánh `quocan`, cập nhật theo `main` bằng fast-forward trước khi bắt đầu.

## 1. Thứ tự làm

Cấu trúc thư mục giống CA, OR: `src/modules/promotion/{domain,application,infrastructure,http}`.

| Bước | Nội dung | Kết quả bàn giao | Ước lượng |
|---|---|---|---|
| 1 | Schema + migration (02 §4, §6), thêm `orders.promotion_discount_vnd`, thay `orders_amounts_check`; quyền `promotions.read`; seed (04 §1) | DB có 5 KM seed; test schema cho ràng buộc SQL | 0,5 ngày |
| 2 | **Domain thuần + unit test**: kiểm tra cấu hình (BR-P01..P05), trạng thái hiệu lực (01 §4), chọn mã (BR-P12), tính tiền (BR-P13), bật/tắt chi nhánh (BR-P08). AT-PM-12..14 | Logic đúng, chưa có HTTP | 1 ngày |
| 3 | **Nối vào OR**: `PromotionPort.price` / `recordRedemptions` / `releaseForOrder`; `promotionCodes` vào Q1, S1, C1 và `requestHash`; response thêm `promotions`, `promotionDiscountVnd`, `memberDiscountSuppressed`, `lines[].discountVnd`; đơn trả `promotions[]`. AT-PM-01..11, 15..25 | **Mốc FE:** POS nhập mã được (dùng KM seed) | 1,5 ngày |
| 4 | **P1–P9** quản lý KM + audit. AT-PM-26..35, 37 | **Mốc FE:** màn KM và KM theo chi nhánh của QLY chạy API thật | 1 ngày |
| 5 | **P10** + Scalar/OpenAPI (`src/modules/promotion/http/promotion.openapi.ts`, tag "PM - Promotions", cập nhật schema của OR) + `06-kiem-thu.md` + `promotion.http`. AT-PM-36 | Tài liệu API thử được | 0,5 ngày |

Tổng khoảng **4,5 ngày công**.

**Trạng thái (11/12/2026): xong cả 5 bước.**
- Bước 1: migration `202612110001_add_promotions` (3 bảng, 6 enum, CHECK, thay `orders_amounts_check`), quyền `promotions.read`, seed `scripts/seed/promotion.seed.ts` (chạy 2 lần trong test).
- Bước 2: `src/modules/promotion/domain/{promotion,pricing}.ts`, 14 unit test (`tests/unit/promotion-domain.test.ts`).
- Bước 3: OR gọi `quotePromotions` trong `priceOrder` (cùng transaction khi tạo đơn), ghi `order_promotions` cùng đơn, trả lượt trong hàm `cancel` chung. Repository của OR ủy quyền phần đọc cho repository PM (giống cách gọi CA).
- Bước 4–5: P1–P10, OpenAPI tag "PM - Promotions" (10 endpoint) + trường mới của OR; [06-kiem-thu.md](06-kiem-thu.md), [promotion.http](promotion.http).
- 19 test tích hợp (`tests/integration/promotion.integration.test.ts`) phủ 37/37 AT cùng unit test.
- Khác đặc tả: P1/P2 của QLCN và NV POS chỉ trả `usage.count` (tại chi nhánh của họ), không có `todayCount` (03 §3 đã sửa).
- Chưa làm (PM-2): thu hồi điểm khi hoàn tiền, cảnh báo KM chồng chéo, dự báo KM hết.

## 2. Cách làm

- **Bám mẫu CA/OR:** factory `createPromotionService(deps)` có `clock` tiêm vào; controller parse bằng zod; router dùng `protect` / `write` / `publicLimit`; cập nhật có điều kiện theo `lock_version` (`UPDATE … WHERE promotion_id = $id AND lock_version = $v`, không đổi dòng nào thì `409 PM_VERSION_CONFLICT`).
- **Tính tiền là hàm thuần** trong `domain/pricing.ts`: đầu vào là danh sách KM (đã nạp), số liệu lượt dùng, các dòng, ưu đãi hạng; đầu ra như `PromotionPricingResult`. Không đọc DB, không đọc đồng hồ. Dùng chung hàm phân bổ lũy kế với OR (chuyển `allocateProportionally` sang `src/shared/domain/` hoặc để PM import từ OR domain).
- **Gọi trong transaction của OR:** `PromotionPort` nhận client của transaction đang chạy (giống cách OR gọi CA). Báo giá Q1 gọi ngoài transaction cũng được, vì không ghi gì.
- **Đếm lượt bằng một truy vấn gộp** (02 §7), không lưu bộ đếm (D-P6). Transaction Serializable của OR đảm bảo không vượt trần khi đặt đồng thời.
- **Trả lượt** trong hàm `cancel` chung của OR (`order.service.ts`), sau bước chuyển trạng thái.
- **`requestHash`**: thêm `promotionCodes` đã chuẩn hóa và sắp xếp; đơn cũ không có trường này vẫn so khớp đúng (mảng rỗng và không gửi phải cho cùng hash với đơn tạo trước khi có PM).
- **Thời gian:** mọi so sánh ngày/giờ dùng giờ VN qua hàm có sẵn của OR (`businessDate`) và một hàm `vietnamTime(at) → "HH:mm"`.

## 3. Có thể cắt nếu thiếu thời gian

Theo thứ tự cắt trước:
1. P10 (POS tự gõ mã);
2. P9 (xem lượt dùng chi tiết; P2 vẫn có số tổng);
3. sort và bộ lọc `q` của P1;
4. AT-PM-21 (test song song).

**Không cắt:** áp mã trong Q1/S1/C1, ghi và trả lượt, P3/P4/P6/P7/P8. Đây là FR-44, FR-45 bắt buộc trong đặc tả gốc.

## 4. Định nghĩa hoàn thành

- `npm run check` xanh (format, lint, typecheck, prisma validate, unit, integration, build).
- 37 AT trong 04 §2 có test và pass.
- Trên DB seed: POS QLY bán một đơn có `TRASUA20`, hủy đơn đó, P2 cho thấy lượt được trả lại.
- Scalar hiển thị đủ 10 endpoint của PM và các trường mới của OR.
- Mọi thay đổi hợp đồng được cập nhật vào 03 trước khi merge.
