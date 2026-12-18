# Order (OR) — Dữ liệu seed, test nghiệm thu, việc FE phải sửa

Thuộc [đặc tả Order](README.md). Seed của OR chạy **sau** seed catalog (`scripts/seed/order.seed.ts`, gọi từ `scripts/seed.ts`) và phải chạy lại được nhiều lần (idempotent).

## 1. Dữ liệu seed

### 1.1 Quầy POS (module BR, tạo nếu chưa có)

Mỗi chi nhánh **một quầy** (nhóm chốt 18/12/2026): CN01–CN12 đều có đúng quầy `Q1`. FE tự chọn quầy duy nhất của chi nhánh, nhân viên không phải chọn. DB đã seed trước ngày đó có thêm `Q2`, `Q3`: seed chuyển chúng sang `isActive = false` (không xóa, để giữ lịch sử ca và đơn), trừ quầy còn ca đang mở.

Ca tiền mặt **không** seed, vì ca cần người mở là tài khoản thật. QLCN mở ca qua `POST /cash-shifts/open` (module BR) sau khi chạy `npm run provision:staff`.

### 1.2 Khách hàng và điểm

| SĐT | Tên | Hội viên (`joinedAt`) | Điểm (1 dòng `ADJUST` "Điểm khởi tạo") | Hạng |
|---|---|---|---|---|
| `0900000001` | Khách hàng demo | có | 1250 | VIP |
| `0900000002` | Nguyễn Minh Anh | có | 250 | SILVER |
| `0900000003` | Trần Quốc Bảo | có | 0 (không có dòng) | BRONZE |
| `0901111111` | Lê Hoàng Yến | **không** (đã xác thực, chưa đăng ký) | — | — |

SĐT `0900000001`, `0900000002` khớp hội viên demo của Customer FE.

### 1.3 Đơn mẫu

Tất cả là đơn `ONLINE`, `COD` của **CN01**, có địa chỉ giao chung `12 Nguyễn Huệ, Phường Bến Nghé, Quận 1`. Giá và snapshot tính bằng chính `priceLines` của CA và `computeTotals` của OR. Mỗi đơn có `Idempotency-Key` cố định `seed-order-0001`… nên chạy lại seed không tạo trùng.

| Key | Khách / người nhận | Dòng | Trạng thái | Ghi chú |
|---|---|---|---|---|
| `seed-order-0001` | 0900000002 / chính khách | TS01-L × 2 + BLACK_PEARL; TT01-M × 1 | `CONFIRMED` | |
| `seed-order-0002` | khách vãng lai / 0901111111 | TS05-M × 2 | `PREPARING` | |
| `seed-order-0003` | 0900000001 / chính khách | CB01-ONE × 1 | `READY` | |
| `seed-order-0004` | khách vãng lai / 0902222222 | TS04-M × 2 | `DELIVERING` | |
| `seed-order-0005` | 0900000002 / chính khách | TS01-M × 2; TT01-M × 1 | `COMPLETED`, `PAID` | Có khoản thu COD và điểm `EARN` |
| `seed-order-0006` | khách vãng lai / 0904444444 | TS06-M × 1 | `CANCELLED` `STORE_REJECTED` | |
| `seed-order-0007` | 0900000001 / chính khách | TT03-M × 1 | `CONFIRMED` | Có yêu cầu hủy `PENDING` |

CN01 đang khóa TS03 và TT02 (seed catalog), nên đơn mẫu tránh hai món này.

**Không seed đơn `PENDING_CONFIRMATION`**, vì tác vụ quét sẽ hủy nó sau 5 phút. Muốn thử luồng tiếp nhận thì đặt đơn mới từ Customer FE.

## 2. Test nghiệm thu

Mỗi AT là một `it(...)` trong `tests/integration/order*.integration.test.ts`. Các quy tắc tính tiền còn có unit test riêng cho hàm domain thuần.

