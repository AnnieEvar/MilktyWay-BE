# OR · Trả hàng theo dòng (RET-01..06) và giảm giá thủ công (M01)

Nguồn yêu cầu: `API_CAN_BE_BO_SUNG.md` của FE quản lý, mục 3.2 và M01. Quyết định ngày 27/12/2026: không làm VAT; khi hoàn tất phiếu trả, BE tự hoàn tiền; FE không gọi API hoàn tiền cho phiếu trả.

Migration: `202612280001_manual_discount_terminal_status_returns`.

## 1. M01 · Giảm giá thủ công ở POS

- Gửi `manualDiscount: { percent, reason }` ở `POST /orders/quote` (xem trước) và `POST /pos/orders` (chốt đơn). `percent` từ 1 đến 100, `reason` 3–300 ký tự và bắt buộc.
- Chỉ áp dụng cho kênh `COUNTER`, `TAKEAWAY` và nhân viên có quyền `orders.manualDiscount` (mặc định `POS_STAFF`, `BRANCH_MANAGER`) tại chi nhánh. Thiếu quyền hoặc kênh `ONLINE` trả `403`.
- Giới hạn theo vai trò người bán: `POS_STAFF` tối đa 10%, `BRANCH_MANAGER` và `ADMIN` tối đa 100%. Vượt mức trả `422 OR_MANUAL_DISCOUNT_LIMIT` kèm `details.maxPercent`.
- Cách tính: `manualDiscountVnd = round(percent% × (subtotal − giảm hội viên − giảm mã))`, chia vào từng dòng theo tỷ lệ (cộng vào `order_items.discount_vnd`). BE tính lại khi chốt đơn; `expectedTotalVnd` phải khớp.
- Đơn lưu `manualDiscountVnd`, `manualDiscountPercent`, `manualDiscountReason`, `manualDiscountById` và ghi audit `ORDER_MANUAL_DISCOUNT`. `Order` trả `manualDiscountVnd` và `manualDiscount { percent, reason, byId }`.
- Báo cáo doanh thu, lợi nhuận, hội viên, tổng đơn và hóa đơn đều trừ thêm `manualDiscountVnd`. Báo cáo bán hàng có thêm trường `manualDiscountVnd`.
- Ràng buộc `orders_amounts_check` được cập nhật: `total = max(0, subtotal − member − promotion − manual + shipping)`.

## 2. RET · Trả hàng và đổi món theo dòng

### Trạng thái

`PENDING` → `APPROVED` hoặc `REJECTED`; `APPROVED` → `COMPLETED`. Phiếu `PENDING` và `APPROVED` giữ số lượng của dòng đơn; `REJECTED` trả lại số lượng.

### Quy tắc

- Chỉ đơn `COMPLETED` và `PAID` hoặc `PARTIALLY_REFUNDED`. Đơn đang xử lý dùng hủy đơn.
- Tiền trả mỗi dòng tính từ giá trị dòng sau mọi giảm giá (`lineTotal − discount`), làm tròn lũy kế theo số lượng: cộng tất cả các lần trả của một dòng đúng bằng giá trị dòng.
- Cách xử lý từng dòng: `DISCARD` (bỏ), `NO_RESTOCK` (giữ riêng, không đổi tồn), `RESTOCK` (nhập lại kho, bắt buộc khai báo `stockItems [{ lotId, quantity }]` là lô đã xuất cho đơn). Đồ uống đã pha không tự cộng lại nguyên liệu.
- `EXCHANGE` cần `replacementLines`; BE báo giá món thay thế theo kênh quầy và trả `differenceVnd = replacementTotalVnd − refundVnd` (dương: khách trả thêm, âm: cửa hàng trả lại). Món thay thế bán bằng đơn POS mới, gắn vào phiếu khi hoàn tất qua `replacementOrderId`.

### API

