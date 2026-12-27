# PA — Payment giả lập

Đọc cùng [chuẩn BE](../../backend-standards/README.md) và [Order](../order/README.md).
Triển khai trên `origin/main` có OR, PM và RP ngày 19/12/2026. Cả hai FE hiện còn dùng store/mock trong trình duyệt; module này cung cấp API để thay thế phần mock đó khi tích hợp FE.

## Phạm vi

- Tiền mặt/COD: nhân viên xác nhận đã thu; BE kiểm tra ca, quyền và tính tiền thừa.
- `BANK_TRANSFER`: phiên chuyển khoản giả lập, QR và link mở giao diện do BE phục vụ.
- `CARD`, `MOMO`: cũng là giả lập, dùng cùng giao diện kiểm thử; tên enum giữ tương thích dữ liệu hiện tại. Không có SDK, tài khoản nhận tiền thật, webhook ngân hàng hoặc ví điện tử.
- Lịch sử từng lần thử, poll trạng thái, hủy lần thử, xác minh bởi quản lý, hoàn tiền giả lập và đối chiếu ca.

Tất cả response PA ghi `simulated: true`. `SUCCEEDED` chỉ có nghĩa hệ thống mô phỏng đã xác nhận, không chứng minh một chuyển khoản ngoài hệ thống.

## Chạy BE

Thêm vào `.env` (đã có trong `.env.example`):

```dotenv
PAYMENT_MOCK_ENABLED=true
PAYMENT_PUBLIC_URL=http://localhost:3000
PAYMENT_TTL_MINUTES=15
```

```sh
npm run db:deploy
npm run db:generate
npm run dev
```

`db:deploy` áp dụng migration mới; không reset dữ liệu. Chỉ chạy với database phát triển đã cấu hình đúng. Runtime role phải được cấp quyền DML cho bảng `refunds` mới, như các bảng nghiệp vụ khác. Migration chặn Data API của Supabase (`anon`, `authenticated`) đọc bảng này.

Mở `http://localhost:3000/docs`, nhóm **PA - Payments (simulated)**. Nếu đổi port, cập nhật `PAYMENT_PUBLIC_URL`. Để quét QR trên điện thoại, đặt URL thành IP LAN/domain truy cập được tới BE; `localhost` trên điện thoại không trỏ về máy chạy BE. Giá trị này là origin HTTP(S), không có path hay dấu `/` cuối. Khi proxy TLS, dùng origin HTTPS công khai.

Mặc định cấu hình trong code tắt mock; file mẫu bật để test. Khi tắt, trang mock/API mô phỏng trả 404 và tạo đơn trả trước online bị từ chối. Thu tiền mặt, xem lịch sử và xác nhận nhân viên vẫn hoạt động.

## Luồng online bằng QR/link

1. Quote rồi `POST /api/v1/orders` như OR, với `paymentMethod: "BANK_TRANSFER"` hoặc `"MOMO"`. Đơn có tiền phải trả bắt đầu `AWAITING_PAYMENT/UNPAID`; chưa xuất hiện trong hàng đợi pha chế. Đơn 0đ được đánh dấu đã thanh toán, không cần tạo giao dịch PA.
2. Lưu `data.paymentAccessToken` từ response tạo đơn. Khách vãng lai gửi qua header `X-Order-Token`; khách đăng nhập có thể dùng Bearer token của chính mình. Không dùng mã đơn/điện thoại chưa xác thực làm quyền truy cập.
3. `POST /api/v1/orders/{orderId}/payments`, body `{"method":"BANK_TRANSFER"}`, header `Idempotency-Key` là UUID mới cho lần thử. BE lấy số tiền từ đơn; client không gửi số tiền.
4. Response có `data.id`, `checkoutUrl`, `qrContent` (nội dung để FE tự render QR) và `qrDataUrl` (PNG base64 để dùng trực tiếp cho `<img>`). QR chứa link trang giả lập, không phải VietQR/chỉ dẫn chuyển tiền thật.
5. Mở `checkoutUrl` hoặc quét QR. Trang BE hiển thị đơn, phương thức, số tiền, nội dung demo, đếm ngược và ba nút **Đã chuyển tiền · Thành công**, **Mô phỏng thất bại**, **Hủy thanh toán**. Chỉ mở link không tự xác nhận.
6. FE poll `GET /api/v1/payments/{paymentId}` mỗi 3–5 giây với Bearer hoặc `X-Order-Token`. Kiểm tra **`data.status`**, không suy ra thành công chỉ từ HTTP 200.
7. Khi `SUCCEEDED`, BE cập nhật đơn và giao dịch trong cùng transaction. Đơn online chuyển `PENDING_CONFIRMATION/PAID`, bắt đầu thời hạn xác nhận OR từ thời điểm thanh toán thành công. Nhân viên tiếp nhận/pha chế/giao hàng như trước.

Hủy/thất bại chỉ kết thúc **lần thử**; đơn vẫn chờ và có thể tạo phiên mới bằng UUID mới trước hạn của đơn ban đầu. Đơn hết hạn được sweeper OR hủy với `PAYMENT_EXPIRED`, giải phóng promotion và đóng phiên chờ. Sau khi đơn hết hạn, cần đặt đơn mới. Hạn xác nhận online sau thanh toán vẫn theo `ORDER_CONFIRM_TIMEOUT_MINUTES`.