| AT | Bối cảnh | Hành động | Kết quả mong đợi |
|---|---|---|---|
| AT-OR-01 | Seed | Q1 `ONLINE`, CN03, TS01-L × 2 + BLACK_PEARL + EGG_PUDDING, không token | `subtotalVnd` 114.000, `memberDiscountVnd` 0, `shippingFeeVnd` 15.000, `totalVnd` 129.000 |
| AT-OR-02 | Seed | Như AT-OR-01, có token khách 0900000001 (VIP) | `member.tier` `VIP`, ưu đãi 11.400, tổng 117.600 |
| AT-OR-03 | Seed | Q1 `ONLINE`, tạm tính 150.000 | `shippingFeeVnd` 0 |
| AT-OR-04 | Seed | Q1 có `customerPhone` nhưng không có token nhân viên | `403 AUTH_FORBIDDEN` |
| AT-OR-05 | Seed | Q1 `COUNTER` bằng token POS, `customerPhone` 0900000002 (SILVER), tạm tính 78.000 | ưu đãi 5.000, phí giao 0, tổng 73.000 |
| AT-OR-06 | Unit test hàm ưu đãi | GOLD, tạm tính 33.333; BRONZE, tạm tính 1.000 | GOLD: 5% × 33.333 = 1.666,65 → làm tròn 1.667. BRONZE: 2.000 nhưng không vượt tạm tính → 1.000 |
| AT-OR-07 | Seed | C1 COD, CN03, khách vãng lai, `expectedTotalVnd` đúng | `201`, `PENDING_CONFIRMATION`, `UNPAID`, mã `CN03-yyMMdd-0001`, `queueNumber` 1, có `confirmDueAt`, lịch sử 1 sự kiện |
| AT-OR-08 | AT-OR-07 | Gửi lại cùng `Idempotency-Key`, cùng body | `200`, cùng `id`; DB vẫn 1 đơn |
| AT-OR-09 | AT-OR-07 | Cùng khóa, khác số lượng | `409 OR_IDEMPOTENCY_CONFLICT` |
| AT-OR-10 | Seed | C1 với `expectedTotalVnd` sai | `409 OR_TOTAL_CHANGED`, `details.quote.totalVnd` đúng; không tạo đơn |
| AT-OR-11 | CN03 `acceptsOnline = false` | C1 | `409 OR_BRANCH_NOT_ACCEPTING_ONLINE` |
| AT-OR-12 | CN03 `maxPendingOnline = 1`, đã có 1 đơn chờ | C1 | `409 OR_BRANCH_BUSY` |
| AT-OR-13 | Seed, CN02 khóa TS01 | C1 có TS01-M | `422 OR_LINES_INVALID`, `details.lines[0].errors[0].code` `CA_PRODUCT_UNAVAILABLE` |
| AT-OR-14 | Quầy CN01-Q1 chưa mở ca | S1 bằng POS1 | `409 OR_SHIFT_NOT_OPEN` |
| AT-OR-15 | QLCN mở ca CN01-Q1 | S1 `COUNTER`, `CASH`, `tenderedVnd` 100.000, tổng 95.000 | `201`, `CONFIRMED`, `PAID`, `preparation` `WAITING`, `delivery` `PICKUP`; khoản thu `SUCCEEDED` có `changeVnd` 5.000 và `shiftId` của ca |
| AT-OR-16 | Như AT-OR-15 | `tenderedVnd` 90.000 | `422 OR_PAYMENT_INSUFFICIENT` |
| AT-OR-17 | POS2 (CN02) | S1 với quầy của CN01 | `403 AUTH_FORBIDDEN` |
| AT-OR-18 | Đơn AT-OR-07 | S4 bằng POS của CN03 | `CONFIRMED`, `confirmedAt` có giá trị; QLCN gọi S4 → `403` (QLCN không có `orders.online`) |
| AT-OR-19 | Đơn chờ, đồng hồ qua `confirmDueAt` | S4 | `409 OR_CONFIRMATION_EXPIRED`; chạy tác vụ quét → `CANCELLED` `CONFIRMATION_TIMEOUT`, sự kiện `actorType` `SYSTEM` |
| AT-OR-20 | Đơn chờ | S5 có ghi chú | `CANCELLED` `STORE_REJECTED`; audit `ORDER_CANCELLED` |
| AT-OR-21 | Đơn quầy AT-OR-15 | S6 START → READY → COMPLETE | `COMPLETED`, lịch sử 4 sự kiện; S8 không còn đơn này |
| AT-OR-22 | Đơn online đã nhận, khách 0900000002 | S6 START → READY → DISPATCH → COMPLETE | Khoản thu `COD` `SUCCEEDED` = tổng, `PAID`; điểm `EARN` = `floor(total/10000)`; gọi COMPLETE lần nữa → `409` và vẫn chỉ 1 dòng điểm |
| AT-OR-23 | Đơn đang `PREPARING` | S6 START với `expectedStatus` `CONFIRMED` | `409 OR_STATUS_CHANGED` |
| AT-OR-24 | Đơn quầy `CONFIRMED`, ca còn mở | S7 bằng POS, `STORE_CANCELLED` | `CANCELLED`; khoản thu `VOIDED`; `paymentStatus` `VOIDED`; audit `ORDER_PAYMENT_VOIDED` |
| AT-OR-25 | Đơn quầy `PREPARING` | S7 bằng POS | `403 OR_CANCEL_FORBIDDEN`; bằng QLCN → `CANCELLED` |
| AT-OR-26 | Đơn quầy `CONFIRMED`, ca đã đóng | S7 bằng QLCN | `409 OR_REFUND_REQUIRED`; đơn không đổi |
| AT-OR-27 | Đơn online `DELIVERING` | S7 bằng POS với `DELIVERY_FAILED` | `CANCELLED` `DELIVERY_FAILED`; `paymentStatus` vẫn `UNPAID` |
| AT-OR-28 | Khách 0900000002, đơn `CONFIRMED` của mình | C4 → S12 từ chối → C4 lần nữa → S11 duyệt | Lần 1 tạo `PENDING`; C4 khi đang chờ → `409 OR_CANCEL_REQUEST_PENDING`; sau từ chối gửi lại được; duyệt → `CANCELLED` `CUSTOMER_REQUEST` |
| AT-OR-29 | Yêu cầu hủy đang chờ, đơn đã `PREPARING` | S11 | `409 OR_CANCEL_NOT_ALLOWED`; S12 được |
| AT-OR-30 | Khách 0900000001 | C2 | Gồm đơn đặt bằng tài khoản và đơn khách vãng lai có `recipientPhone` 0900000001; `meta.counts` đúng; không có đơn của người khác |
| AT-OR-31 | Khách 0900000001 | C3 với đơn của khách khác | `404`; response hợp lệ không chứa `terminalId`, `createdById`, `actorId` |
| AT-OR-32 | Seed CN01 | S8 bằng POS CN01 | Chỉ đơn `CONFIRMED`/`PREPARING`/`READY` của CN01, cũ nhất trước, có `optionSummary` |
| AT-OR-33 | QLCN CN02 | S3 với đơn CN01 | `404` |
| AT-OR-34 | 2 request C1 song song cho CN03 có `maxPendingOnline = 1` | | Đúng 1 đơn được tạo, request kia `409 OR_BRANCH_BUSY` hoặc `OR_CONCURRENT_UPDATE` |
| AT-OR-35 | 2 đơn cùng ngày ở CN01 | | Mã `…-0001`, `…-0002`; sang ngày mới (giờ VN) quay lại `0001` |

