# Module Promotion (PM) — Đặc tả

Trạng thái: **bản v1.0, đã triển khai PM-1** · 11/12/2026 · Phụ trách: nhóm BE
Thay thế phần "khuyến mãi" của nhóm CR trong các tài liệu cũ v0.1 ở [doc/](../../) (FR-44, FR-45, UC-30, UC-31, API-CR-08..10); các tài liệu đó đã lỗi thời.

Đặc tả theo chuẩn chung ở [doc/backend-standards](../../backend-standards/README.md) và các quy ước đã dùng cho [Catalog](../catalog/README.md), [Order](../order/README.md):
- khóa UUID, tách riêng mã nghiệp vụ;
- JSON camelCase, enum UPPER_SNAKE;
- phản hồi `{ data, meta? }`, lỗi `{ error: { code, message, details?, requestId } }`;
- tiền là số nguyên VND, thời gian ISO 8601 UTC, quy tắc ngày giờ tính theo `Asia/Ho_Chi_Minh`.

Tài liệu viết bằng tiếng Việt. Tên định danh, enum, đường dẫn API và mã lỗi giữ tiếng Anh.

## 1. Danh sách tài liệu

| # | Tài liệu | Nội dung |
|---|---|---|
| 1 | [01-requirements.md](01-requirements.md) | Phạm vi, thuật ngữ, yêu cầu chức năng, quy tắc tính giảm, trạng thái, phân quyền |
| 2 | [02-data-model.md](02-data-model.md) | ERD, bảng, enum, ràng buộc, Prisma schema nháp, thay đổi bảng của OR |
| 3 | [03-api-contract.md](03-api-contract.md) | Endpoint quản lý KM, thay đổi API báo giá/tạo đơn của OR, mã lỗi, port nội bộ |
| 4 | [04-seed-and-acceptance.md](04-seed-and-acceptance.md) | Dữ liệu seed, test nghiệm thu, việc FE phải sửa |
| 5 | [05-implementation-plan.md](05-implementation-plan.md) | Thứ tự làm, định nghĩa hoàn thành, trạng thái |
| 6 | [06-kiem-thu.md](06-kiem-thu.md) + [promotion.http](promotion.http) | Chạy test tự động, thử thủ công, kiểm tra cùng FE |
| 7 | [07-members.md](07-members.md) | PM-2: danh sách hội viên, tra SĐT, đăng ký tại quầy, điểm và hạng của khách |
| 8 | [08-customer-account.md](08-customer-account.md) | Handoff Customer FE: phiên tra cứu đơn (B01), sổ địa chỉ, món yêu thích, thời gian gửi lại OTP; trạng thái từng mục B01–B11 |

## 2. Nguồn đầu vào

- **Code FE QLY** `Milkty-Way-FrontEnd`, nhánh `THuong` (`4a6134e`, 11/12/2026):
  - `src/pages/shared/promotions-store.ts`: mô hình KM, điều kiện áp, cách tính giảm, ghi lượt dùng (mock localStorage);
  - `PromotionsPage.tsx` (CRUD), `BranchPromotionsPage.tsx` (bật/tắt theo chi nhánh).
  - POS đã nối API đơn thật và **tạm bỏ ô nhập mã KM**; PM trả lại chức năng này qua API của OR.
- **Báo cáo bàn giao FE** `be-handoff/01-tong-quan.md` mục "D. Khuyến mãi" và bảng quy tắc 5–8.
- **FE Customer** `MilktyWay-Customer-FE` (`main`): đã bỏ voucher/khuyến mãi; chỉ có ưu đãi hạng. Không chặn việc BE nhận mã ở kênh online.
- **Đặc tả cũ** v0.1: FR-44 (KM theo chi nhánh/kênh, bắt buộc), FR-45 (cộng dồn, bắt buộc), FR-46 (voucher, nên có).
- **Code BE đã có:**
  - OR: báo giá đơn (`priceOrder`), ưu đãi hạng (`memberDiscountVnd`), phân bổ xuống dòng (`order_items.discount_vnd`), một hàm hủy đơn chung, transaction Serializable;
  - AU: quyền `promotions.manage` (ADMIN) đã khai báo sẵn;
  - CA: sản phẩm, danh mục.

## 3. Các quyết định đã chốt (11/12/2026)