| Mã | Đường dẫn | Quyền | Ghi chú |
|---|---|---|---|
| RET-01 | `GET /orders/:orderId/returnable-items` | `orders.read` | Từng dòng: đã mua, đã trả, đang giữ, còn trả, tiền tối đa. `eligible`, `reason`, `refundableVnd` |
| RET-02 | `POST /returns` | `returns.create` (POS, QLCN) | `orderId, mode, reason, lines[], replacementLines?`. Tạo `PENDING`, mã `TR-{chi nhánh}-{0001}` |
| RET-03 | `GET /returns` | `orders.read` | Lọc `branchId, orderId, status, from, to, q`, phân trang |
| RET-04 | `GET /returns/:id` | `orders.read` | Dòng, người lập/duyệt/hoàn tất, hoàn tiền, đơn thay thế, lô nhập lại, lịch sử, `lockVersion` |
| RET-05 | `POST /returns/:id/decision` | `returns.approve` (ADMIN, QLCN) | `decision APPROVE/REJECT, note, lockVersion`. Từ chối bắt buộc lý do. Duyệt thì kiểm tra lại số lượng và tiền |
| RET-06 | `POST /returns/:id/complete` | `payments.refund` (ADMIN, QLCN) | `lockVersion, shiftId?, replacementOrderId?` |

### Hoàn tất (RET-06)

1. BE chia `refundVnd` cho các giao dịch thu thành công của đơn, cũ trước, trong phần còn hoàn được.
2. Hoàn qua luồng PA có sẵn. Giao dịch đầu kèm các lô `RESTOCK` (ghi kho `CUSTOMER_RETURN`); khóa chống lặp gắn với phiếu và giao dịch. Hoàn tiền mặt cần `shiftId` của ca đang mở.
3. Điểm hội viên của đơn được đưa về số điểm mà phần tiền thực trả còn lại tạo ra (một dòng `ADJUST` mỗi đơn); hoàn hết thì về 0.
4. Ghi audit `SALES_RETURN_COMPLETED`.

Gửi lại sau lỗi kết nối an toàn: hoàn tiền, nhập kho và điểm không chạy lần hai; phiếu đã `COMPLETED` được trả nguyên trạng. Gửi lại cùng nội dung và cùng người thao tác.

### Lỗi

`409 OR_RETURN_ORDER_NOT_COMPLETED`, `409 OR_RETURN_ORDER_NOT_PAID`, `422 OR_RETURN_LINE_INVALID`, `422 OR_RETURN_QUANTITY_EXCEEDED` (`details.remainingQuantity`), `422 OR_RETURN_DISPOSITION_INVALID`, `422 OR_RETURN_REPLACEMENT_INVALID`, `422 OR_RETURN_EXCEEDS_PAYMENTS`, `409 OR_RETURN_INVALID_STATE`, `409 OR_VERSION_CONFLICT` (`details.current`). Lỗi PA như `422 PA_SHIFT_REQUIRED`, `409 PA_SHIFT_CLOSED` được trả nguyên.

## 3. Kiểm thử

`tests/integration/payment.integration.test.ts`:

- M01: giới hạn 10% của thu ngân, quản lý giảm 50%, bắt buộc lý do, không áp dụng online, tổng và chia dòng khớp, ghi audit.
- RET: đơn chưa hoàn tất bị chặn; trả 2/3 ly, vượt số lượng, nhập lại kho thiếu lô; duyệt, từ chối thiếu lý do, hoàn tất thiếu ca; hoàn đúng một lần khi gửi lại; điểm còn lại đúng; đổi ly cuối với đơn thay thế, chặn đơn thay thế không hợp lệ; đơn hoàn hết và điểm về 0.

## 4. Bản sửa độ tin cậy (đợt 11K của FE)

Migration: `202612280002_returns_reliability`.