## 3. Việc FE phải sửa

### 3.1 Customer FE (`MilktyWay-Customer-FE`)

| Việc | Chi tiết |
|---|---|
| Lớp HTTP | `transport.ts`: bóc `{data}`, đọc `error.code` và `error.message`; gửi `Authorization: Bearer` của phiên khách thay cho cookie |
| Báo giá | Thay `getTotals` và `/cart/quote` bằng Q1 (`channel: "ONLINE"`). Dòng gửi `variantId` + `optionValueId` (lấy từ menu CA), không gửi `"50%"`, `"Vừa đá"`, tên topping |
| Đặt đơn | C1 với `Idempotency-Key` sinh một lần mỗi lần bấm; disable nút khi đang gửi. Xử lý `OR_TOTAL_CHANGED` bằng cách hiện báo giá mới và hỏi khách đặt lại; `OR_BRANCH_BUSY` / `OR_BRANCH_NOT_ACCEPTING_ONLINE` thì gợi ý chi nhánh khác |
| Mã đơn | Bỏ `IV-<uuid>` tự sinh; hiển thị `code`. Ô khiếu nại nhập `code` |
| Trạng thái | Bỏ `CANCEL_REQUESTED`: dùng `cancelRequest.status` / `hasPendingCancelRequest`. Thêm nhãn cho `cancelReason`. Thêm `AWAITING_PAYMENT` khi làm OR-2 |
| Yêu cầu đổi đơn | Bỏ lựa chọn "Yêu cầu đổi đơn" (D-O9) |
| Tra cứu | `/tra-cuu` dùng OTP thật (`/customers/otp/*`), xong gọi C2/C3. Đơn khách vãng lai hiện ra nếu SĐT người nhận trùng |
| Chi nhánh | `open` → `isActive`; dùng `acceptsOnline` để tắt chọn và hiện "Tạm ngừng nhận đơn online" |
| Bỏ code giả | Nút "Demo Next Step", `advanceOrderStatus`, tích điểm phía client, `mockOrders` |
| Lỗi hiện có | `loadOrders()` làm mất `memberPhone`/`branchId`/`customerId` (tự hết khi chuyển sang API) |