| Mã | Quyết định |
|---|---|
| D-P1 | **Mã KM áp ở mọi kênh qua API của OR**: báo giá, đơn POS, đơn online đều nhận `promotionCodes`. Mỗi KM tự cấu hình kênh áp dụng. FE Customer chưa có ô nhập mã thì cứ chưa gửi. |
| D-P2 | **Ba loại giảm**: `PERCENT`, `FIXED`, `BUY_X_GET_Y` (mua X tặng Y, tặng ly rẻ nhất). Không có "quà tặng SKU riêng" (FE cũng chặn kích hoạt loại này). |
| D-P3 | **Bỏ điều kiện "ca sáng/chiều/tối"** của FE; chỉ dùng **khung giờ** `hourFrom`–`hourTo` (giờ VN) lặp lại mỗi ngày trong khoảng ngày. Tránh nhầm với ca thu ngân (`cash_shifts`). |
| D-P4 | **Chưa làm voucher cá nhân và đổi điểm.** Bảng `order_promotions` chừa chỗ để thêm `voucher_id` sau. |
| D-P5 | **Chỉ ADMIN (chủ doanh nghiệp) tạo/sửa KM**, có hiệu lực ngay, **không có bước duyệt**: hệ thống chỉ có một ADMIN nên không có người duyệt thứ hai (giống bảng giá ở CA). |
| D-P6 | **Lượt dùng và ngân sách không lưu bộ đếm**, mà đếm/cộng từ bảng `order_promotions` trong transaction Serializable của OR. Không lệch số khi ghi đồng thời. |
| D-P7 | **Mã không hợp lệ không làm báo giá lỗi.** Báo giá trả kết quả từng mã (`APPLIED` / `NOT_SELECTED` / `REJECTED` kèm lý do). Tạo đơn mà còn mã `REJECTED` thì `422`. |
| D-P8 | **Hủy đơn thì trả lại lượt và ngân sách** (dòng `order_promotions` → `RELEASED`). Hoàn tiền sau khi hoàn tất (PA) **không** trả lượt. |
| D-P9 | **Thu hồi điểm (`REVOKE`) thuộc giai đoạn PM-2, làm cùng PA.** Điểm chỉ được cộng khi đơn `COMPLETED`, mà đơn `COMPLETED` không hủy được, nên ở OR hiện tại chưa có tình huống nào phải thu hồi. Chỉ phát sinh khi PA hoàn tiền. |
| D-P10 | **Ưu đãi hạng hội viên giữ nguyên ở OR** (D-O5). PM chỉ quyết định có **tắt** ưu đãi hạng khi áp mã (`stackWithMemberTier = false`) hay không. |

## 4. Ranh giới với module khác

| Module | PM dùng gì / cung cấp gì | Ghi chú |
|---|---|---|
| OR | OR gọi `PromotionPort.price(...)` trong báo giá và trong transaction tạo đơn; gọi `recordRedemptions` khi ghi đơn, `releaseForOrder` trong hàm `cancel` (03 §6) | Tính giảm thuộc PM; OR giữ ưu đãi hạng, phí giao và cộng tổng |
| CA | Đọc `products`, `categories` để kiểm tra phạm vi KM và xác định dòng nào đủ điều kiện | Khóa ngoại `ON DELETE RESTRICT` |
| BR | Đọc `branches` để kiểm tra phạm vi chi nhánh | |
| AU | `promotions.manage` (đã có), thêm `promotions.read`; `audit_logs` | 01 §6 |
| PA | (PM-2) PA gọi `LoyaltyPort.revokeEarned(orderId)` khi hoàn tiền | D-P9 |
| RP | Đọc `order_promotions` để báo cáo hiệu quả KM | |

### Việc cần sửa ngoài module promotion

| Việc | Thuộc | Lý do |
|---|---|---|
| Thêm quyền `promotions.read` (ADMIN, BRANCH_MANAGER, POS_STAFF) | auth-users | 01 §6 |
| Thêm `promotionCodes` vào request báo giá / đơn POS / đơn online; thêm `promotionDiscountVnd`, `promotions` vào response | order | 03 §4 |
| Thêm cột `orders.promotion_discount_vnd`; `order_items.discount_vnd` gồm cả phần KM | order | 02 §5 |
| Đưa `promotionCodes` vào `requestHash` chống tạo trùng | order | BR-P14 |
| Gọi `releaseForOrder` trong hàm `cancel` chung của OR | order | D-P8 |
| Thêm quan hệ ngược vào `Branch`, `Product`, `Category`, `Order` | branch, catalog, order | Khóa ngoại từ bảng PM |

## 5. Giai đoạn

| Giai đoạn | Nội dung |
|---|---|
| **PM-1** (đặc tả đầy đủ trong bộ tài liệu này) | CRUD KM, kích hoạt/kết thúc, bật/tắt theo chi nhánh, áp mã khi báo giá và tạo đơn, ghi và trả lượt, xem lượt dùng, danh sách KM đang áp cho POS |
| PM-2 (cùng PA) | Thu hồi điểm khi hoàn tiền; cảnh báo KM chồng chéo; dự báo KM hết theo thời gian/lượt/ngân sách |
| Sau | Voucher cá nhân, đổi điểm, bảng hạng hội viên cấu hình được |

## 6. Câu hỏi còn mở

| Mã | Câu hỏi | Đề xuất tạm |
|---|---|---|
| PQ-01 | KM `ENDED` có được kích hoạt lại không | **Không.** Muốn chạy lại thì tạo KM mới (FE có thể làm nút "Nhân bản"). Giữ số liệu của đợt cũ sạch |
| PQ-02 | Một KM áp cho nhiều sản phẩm/danh mục | PM-1 chỉ một sản phẩm **hoặc** một danh mục (giống FE). Cần nhiều thì tạo nhiều KM |
| PQ-03 | Có giới hạn số mã trong một đơn không | Tối đa 5 mã mỗi đơn |
| PQ-04 | FE Customer có thêm ô nhập mã không | Để nhóm FE quyết; BE đã hỗ trợ (D-P1) |