Khả năng truy cập của khách vãng lai nằm trong `paymentAccessToken`; chỉ response tạo/replay đơn trả token đó. Không đưa token vào query string. Link checkout đặt capability riêng của giao dịch sau `#`, và JS gửi token trong JSON khi đọc/xác nhận. Trang không tải script/CDN bên ngoài và không log token.

## POS và tiền mặt

Luồng POS hiện tại vẫn thu ngay khi `POST /pos/orders`. Muốn tạo đơn rồi thanh toán qua PA, thêm:

```json
{ "payment": { "method": "CASH", "defer": true } }
```

Đây là phần `payment` trong body tạo đơn OR đầy đủ. Với QR tại quầy, chọn `BANK_TRANSFER` và `defer: true`.

Đơn POS có `defer` bắt đầu `AWAITING_PAYMENT/UNPAID`. Tạo phiên qua `POST /orders/{id}/payments`. Nhân viên phải có `payments.collect`, đúng chi nhánh và ca mở. `shiftId` có thể lấy mặc định từ đơn POS; đơn online do nhân viên thu phải gửi ca mở cụ thể.

Với tiền mặt, gọi `POST /payments/{id}/confirm`:

```json
{ "outcome": "SUCCEEDED", "tenderedVnd": 100000, "note": "Đã nhận tiền mặt" }
```

BE tính `changeVnd = tenderedVnd - amountVnd`. Thiếu tiền trả 422, không thay đổi đơn/giao dịch. Thành công chuyển đơn POS sang `CONFIRMED/PAID`. `POS_STAFF` chỉ thu tại quầy được phân công; nếu phân công chỉ có chi nhánh (`terminalId = null`) thì thu được ở ca của mọi quầy thuộc chi nhánh đó (POS-TERM-02, mỗi chi nhánh chỉ có một quầy hiện hành). Cùng quy tắc cho hoàn tiền theo ca và `GET /cash-shifts/{id}/reconciliation`. Quản lý thu trong chi nhánh được phân công. Ca đã đóng không được thu thêm; hủy phiên cũ rồi tạo lại với ca mở hợp lệ nếu đơn còn hạn.

Chuyển khoản cũng có thể do nhân viên xác nhận qua `/confirm`. `/verify` dành cho `BRANCH_MANAGER`, bắt buộc ghi `note`, cùng quy tắc trạng thái/ca và có audit. Không có quyền admin thu tiền tại quầy; ADMIN có quyền đọc/hoàn tiền.

COD vẫn tự thu khi nhân viên hoàn tất giao hàng như OR cũ. Nếu đã thu qua PA, OR không tạo thêm giao dịch thu. Lần thử PA còn chờ được đóng nếu OR thu COD trực tiếp.

## API và quyền

Mọi URL trong bảng có prefix `/api/v1`.

| Method | URL                                | Mục đích                                                             |
| ------ | ---------------------------------- | -------------------------------------------------------------------- |
| POST   | `/orders/{id}/payments`            | Tạo phiên chờ, trả link/QR với phương thức điện tử                   |
| GET    | `/orders/{id}/payments`            | Lịch sử từng lần thử và các khoản hoàn                               |
| GET    | `/payments/{id}`                   | Poll trạng thái, kèm QR và khoản hoàn                                |
| POST   | `/payments/{id}/confirm`           | Nhân viên/quản lý đúng phạm vi xác nhận                              |
| POST   | `/payments/{id}/verify`            | Quản lý xác minh, bắt buộc ghi chú                                   |
| POST   | `/payments/{id}/cancel`            | Chủ đơn/nhân viên hủy lần thử chờ                                    |
| POST   | `/payments/{id}/mock`              | Capability riêng + cờ bật mock; đọc trạng thái hoặc mô phỏng kết quả |
| POST   | `/payments/{id}/refunds`           | Quản lý/ADMIN hoàn tiền giả lập                                      |
| GET    | `/cash-shifts/{id}/reconciliation` | Đối chiếu thu/hoàn theo phương thức và tiền mặt dự kiến              |

Trang HTML nằm ở `/payments/mock/{paymentId}#token`, ngoài prefix API.

Các API ghi cần `Origin` thuộc `CORS_ORIGINS` và `X-Requested-With: MilktyWay`. Endpoint `/mock` còn chấp nhận origin của `PAYMENT_PUBLIC_URL` để trang BE tự gọi được API. Mọi request `/mock` cần capability hợp lệ, kể cả đọc. GET lịch sử/poll cần quyền chủ đơn hoặc `payments.read` trong chi nhánh. ID ngoài phạm vi trả 404.

## Hoàn tiền và đối chiếu