| Mục FE | Cách BE xử lý |
|---|---|
| P0 · Hoàn tiền dở dang | Trước khi hoàn, BE kiểm tra mọi khoản còn thiếu: giao dịch còn đủ tiền, có ca đang mở của chi nhánh nếu có khoản tiền mặt (`422 PA_SHIFT_REQUIRED`, `409 PA_SHIFT_CLOSED`), đơn thay thế hợp lệ. Mỗi khoản hoàn gắn `return_reference_id` = ID phiếu, tối đa một khoản cho mỗi giao dịch. Gửi lại sau lỗi hoặc hai người cùng gửi chỉ chạy phần còn thiếu; tiền, tồn và điểm ghi một lần. `GET /returns/:id` trả `refundPlan` (từng khoản: đã hoàn, mã hoàn, `PENDING`/`REFUNDED`), `refundedVnd`, `pendingRefundVnd`. |
| P0 · Hoàn riêng làm kẹt phiếu | Khi duyệt, BE lưu kế hoạch hoàn (`refund_plan`) và giữ số tiền đó trên giao dịch. `POST /payments/:id/refunds` và việc duyệt phiếu khác chỉ dùng phần còn lại (`422 PA_REFUND_EXCEEDS_PAYMENT`, `details.reservedVnd`). Phiếu `APPROVED` chưa hoàn khoản nào có thể trả lại bằng `decision REJECT` (audit `SALES_RETURN_RELEASED`). Kế hoạch không còn khớp (phiếu cũ, giao dịch đã đổi) được lập lại khi hoàn tất (audit `SALES_RETURN_REPLANNED`). |
| P0 · Lệch tiền do làm tròn | Phần còn lại của dòng = giá trị sau giảm − tiền thực tế của các phiếu đã hoàn hoặc đang giữ; lần trả cuối nhận đúng phần còn lại. RET-01 trả thêm `returnedVnd`, `heldVnd`. Duyệt lại kiểm tra số tiền đã lưu (`422 OR_RETURN_AMOUNT_EXCEEDED`). |
| P1 · Lập phiếu trùng | `POST /returns` nhận `Idempotency-Key` (không bắt buộc) theo người lập: cùng khóa và nội dung trả phiếu cũ (`200`), khác nội dung `409 OR_IDEMPOTENCY_CONFLICT`, gửi đồng thời vẫn chỉ một phiếu. |
| P1 · Lô có thể nhập lại | RET-01 trả `restockableLots` (lô đã xuất cho đơn: mã lô, mặt hàng, đơn vị, đã xuất, đã nhập lại, đang giữ, tối đa) và `canRestock`. Kho xuất theo đơn chứ không theo dòng, nên danh sách ở cấp đơn. Tạo, duyệt và hoàn tất kiểm tra lại (`422 OR_RETURN_RESTOCK_INVALID`). |
| P1 · Món thay thế | Phiếu đổi lưu cấu hình sau báo giá (biến thể, số lượng, tùy chọn kể cả mặc định, giá) và `replacementSubtotalVnd`. Hoàn tất đổi món **bắt buộc** `replacementOrderId` (`422 OR_RETURN_REPLACEMENT_REQUIRED`): đơn khác, cùng chi nhánh, chưa hủy, đã thu (`PAID`), chưa gắn phiếu khác, món và tạm tính khớp (`422 OR_RETURN_REPLACEMENT_INVALID`, `details.reason`). |
| P1 · CSV | CSV đơn hàng thêm cột "Giảm thủ công". CSV bán hàng thêm "Giảm thủ công" và "Tiền hoàn". |
| P1 · Điểm khi hoàn một phần | Đơn lưu `loyalty_spend_per_point_vnd` lúc tích điểm; điều chỉnh điểm dùng đúng mức này (đơn cũ dùng mặc định 10.000). Điểm sau điều chỉnh không vượt số điểm đã tích. |
| P1 · Doanh thu khách hàng | `GET /reports/customers` và CSV khách hàng trừ tiền hoàn theo ngày kinh doanh của đơn gốc, khớp với `GET /reports/sales` cùng bộ lọc. |