### 3.2 QLY FE (`Milkty-Way-FrontEnd`)

| Việc | Chi tiết |
|---|---|
| Lớp HTTP | Bóc `{data}`; hiển thị `error.message`; xử lý theo `error.code` (`OR_STATUS_CHANGED`, `OR_TOTAL_CHANGED`, `OR_IDEMPOTENCY_CONFLICT`) |
| POS báo giá | Thay `quotePromotionCheckout` bằng Q1 (`COUNTER`/`TAKEAWAY`, `customerPhone`). **Bỏ ô "Giảm giá (%)" và "Thuế VAT (%)"** (D-O4, D-O5); hiển thị `member` và `memberDiscountVnd` từ response |
| POS tạo đơn | Thay `createPosOrder` bằng S1. `checkoutId` dùng làm `Idempotency-Key`. Gửi `terminalId` của quầy đang đứng; `expectedTotalVnd` lấy từ Q1 |
| Dòng đơn | Thay `productId: "TS01"` + chuỗi tùy chọn bằng `variantId` + `optionValueId` từ menu CA. Ghi chú dòng giữ nguyên (`note`) |
| Mã đơn | `DH-00126` → `code`; route bill dùng `?orderId={code}` (S3 nhận cả id và code) |
| Trạng thái | 3 trục `payment` / `preparation` / `delivery` lấy từ `paymentStatus`, `preparation`, `delivery` trong response. `payment: "paid"` ↔ `PAID`. Lọc danh sách bằng `status` |
| KDS | Thay `loadPreparationQueue` bằng S8, `changePreparation` bằng S6 (`START`/`READY`/`COMPLETE`, đơn online thêm `DISPATCH`). Giữ polling 15 giây. Định lượng gọi `POST /catalog/requirements` với `variantId` + `options` của dòng |
| Đơn online | Màn mới "Đơn online chờ nhận": S2 `status=PENDING_CONFIRMATION` + S4/S5, badge từ S9; màn "Yêu cầu hủy" dùng S10–S12. Chỉ NV POS thấy nút nhận/từ chối |
| Hủy | Nút hủy trên chi tiết đơn (S7) với lý do. Bỏ loại khiếu nại "Hủy trước pha" trong màn đổi trả |
| Đơn giữ | Giữ nguyên trong localStorage. Khi khôi phục thì gọi lại Q1 |
| Bảng hạng | Màn Hội viên sửa theo D-O5 (Thành viên −2.000 / Bạc −5.000 / Vàng −5% / VIP −10%) |
| Chưa nối | Đổi trả (chờ PA), hóa đơn tạo tay (bỏ), "Xuất dữ liệu" (chờ RP) |