`POST /payments/{id}/refunds` cần UUID `Idempotency-Key`, body `amountVnd` nguyên VND dương và `reason` không rỗng. Chỉ hoàn giao dịch `SUCCEEDED`. Đơn đã hoàn thành có thể hoàn một phần/toàn phần. Đơn đang xử lý phải hoàn toàn bộ số còn lại; giao dịch đó đồng thời hủy đơn, đóng yêu cầu hủy và giải phóng promotion. Luồng này cũng giải quyết `OR_REFUND_REQUIRED` khi ca thu đã đóng.

Tiền mặt/COD bắt buộc gửi `shiftId` của ca đang chi trả; hoàn bằng phương thức điện tử không bắt buộc có ca. Không sửa/xóa giao dịch thu ban đầu. Tổng hoàn không vượt số đã thu, kể cả nhiều request đồng thời. Đơn nhận `PARTIALLY_REFUNDED`/`REFUNDED`. Hoàn toàn bộ thu hồi điểm EARN một lần; hoàn một phần giữ điểm cho tới khi hoàn toàn bộ. Mỗi khoản hoàn ở phiên bản này được xử lý tức thời trong hệ thống giả lập, không có trạng thái chờ nhà cung cấp/ngưỡng duyệt bổ sung.

Đối chiếu PA tính theo **ca ghi nhận giao dịch**. Tiền mặt dự kiến = đầu ca + CASH/COD thành công − CASH/COD hoàn trong ca. Chuyển khoản/thẻ không cộng vào tiền mặt. Giao dịch `VOIDED` hiển thị riêng và không tính doanh thu thu tiền. Đối chiếu không sửa số tiền đóng ca của BR.

RP hiện có quy ước báo cáo riêng dựa trên đơn `COMPLETED`; các tổng hợp đó chưa khấu trừ ledger refund mới của PA. Dùng lịch sử PA và `/reconciliation` để kiểm tra thu/hoàn. Đơn online đã thu và không được tiếp nhận kịp có thể được OR void khi không gắn ca hoặc ca còn mở; nếu ca đã đóng, quản lý dùng API hoàn toàn bộ thay vì void ca cũ.

## Nhất quán và lỗi chính

- Tạo/hoàn cùng UUID + nội dung + actor: trả bản ghi cũ (200), không thu/hoàn lại. Khác nội dung: `PA_IDEMPOTENCY_CONFLICT`.
- Một đơn chỉ có một phiên `PENDING` (partial unique index): `PA_PENDING_EXISTS` nếu tạo thêm.
- Kết quả kết thúc không thể đổi; bấm cùng kết quả nhiều lần an toàn. Thành công cập nhật payment, order, timeline và audit trong cùng serializable transaction có retry hữu hạn.
- `PA_ORDER_NOT_PAYABLE`: đơn đã thu/đã kết thúc/0đ; `PA_EXPIRED`: quá hạn đơn; phiên quá hạn trả trạng thái `FAILED/PAYMENT_EXPIRED`.
- `PA_INSUFFICIENT_CASH`, `PA_SHIFT_REQUIRED`, `PA_SHIFT_CLOSED`, `PA_METHOD_MISMATCH`: kiểm tra tiền, ca và phương thức.
- `PA_REFUND_EXCEEDS_PAYMENT`, `PA_REFUND_NOT_ALLOWED`: khoản hoàn không hợp lệ.

Không gửi `amountVnd`, `status`, `createdById`, thông tin tài khoản nhận thật vào API tạo payment; schema chỉ nhận các trường được công bố.

## Kiểm thử

```sh
npm run typecheck
npm run lint
npm test
npm run test:integration
npm run build
```

Integration dùng PostgreSQL tạm, áp dụng toàn bộ migration và chạy với role runtime hạn chế quyền; không đụng DB trong `.env`. Test PA kiểm tra QR/link, capability, chi nhánh, bấm đồng thời, retry, tiền mặt, đối chiếu, xác minh, hoàn vượt số thu và hết hạn. [payment.http](payment.http) có walkthrough cho REST Client; dùng Scalar cũng được.

## Customer return integration

Luồng đổi/trả theo dòng đã có 6 API công khai cho FE, gồm báo lượng được trả, tạo/tra cứu/duyệt/hoàn tất phiếu. Xem [hợp đồng và ví dụ](../order/10-fe-operations-handoff.md). `POST /returns` bắt buộc UUID `Idempotency-Key`; lịch sử, người xử lý và các liên kết hoàn tiền/đơn thay thế được trả trong chi tiết phiếu. Thu ngân chỉ được phân công chi nhánh có thể thu/đối soát tại quầy hiện hành khi có đúng quyền; ca chờ bàn giao không nhận thu/hoàn tiền mặt hay đơn POS mới, và mở lại bình thường sau khi bị trả phiếu.

Call `paymentService.settleCustomerReturn` after the Order module approves a return. Pass the payment ID, immutable return ID, integer refund amount, reason, cash shift when applicable, and approved stock rows. Each stock row gives the original issued lot ID and a decimal quantity. For a stock-only return, call `recordCustomerReturnStock` with the order ID and the same return and stock identifiers. Use the same stock rows on retry or across payments for a single return. The refund and stock posting are atomic for a single payment. The stock posting is recorded once per return, and cumulative restock is limited to stock issued to the order.
