# Bàn giao BE cho FE: POS, ca bán, giảm thủ công và đổi/trả

Cập nhật 27/12/2026. Nguồn yêu cầu: FE nội bộ `API_CAN_BE_BO_SUNG.md` và `TONG_KET_TICH_HOP_API_FE.md` tại commit `618958b`, 26/12/2026 18:02 UTC+7. BE làm việc trên `feat/backend-operations-and-logic-fixes`, đã đưa `origin/main` tại `f6009b8` vào qua merge `b01c273`, sau đó cập nhật thêm `9414f63` (PR #22) xuất hiện trong phiên làm việc.

Mọi route dưới đây có prefix `/api/v1`. Ghi cần Bearer token, Origin được cho phép và `X-Requested-With: MilktyWay`. Request/response đầy đủ nằm ở `/openapi.json` và `/docs`. Response chuẩn là `{ data, meta? }`.

## POS-TERM-02/04: quyền theo chi nhánh và ràng buộc ca

- Thu ngân có assignment chi nhánh với `terminalId=null` được thao tác tại quầy hiện hành của chi nhánh khi có đúng quyền. Assignment quầy cụ thể vẫn giới hạn quầy; không tự thêm quyền collect/refund/read. Không thu hoặc hoàn tiền mặt tại quầy lưu trữ.
- Đối soát đọc tuân theo phạm vi assignment: phân công cả chi nhánh xem được lịch sử ca của chi nhánh; phân công quầy cụ thể vẫn giới hạn quầy đó. Quy tắc đọc lịch sử không mở quyền thu/hoàn tại quầy lưu trữ.
- Payment tạo/xác nhận dùng `payments.collect`, đối soát dùng `payments.read`, hoàn dùng `payments.refund`. Thu/hoàn tiền mặt cần ca mở. Ca chờ bàn giao chặn thu, hoàn tiền mặt và tạo đơn mới; trả phiếu hoặc rút bàn giao mở lại ca để làm việc bình thường.
- Với `POST /pos/orders`, gửi `expectedShiftId` đã đọc từ `GET /pos-terminals/:id/status`, cùng `terminalId`. Giữ tương thích cho client cũ chưa gửi field này; FE mới nên luôn gửi, kể cả chốt giỏ giữ.
- Trong transaction Serializable, BE khóa dòng ca và kiểm tra ca còn mở, đúng quầy và chưa chờ bàn giao. Ca thay đổi trả `409 OR_SHIFT_NOT_OPEN`, kèm `details.currentShiftId` và `details.handoverPending`, không ghi đơn/payment/promotion hoặc chuyển trạng thái giỏ. Giỏ FE cần được giữ để người dùng xác nhận lại ca mới.
- Nếu mất phản hồi sau thành công, retry đúng người/body/`Idempotency-Key` trả đơn cũ với HTTP 200, kể cả khi ca đã đóng và ca khác mở. Không thay `expectedShiftId` hoặc dữ liệu khác trong một retry dùng lại key cũ. Một lần bán mới dùng key mới.

## HANDOVER-01/02: chọn quản lý và kiểm đếm lại

`GET /cash-shifts/:id/handover-preview` trả `eligibleReviewers: [{ id, fullName, employeeCode }]`, không cần cấp `users.read` cho thu ngân. Danh sách chỉ chứa quản lý đang hoạt động, được phân công tại chi nhánh, khác người gửi và có `shifts.verifyHandover`. Không có ứng viên thì trả mảng rỗng.

FE hiển thị tên kèm mã nhân viên và gửi `reviewerId` được chọn đến `/handover/request`. BE kiểm tra lại người duyệt lúc gửi và lúc xác nhận. Biên bản và danh sách ca giữ snapshot `reviewerName`, `reviewerEmployeeCode` sau khi gửi/chốt. Dữ liệu JSON cũ được migration điền mã nhân viên khi còn tìm được người tương ứng; không đoán mã nếu không có dữ liệu.

`POST /cash-shifts/:id/handover/reject` nhận `{ handoverId, reason }`, lý do 1–300 ký tự. Chỉ quản lý được chỉ định có quyền xác nhận được trả phiếu; ca giữ trạng thái OPEN, có audit và thông báo cho người gửi. `lastRejection` trên shift và preview có `handoverId, requesterId, reviewerId, reviewerName, reviewerEmployeeCode, rejectedAt, reason`. Gửi bàn giao mới xóa thông tin từ chối hiện hành; lịch sử audit được giữ. Phiếu đã xử lý hoặc tranh chấp với xác nhận/rút trả 409.

## SHIFT-01: thay đổi trạng thái quầy

Danh sách, tạo và trạng thái quầy trả thêm `lockVersion`.

```http
PATCH /api/v1/pos-terminals/00000000-0000-4000-8000-000000000001
Content-Type: application/json

{
  "isActive": false,
  "lockVersion": 0,
  "reason": "Tạm ngưng để bảo trì quầy"
}
```

Cần `terminals.create` trong chi nhánh. Mỗi thay đổi thành công tăng version và ghi audit before/after cùng người/lý do. Version cũ trả `409 BR_VERSION_CONFLICT`.

Quy tắc tạm ngưng đã chọn: không có ca chưa đóng, kể cả chờ bàn giao; không có giỏ HELD/CLAIMED liên quan tới quầy; không có đơn POS AWAITING_PAYMENT/UNPAID hoặc payment PENDING liên quan qua đơn/ca. Chặn ca mở bằng `BR_OPEN_SHIFT_EXISTS`; chặn việc chưa xong bằng `BR_TERMINAL_BUSY` với `draftCount`, `unpaidOrderCount`, `pendingPaymentCount`. Nhân viên giải quyết hoặc hủy đúng quy trình rồi thử lại; API không tự xóa giỏ hay giao dịch.

Hủy lần thử payment chỉ cho phép thử thanh toán lại, không hủy đơn. Đơn AWAITING_PAYMENT còn chờ sẽ được giải quyết bằng thanh toán hợp lệ hoặc hết hạn qua worker hiện có; không đổi quy tắc hủy đơn chỉ để tắt quầy.

Kích hoạt lại dùng chính ID quầy hiện hành và chi nhánh phải hoạt động. Không kích hoạt quầy đã lưu trữ (`BR_TERMINAL_ARCHIVED`) hoặc tạo quầy thứ hai để thay thao tác kích hoạt.

## M01: giảm thủ công, cấu hình trong Sales và mặc định tắt

Quyết định được xác nhận ngày 27/12: admin cấu hình trong Sales, mặc định tắt. `GET /settings/sales` trả thêm:

```json
{
  "manualDiscount": {
    "enabled": false,
    "maxPercent": 0,
    "maxAmountVnd": 0
  }
}
```

Để bật, gửi `PUT /settings/sales` theo contract hiện có: lấy version/value từ GET, giữ các field hiện hành và thay `value.manualDiscount`, kèm lý do. Ví dụ cấu hình bật là `{ "enabled": true, "maxPercent": 10, "maxAmountVnd": 50000 }`. Hai giới hạn đều phải dương khi bật, phần trăm tối đa 100 và giới hạn tiền tối đa 1 tỷ VND. Form FE cũ bỏ qua field mới sẽ giữ nguyên policy hiện có, không âm thầm reset.

Thao tác cần quyền riêng `orders.manualDiscount` trong chi nhánh. Mặc định ADMIN và BRANCH_MANAGER có quyền này; thu ngân cần admin cấp thêm qua permission matrix hiện có. Quyền tạo đơn `orders.pos` vẫn độc lập. Việc chỉ bật Sales không tự mở thêm quyền cho thu ngân.

Cả `POST /orders/quote` và `POST /pos/orders` nhận:

```json
{
  "manualDiscount": {
    "amountVnd": 5000,
    "reason": "Điều chỉnh theo phê duyệt của cửa hàng"
  }
}
```

Đây là field trong body đầy đủ, không phải body đứng riêng. Số tiền là VND nguyên dương, lý do 1–300 ký tự. Không gửi field khi không dùng giảm thủ công. Guest, customer và quote ONLINE không dùng được.

BE áp dụng sau giảm hội viên và promotion, trên tiền món còn lại, không giảm phí giao. Số tiền không vượt `min(maxAmountVnd, floor(tiền món còn lại × maxPercent / 100))`. Phân bổ VND theo dòng bảo toàn tổng và không làm dòng âm. Policy tắt trả `409 OR_MANUAL_DISCOUNT_DISABLED`; vượt giới hạn trả `422 OR_MANUAL_DISCOUNT_LIMIT` kèm `maxAllowedVnd`.

Báo giá trả `manualDiscountVnd`, `manualDiscountReason` và `lines[].discountVnd` đã gồm phần giảm này. Chốt đơn kiểm tra lại policy trong transaction, lưu snapshot và audit `ORDER_MANUAL_DISCOUNT_APPLIED`. Thay policy sau báo giá có thể làm chốt đơn bị từ chối. Retry đơn đã thành công vẫn trả snapshot cũ.

Chi tiết đơn trả hai field riêng; hóa đơn cộng vào `discountVnd`; tổng danh sách đơn, doanh thu, lợi nhuận, chiến dịch, báo cáo món, hoàn tiền và CSV dùng số tiền sau giảm. CSV đơn/doanh thu thêm cột **Giảm thủ công** cuối bảng, giữ vị trí các cột cũ. Không đổi quy tắc VAT hiện hành; không tự cộng dòng thuế mới. Giảm thủ công không được lưu vào giỏ giữ; FE gửi lại lựa chọn hiện tại khi báo giá/chốt giỏ và BE kiểm tra lại.

## RET-01–06: đổi/trả theo dòng

- `GET /orders/:orderId/returnable-items`: quyền `orders.read`, đơn COMPLETED trong phạm vi. Trả dòng gốc, lượng mua/đã trả/đã giữ cho phiếu được duyệt/còn trả, `lineBalance` và `maxRefundVnd` sau giảm và các khoản hoàn trước.
- `POST /returns`: quyền `payments.collect`, bắt buộc UUID `Idempotency-Key`; tạo phiếu PENDING và báo tiền. Cùng người/key/body trả phiếu cũ HTTP 200, kể cả sau hoàn tất; key khác nội dung/người trả `409 PA_RETURN_IDEMPOTENCY_CONFLICT`.
- `GET /returns`: quyền `orders.read`, lọc `code`, `orderCode`, `orderId`, `branchId`, `status`, `from`, `to`, phân trang `page/pageSize`; ngày giờ ISO, khoảng đảo ngược trả 422.
- `GET /returns/:id`: quyền `orders.read`; chi tiết dòng, `createdBy/decidedBy/completedBy` (ID, tên, mã), số tiền, version, lịch sử audit, refund IDs, đơn thay thế và stock movements. Ngoài chi nhánh trả 404.
- `POST /returns/:id/decision`: quyền `payments.refund`; `{ decision: "APPROVE" | "REJECT", lockVersion, reason }`. Duyệt kiểm tra lại lượng/tiền; lượng APPROVED được giữ để không duyệt quá khi nhiều phiếu đồng thời. Có thể từ chối phiếu APPROVED chưa hoàn tất để giải phóng giữ chỗ. Version/trạng thái cũ trả `409 PA_RETURN_CHANGED`.
- `POST /returns/:id/complete`: quyền `payments.refund`, `{ lockVersion, shiftId?, stockItems?, replacementPayment? }`. Hoàn tất trong cùng transaction tài chính/kho/đơn thay thế. Ca hiện hành bắt buộc khi hoàn tiền mặt hoặc tạo đơn đổi. Gọi lại phiếu COMPLETED trả kết quả cũ, không hoàn tiền, thu hồi điểm hoặc nhập kho lần nữa.

Ví dụ tạo phiếu REFUND (UUID mẫu cần thay bằng ID thật):

```json
{
  "orderId": "00000000-0000-4000-8000-000000000001",
  "mode": "REFUND",
  "reason": "Khách trả một ly",
  "lines": [
    {
      "orderItemId": "00000000-0000-4000-8000-000000000002",
      "quantity": 1,
      "disposition": "DISCARD"
    }
  ]
}
```

`disposition` là DISCARD, NO_RESTOCK hoặc RESTOCK. RESTOCK bắt buộc truyền các `stockItems` đã kiểm nhận ở bước hoàn tất, dạng `{ lotId, quantity: "0.001" }`. Chỉ chấp nhận lô đạt/chưa hết hạn/chưa khóa trong kho chi nhánh đã xuất cho đơn gốc, không vượt lượng gốc và định mức của các dòng trả. Không tự suy ra rằng trả đồ uống đã pha thì cộng lại nguyên liệu. Phiếu DISCARD/NO_RESTOCK không được gửi stockItems.

Mode EXCHANGE cần thêm `replacementLines` theo cấu trúc dòng POS. BE báo `returnValueVnd`, `replacementValueVnd`, `differenceVnd = replacementValueVnd - returnValueVnd`. Khi hoàn tất, cần thêm quyền `payments.collect`, `shiftId` và `replacementPayment: { method: "CASH" | "CARD" | "BANK_TRANSFER", tenderedVnd? }`. Contract hiện tại hoàn phần gốc và thu **toàn bộ giá trị đơn thay thế** thành hai bút toán trong cùng transaction; `differenceVnd` dùng đối chiếu chênh lệch, không phải số tiền đầu vào payment mới. Giá thay đổi sau khi tạo phiếu sẽ chặn hoàn tất để kiểm tra lại.

BE điều phối refund qua cùng dịch vụ hoàn tiền hiện có. FE **không gọi thêm** `/payments/:id/refunds` cho cùng phiếu sau `/returns/:id/complete`. Chi tiết có `pendingSteps` (DECISION, SETTLEMENT hoặc mảng rỗng), `refundIds`, `replacementOrderId`, `stockMovements` và `history`. Audit ghi CREATED/APPROVED/REJECTED/COMPLETED một lần cho mỗi chuyển trạng thái thành công.

Tiền hoàn báo cáo theo business_date của đơn gốc, kể cả hoàn vào ngày khác. Đổi/trả tách biệt khỏi trả NCC và khiếu nại. Thanh toán/hoàn vẫn là hệ thống mô phỏng hiện hành; không gọi cổng tài chính thật.

## Migration, kiểm thử và việc FE cần nối

Áp dụng migration của nhánh trước khi chạy API mới; chạy `npm.cmd run db:generate` sau pull. Nhánh có migration sales returns `202612260001`, và ba migration `202612270002`–`202612270004` cho version/mã người duyệt, giảm thủ công và idempotency phiếu trả. Không chạy seed demo để thay migration trên dữ liệu thật.

Kiểm thử dùng PostgreSQL tạm qua `npm.cmd run test:integration`. Các ca mới tập trung ở `tests/integration/backend-operations.integration.test.ts`; stock issue/return/exchange ở `order-stock.integration.test.ts`. Không cần thay database triển khai để chạy các test này.

Kiểm chứng 28/12/2026 sau khi merge PR #22: **138 unit test** và **268 integration test / 20 file** đạt; lint, typecheck và build đạt. PostgreSQL tạm áp dụng thành công toàn bộ **23 migration**. Đã kiểm tra đổi ca/retry giỏ giữ, branch-only cashier, quyền bị thu hồi sau chuyển chi nhánh, từ chối/gửi lại bàn giao, version quầy, cấu hình/giới hạn giảm thủ công, hóa đơn/báo cáo/hoàn khác ngày, đổi món và RESTOCK có kiểm nhận/chống gửi lặp. Chưa chạy migration trên database triển khai và chưa kiểm chứng R2/SMTP ngoài.

FE cần gửi expectedShiftId, bỏ workaround ẩn payment/reconciliation cho assignment chi nhánh, dùng danh sách reviewer và snapshot mã nhân viên, nối reject, gửi version/lý do của quầy, nối Sales policy/M01 và sáu thao tác đổi/trả. M05/M06/M07 từ main đã có sẵn và được giữ khi merge. Cấu hình R2/SMTP thật và các nhu cầu VAT/quà SKU riêng/công nợ/thiết bị/P2 vẫn cần phạm vi hoặc thiết lập môi trường tương ứng.
