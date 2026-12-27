# Order (OR) — Hợp đồng API

Thuộc [đặc tả Order](README.md). Đường dẫn gốc `/api/v1`. Tham số đường dẫn là UUID, trừ chỗ ghi `{idOrCode}`.

## 1. Quy ước

Giống [CA §1](../catalog/03-api-contract.md):

**Định dạng phản hồi**
- Thành công: `{ "data": … }`; danh sách thêm `"meta": { "page", "pageSize", "total" }`.
- Lỗi: `{ "error": { "code", "message", "details"?, "requestId" } }`. `message` là câu tiếng Việt; FE xử lý theo `code`.
- `422 VALIDATION_ERROR` kèm `details[].path`.

**Dữ liệu**
- Tiền: field kết thúc bằng `Vnd`, số nguyên.
- Thời gian: ISO 8601 UTC.

**Xác thực**
- Route nhân viên: `Authorization: Bearer <accessToken>` của phiên `STAFF`. Route ghi cần thêm `Origin` hợp lệ và `X-Requested-With: MilktyWay`.
- Route khách: `Authorization: Bearer <accessToken>` của phiên `CUSTOMER` (lấy sau `/customers/otp/verify`).
- Route công khai (Q1, C1): không bắt buộc token; nếu có token khách thì được ưu đãi hội viên. C1 là route ghi nên vẫn cần `Origin` + `X-Requested-With`. Cả hai bị giới hạn tần suất theo IP.

**Tạo đơn (C1, S1)**
- Bắt buộc header `Idempotency-Key`: UUID do FE sinh **một lần cho mỗi lần bấm đặt**. Bấm lại sau khi lỗi mạng thì giữ nguyên khóa; giỏ đổi thì sinh khóa mới.

**Chuyển trạng thái**
- Gửi kèm `expectedStatus`; trạng thái hiện tại khác thì `409 OR_STATUS_CHANGED`.

## 2. Danh sách endpoint

| Mã | Method | Đường dẫn | Quyền | Mục đích |
|---|---|---|---|---|
| **Công khai / khách** | | | | |
| Q1 | POST | `/orders/quote` | công khai (token khách hoặc nhân viên tùy chọn) | Báo giá đơn |
| C1 | POST | `/orders` | công khai (token khách tùy chọn) | Đặt đơn online |
| C2 | GET | `/customers/me/orders?tab=&page=&pageSize=` | phiên khách | Đơn của tôi |
| C3 | GET | `/customers/me/orders/{orderId}` | phiên khách | Chi tiết + lịch sử |
| C4 | POST | `/customers/me/orders/{orderId}/cancel-requests` | phiên khách | Gửi yêu cầu hủy |
| **Nhân viên** | | | | |
| S1 | POST | `/pos/orders` | `orders.pos` | Lập đơn tại quầy/mang đi và thu tiền |
| S2 | GET | `/orders` | `orders.read` | Danh sách đơn |
| S3 | GET | `/orders/{idOrCode}` | `orders.read` | Chi tiết đơn |
| S4 | POST | `/orders/{orderId}/accept` | `orders.online` | Nhận đơn online |
| S5 | POST | `/orders/{orderId}/reject` | `orders.online` | Từ chối đơn online |
| S6 | POST | `/orders/{orderId}/progress` | `orders.kitchen` | start / ready / complete / dispatch |
| S7 | POST | `/orders/{orderId}/cancel` | `orders.cancel` | Hủy đơn (BR-12, BR-13) |
| S8 | GET | `/kitchen/queue?branchId=` | `orders.kitchen` | Hàng đợi pha chế |
| S9 | GET | `/orders/counts?branchId=` | `orders.read` | Đếm theo trạng thái (badge, polling) |
| S10 | GET | `/order-cancel-requests?branchId=&status=&page=&pageSize=` | `orders.cancel` | Danh sách yêu cầu hủy |
| S11 | POST | `/order-cancel-requests/{requestId}/approve` | `orders.cancel` | Duyệt yêu cầu hủy |
| S12 | POST | `/order-cancel-requests/{requestId}/reject` | `orders.cancel` | Từ chối yêu cầu hủy |

## 3. Đối tượng dùng chung

### 3.1 Dòng đầu vào `OrderLineInput`

Giống dòng báo giá CA, thêm `note`:

```json
{ "variantId": "uuid", "quantity": 2,
  "options": [ { "optionValueId": "uuid", "quantity": 1 } ],
  "note": "Ít ngọt",
  "clientUnitPriceVnd": 57000 }
```

- `options` có thể bỏ trống: BE tự áp mặc định đường/đá.
- `clientUnitPriceVnd` là tùy chọn: giá FE đang hiển thị, để BE báo `priceChanged`.
- `note` là tùy chọn, tối đa 200 ký tự.

### 3.2 Đơn `Order` (nhân viên)

```json
{
  "id": "uuid", "code": "CN01-261204-0012", "queueNumber": 12,
  "branch": { "id": "uuid", "code": "CN01", "name": "MilktyWay – Bến Nghé" },
  "channel": "COUNTER",
  "status": "CONFIRMED", "preparation": "WAITING", "delivery": "PICKUP",
  "cancelReason": null, "cancelNote": null,
  "paymentMethod": "CASH", "paymentStatus": "PAID",
  "customer": { "id": "uuid", "name": "Nguyễn An", "phone": "0903123456", "tier": "GOLD" },
  "recipient": null,
  "note": "",
  "items": [
    { "id": "uuid", "lineNo": 1, "variantId": "uuid", "productId": "uuid",
      "productCode": "TS01", "productName": "Trà sữa trân châu", "productType": "DRINK",
      "sku": "TS01-L", "sizeCode": "L", "quantity": 2,
      "options": [
        { "optionValueId": "uuid", "optionGroupCode": "SUGAR", "code": "50", "name": "50%",
          "quantity": 1, "unitPriceVnd": 0, "isDefaultApplied": true },
        { "optionValueId": "uuid", "optionGroupCode": "TOPPING", "code": "BLACK_PEARL", "name": "Trân châu đen",
          "quantity": 1, "unitPriceVnd": 5000, "isDefaultApplied": false } ],
      "comboItems": [],
      "note": "", "basePriceVnd": 45000, "unitPriceVnd": 50000, "lineTotalVnd": 100000, "discountVnd": 5000 } ],
  "subtotalVnd": 100000, "memberDiscountVnd": 5000, "shippingFeeVnd": 0, "totalVnd": 95000,
  "payments": [
    { "id": "uuid", "method": "CASH", "status": "SUCCEEDED", "amountVnd": 95000,
      "tenderedVnd": 100000, "changeVnd": 5000, "shiftId": "uuid",
      "createdAt": "2026-12-04T02:15:00.000Z", "completedAt": "2026-12-04T02:15:00.000Z" } ],
  "pendingCancelRequest": null,
  "timeline": [
    { "fromStatus": null, "toStatus": "CONFIRMED", "actorType": "STAFF", "actorId": "uuid",
      "reason": "CREATED", "note": "", "at": "2026-12-04T02:15:00.000Z" } ],
  "terminalId": "uuid", "shiftId": "uuid", "createdById": "uuid",
  "createdAt": "2026-12-04T02:15:00.000Z", "confirmedAt": "2026-12-04T02:15:00.000Z",
  "readyAt": null, "completedAt": null, "cancelledAt": null,
  "confirmDueAt": null, "paymentDueAt": null
}
```

**Giá trị và quy tắc của các field**
- `preparation`: `WAITING` | `PREPARING` | `READY` | `null`.
- `delivery`: `PICKUP` | `WAITING` | `DELIVERING` | `DELIVERED` | `null`.
- Hai field trên được suy ra theo bảng ở [01 §4](01-requirements.md#4-máy-trạng-thái), không lưu trong DB.
- `customer` là `null` với khách vãng lai tại quầy.
- `recipient` chỉ có ở đơn `ONLINE`: `{ "name", "phone", "address" }`.
- `pendingCancelRequest` có dạng `{ id, reason, createdAt }` hoặc `null`.

### 3.3 Đơn `CustomerOrder` (khách)

Giống `Order`, nhưng **bỏ** các field: `customer.id`, `terminalId`, `shiftId`, `createdById`, `timeline[].actorId`, `payments[].shiftId` (BR-22).

Thêm hai field:
- `cancelRequest`: yêu cầu gần nhất, `{ id, status, reason, reviewNote, createdAt, reviewedAt }` hoặc `null`;
- `canRequestCancel`: boolean, theo BR-15.

## 4. Báo giá — Q1 `POST /orders/quote`

Request:

```json
{ "branchId": "uuid", "channel": "ONLINE",
  "lines": [ { "variantId": "uuid", "quantity": 2, "options": [ { "optionValueId": "uuid" } ] } ],
  "customerPhone": "0903123456" }
```

- `channel` nhận `COUNTER`, `TAKEAWAY` hoặc `ONLINE`. Nó quyết định giới hạn số lượng (BR-04) và phí giao (BR-08).
- `customerPhone` **chỉ dùng được khi gọi bằng token nhân viên** (tra hội viên tại quầy). Gửi kèm mà không có token nhân viên thì `403 AUTH_FORBIDDEN`.
- Với `ONLINE`, nếu request có token khách và khách là hội viên thì được ưu đãi.

Response `200`:

```json
{ "data": {
  "branchId": "uuid", "channel": "ONLINE", "pricedAt": "2026-12-04T02:15:00.000Z",
  "isValid": true,
  "lines": [ { "index": 0, "status": "OK", "errors": [], "priceChanged": false,
               "quantity": 2, "lineTotalVnd": 114000, "snapshot": { "…": "giống P3 của CA" } } ],
  "member": { "customerId": "uuid", "name": "Nguyễn An", "tier": "VIP", "points": 1250 },
  "subtotalVnd": 114000, "memberDiscountVnd": 11400, "shippingFeeVnd": 15000, "totalVnd": 117600
} }
```

- `member` là `null` khi không có hội viên.
- Tại quầy, nếu SĐT không phải hội viên, response vẫn có `member: null`. FE hiển thị "Khách vãng lai".
- Dòng lỗi giữ nguyên mã lỗi của CA (`CA_OPTION_UNAVAILABLE`, …). Q1 **không** trả lỗi HTTP vì dòng lỗi; `isValid = false` là đủ.
- Lỗi HTTP: `404 CA_BRANCH_NOT_FOUND`; `422 VALIDATION_ERROR` (số lượng ngoài giới hạn của kênh, quá 50 dòng).

## 5. Đặt đơn online — C1 `POST /orders`

Header: `Idempotency-Key: <uuid>`, `Origin`, `X-Requested-With: MilktyWay`, `Authorization` (tùy chọn).

```json
{ "branchId": "uuid",
  "lines": [ { "variantId": "uuid", "quantity": 2, "options": [], "note": "" } ],
  "recipient": { "name": "Nguyễn Minh Anh", "phone": "0901111111", "address": "12 Nguyễn Huệ, Quận 1" },
  "note": "Gọi trước khi giao",
  "paymentMethod": "COD",
  "expectedTotalVnd": 117600 }
```

**Xử lý (một transaction Serializable):**
1. Kiểm tra chi nhánh (BR-03).
2. Báo giá lại (Q1) và so với `expectedTotalVnd` (BR-10).
3. Đếm số đơn đang chờ tiếp nhận.
4. Lấy mã đơn.
5. Ghi đơn, các dòng, tùy chọn và sự kiện `null → PENDING_CONFIRMATION`.

**Response:**
- `201`: `{ "data": CustomerOrder }`.
- Gửi lại cùng `Idempotency-Key` với cùng nội dung: `200` cùng đơn đó.

| Lỗi | Khi nào |
|---|---|
| `400 OR_IDEMPOTENCY_KEY_REQUIRED` | Thiếu header hoặc không phải UUID |
| `409 OR_IDEMPOTENCY_CONFLICT` | Khóa đã dùng với nội dung khác |
| `404 CA_BRANCH_NOT_FOUND` | Chi nhánh không tồn tại hoặc ngừng hoạt động |
| `409 OR_BRANCH_NOT_ACCEPTING_ONLINE` | `acceptsOnline = false` |
| `409 OR_BRANCH_BUSY` | Đã đủ `maxPendingOnline` đơn chờ |
| `422 OR_LINES_INVALID` | Có dòng không hợp lệ; `details.lines` giống `lines` của Q1 |
| `409 OR_TOTAL_CHANGED` | Tổng khác `expectedTotalVnd`; `details.quote` là báo giá mới |
| `422 OR_PAYMENT_METHOD_INVALID` | Phương thức không phải `COD` (OR-1) |

## 6. Phía khách

### C2 `GET /customers/me/orders`

**Query:**
- `tab=ACTIVE | COMPLETED | CANCELLED`, mặc định `ACTIVE`. `ACTIVE` là mọi trạng thái chưa kết thúc.
- `page`, `pageSize` (mặc định 20).

**Phạm vi:** đơn có `customerId` là khách hoặc `recipientPhone` trùng SĐT khách (BR-21). Mới nhất trước.

**Response:**
- `data`: danh sách tóm tắt `{ id, code, branch, status, paymentMethod, paymentStatus, totalVnd, itemCount, firstItemName, createdAt, hasPendingCancelRequest }`.
- `meta`: `{ page, pageSize, total, counts: { ACTIVE, COMPLETED, CANCELLED } }`.

### C3 `GET /customers/me/orders/{orderId}`

Trả `CustomerOrder`. Đơn ngoài phạm vi → `404 RESOURCE_NOT_FOUND`, không phải 403, để không lộ việc đơn có tồn tại.

### C4 `POST /customers/me/orders/{orderId}/cancel-requests`

Body: `{ "reason": "Đặt nhầm chi nhánh" }`, 10–500 ký tự.

Response `201`: `CustomerOrder` đã kèm `cancelRequest` mới.

| Lỗi | Khi nào |
|---|---|
| `409 OR_CANCEL_NOT_ALLOWED` | Đơn không ở `PENDING_CONFIRMATION`/`CONFIRMED` |
| `409 OR_CANCEL_REQUEST_PENDING` | Đã có yêu cầu đang chờ |

## 7. Phía nhân viên

### S1 `POST /pos/orders`

Header: `Idempotency-Key`, `Origin`, `X-Requested-With`, `Authorization`.

```json
{ "terminalId": "uuid", "channel": "COUNTER",
  "lines": [ { "variantId": "uuid", "quantity": 2, "options": [], "note": "Để topping riêng" } ],
  "customerPhone": "0903123456", "customerName": "",
  "note": "",
  "payment": { "method": "CASH", "tenderedVnd": 100000 },
  "expectedTotalVnd": 95000 }
```

- `channel`: `COUNTER` hoặc `TAKEAWAY`.
- `payment.method`: `CASH`, `CARD` hoặc `BANK_TRANSFER`. `tenderedVnd` bắt buộc với `CASH` và bị bỏ qua với hai phương thức còn lại.
- `customerPhone` là tùy chọn, dùng để tra hội viên.
- `customerName` là tùy chọn. BE dùng tên hội viên nếu tìm thấy, nếu không thì dùng giá trị gửi lên; FE tự hiển thị "Khách vãng lai" khi rỗng.

**Response:**
- `201`: `{ "data": Order }`, kèm `payments[0]` có `changeVnd`.
- Gửi lại cùng khóa và cùng nội dung: `200`.

**POS-TERM-04 · `expectedShiftId` (UUID, tùy chọn).** FE gửi ID ca mà thu ngân đã xác nhận. Trong giao dịch tạo đơn, BE khóa dòng ca đang mở của quầy (`FOR UPDATE`) rồi mới kiểm tra, nên thao tác đóng ca hoặc gửi bàn giao không chen vào giữa lúc kiểm tra và lúc ghi đơn. Ca khác `expectedShiftId` thì trả `409 OR_SHIFT_NOT_OPEN`. Ca đang chờ bàn giao thì **luôn** bị từ chối, có hay không có `expectedShiftId`. Áp dụng cho cả đơn mới và đơn chuyển từ giỏ giữ. Nếu đơn đã ghi ở ca A nhưng mất phản hồi, gửi lại cùng `Idempotency-Key` và cùng nội dung sẽ trả đơn cũ (`200`) kể cả khi đã sang ca B.

| Lỗi | Khi nào |
|---|---|
| `403 AUTH_FORBIDDEN` | Không có quyền `orders.pos` hoặc không được phân công chi nhánh của quầy |
| `409 OR_TERMINAL_MISMATCH` | Phân công gắn quầy khác `terminalId` |
| `409 OR_SHIFT_NOT_OPEN` | Quầy không có ca đang mở, ca đang chờ bàn giao, hoặc ca đang mở khác `expectedShiftId` (POS-TERM-04). `details: { currentShiftId, handoverPending }`. Không ghi gì: đơn, khoản thu, lượt dùng mã, giỏ giữ |
| `422 OR_PAYMENT_INSUFFICIENT` | `tenderedVnd < totalVnd` |
| `400`/`409 OR_IDEMPOTENCY_*`, `422 OR_LINES_INVALID`, `409 OR_TOTAL_CHANGED` | Như C1 |

### S2 `GET /orders`

**Query:**
- `branchId` (ADMIN có thể bỏ trống; người khác bị giới hạn trong chi nhánh được phân công);
- `status`: một hoặc nhiều, ngăn bởi dấu phẩy;
- `channel`, `paymentStatus`;
- `preparation` (`WAITING`, `PREPARING`, `READY`) và `delivery` (`PICKUP`, `WAITING`, `DELIVERING`, `DELIVERED`): lọc theo hai trục suy ra từ `status` (01 §4). BE tự đổi ra `status` theo kênh (`PICKUP` chỉ có ở đơn tại quầy, `WAITING` của giao nhận chỉ có ở đơn online); dùng chung được với `status`, `channel`;
- `shiftId`: đơn POS bán trong một ca (đơn online không có ca);
- `from`, `to`: ngày `YYYY-MM-DD` theo giờ VN, lọc theo `createdAt`;
- `q`: khớp `code`, SĐT khách/người nhận, tên khách/người nhận;
- `sort=-createdAt` (mặc định) hoặc `createdAt`, `-totalVnd`;
- `page`, `pageSize`.

**Response:** `data` gồm phần tóm tắt `{ id, code, queueNumber, branch, channel, status, preparation, delivery, paymentMethod, paymentStatus, customerName, customerPhone, recipientName, totalVnd, shiftId, itemCount, hasPendingCancelRequest, createdAt }`, cùng `meta` phân trang.

### S3 `GET /orders/{idOrCode}`

Trả `Order`. Tham số không phải UUID thì tìm theo `code`. Ngoài phạm vi chi nhánh → `404`.

### S4 `POST /orders/{orderId}/accept`

Body: `{ "expectedStatus": "PENDING_CONFIRMATION" }`. Response: `Order`.

| Lỗi | Khi nào |
|---|---|
| `409 OR_STATUS_CHANGED` | Trạng thái hiện tại khác `expectedStatus` |
| `409 OR_CONFIRMATION_EXPIRED` | Đã quá `confirmDueAt` |

### S5 `POST /orders/{orderId}/reject`

Body: `{ "expectedStatus": "PENDING_CONFIRMATION", "note": "Hết trân châu" }` (note 3–500 ký tự). Đơn chuyển `CANCELLED` với `STORE_REJECTED`.

### S6 `POST /orders/{orderId}/progress`

Body: `{ "action": "START", "expectedStatus": "CONFIRMED" }`.

| `action` | Từ | Sang | Kênh |
|---|---|---|---|
| `START` | `CONFIRMED` | `PREPARING` | mọi kênh |
| `READY` | `PREPARING` | `READY` | mọi kênh |
| `COMPLETE` | `READY` | `COMPLETED` | `COUNTER`, `TAKEAWAY` |
| `DISPATCH` | `READY` | `DELIVERING` | `ONLINE` |
| `COMPLETE` | `DELIVERING` | `COMPLETED` | `ONLINE`; COD tạo khoản thu (BR-14) |

- Khi đơn sang `COMPLETED`: tích điểm theo BR-20.
- Lỗi: `409 OR_STATUS_CHANGED`; `409 OR_INVALID_TRANSITION` khi `action` không hợp với trạng thái hoặc kênh.

### S7 `POST /orders/{orderId}/cancel`

Body: `{ "expectedStatus": "CONFIRMED", "reason": "OUT_OF_STOCK", "note": "Hết trà đào" }`.
- `reason`: `STORE_CANCELLED`, `OUT_OF_STOCK` hoặc `DELIVERY_FAILED`.
- `note`: 3–500 ký tự.

**Tác dụng:**
- Áp BR-13 cho khoản thu.
- Yêu cầu hủy đang chờ (nếu có) chuyển `REJECTED` với ghi chú hệ thống.
- Ghi sự kiện và audit `ORDER_CANCELLED` (kèm `ORDER_PAYMENT_VOIDED` nếu hủy khoản thu).

| Lỗi | Khi nào |
|---|---|
| `403 OR_CANCEL_FORBIDDEN` | NV POS hủy đơn đã vào pha chế, hoặc dùng `DELIVERY_FAILED` ngoài trạng thái `DELIVERING` |
| `409 OR_REFUND_REQUIRED` | Đơn đã thu tiền nhưng ca đã đóng |
| `409 OR_STATUS_CHANGED` | Trạng thái hiện tại khác `expectedStatus` |

### S8 `GET /kitchen/queue?branchId=`

`branchId` bắt buộc với ADMIN; người khác mặc định lấy chi nhánh được phân công. Đơn `CONFIRMED`, `PREPARING`, `READY`, xếp theo `confirmedAt` tăng dần (cũ nhất trước).

```json
{ "data": [
  { "id": "uuid", "code": "CN01-261204-0012", "queueNumber": 12, "channel": "ONLINE",
    "status": "PREPARING", "confirmedAt": "…", "waitingMinutes": 7, "note": "",
    "items": [ { "id": "uuid", "productName": "Trà sữa trân châu", "sizeCode": "L", "quantity": 2,
                 "optionSummary": "50% · Vừa đá · Trân châu đen", "note": "",
                 "variantId": "uuid", "options": [ { "optionValueId": "uuid", "quantity": 1 } ],
                 "recipe": {
                   "perCup": [ { "inventoryItemId": "uuid", "code": "NL-002", "name": "Bột sữa",
                                 "kind": "RAW", "unitCode": "g", "quantity": "35.000" } ],
                   "steps": [ "Đong cốt trà theo định mức." ], "complete": true } } ] } ],
  "meta": { "generatedAt": "…" } }
```

- `optionSummary` do BE ghép sẵn theo thứ tự nhóm.
- `recipe` là định mức cho **một ly** của dòng món: lấy từ công thức `APPROVED` hiện hành của đúng size đó, đã áp hệ số đường/đá và cộng topping. FE nhân với số ly đang pha (cột "Cần đong N ly").
  - `kind`: `RAW` = **F0** (nguyên liệu dùng trực tiếp), `PREPARED` = **F1** (bán thành phẩm làm tại quán), `PACKAGING` = bao bì.
  - `complete = false` khi món hoặc topping chưa có công thức đã duyệt; `perCup` khi đó chỉ có phần tìm được.
  - Công thức là **từng size**, nên không có "chuẩn M rồi nhân hệ số L": cột FE nên là "Định mức/ly".
- `variantId` và `options` vẫn giữ để FE gọi `POST /catalog/requirements` khi cần.
- KDS **không gộp đơn**; mỗi đơn một thẻ.

### S9 `GET /orders/counts?branchId=`

`{ "data": { "PENDING_CONFIRMATION": 2, "CONFIRMED": 3, "PREPARING": 1, "READY": 0, "DELIVERING": 1, "pendingCancelRequests": 1 } }`.

Dùng để polling badge "Đơn online chờ nhận". Đề xuất FE gọi mỗi 15 giây.

### S10–S12 Yêu cầu hủy

**S10:** danh sách `{ id, order: { id, code, status, totalVnd }, reason, status, createdAt, reviewedById, reviewedAt, reviewNote }`. Mặc định `status=PENDING`.

**S11 duyệt:**
- Body `{ "note": "" }`.
- Đơn chuyển `CANCELLED` với `CUSTOMER_REQUEST`; áp BR-13.
- Lỗi: `409 OR_CANCEL_NOT_ALLOWED` nếu đơn đã vào pha chế; `409 OR_INVALID_STATE` nếu yêu cầu không còn `PENDING`.

**S12 từ chối:**
- Body `{ "note": "Đơn đã pha xong" }`, bắt buộc.
- Đơn không đổi trạng thái.

## 8. OR-2 (dự kiến, chưa triển khai)

| Method | Đường dẫn | Mục đích |
|---|---|---|
| POST | `/orders` với `paymentMethod: MOMO \| BANK_TRANSFER` | Tạo đơn `AWAITING_PAYMENT`, `paymentDueAt = now + 15'`, tạo phiên QR đầu tiên |
| POST | `/customers/me/orders/{id}/payments` | Tạo phiên QR mới (5 phút) khi phiên trước hết hạn hoặc thất bại; trả `{ paymentId, qrContent, expiresAt }` |
| GET | `/customers/me/orders/{id}/payments/current` | Poll trạng thái phiên (FE gọi mỗi 3 giây) |
| POST | `/customers/me/orders/{id}/payments/current/cancel` | Khách hủy phiên |
| POST | `/payments/mock/{paymentId}/succeed` | Giả lập cổng báo thành công (chỉ bật ở môi trường dev/demo) |
| POST | `/customers/me/orders/{id}/complaints` · `GET/POST /complaints…` | Khiếu nại: `OPEN → IN_PROGRESS → RESOLVED`, có phản hồi cho khách |

Khách vãng lai cần trả trước thì phải đăng nhập OTP trước khi đặt, vì các endpoint phiên thanh toán nằm dưới `/customers/me`.

## 9. Realtime

OR-1 dùng **polling**:
- KDS (S8) và badge đơn chờ (S9): mỗi 15 giây;
- trang chi tiết đơn của khách (C3): mỗi 30 giây.

SSE theo chi nhánh để dành cho sau, khi có thời gian.

## 10. Port nội bộ

OR dùng từ module khác:

```ts
// modules/catalog — đã có
CatalogPricingPort.priceLines({ branchId, lines, at }): Promise<PricedLine[]>

// OR tự đọc qua repository của mình (bảng do BR sở hữu, chỉ đọc)
findBranch(branchId)                // isActive, acceptsOnline, maxPendingOnline, code
findOpenShift(terminalId)           // ca đang mở của quầy
```

OR cung cấp cho module khác (export ở `modules/order/index.ts`):

```ts
export interface OrderReadPort {
  /** PA dùng để hoàn tiền theo dòng; RP dùng cho báo cáo. */
  findOrder(orderId: string): Promise<OrderView | null>;
}
/** Gọi trong transaction của OR khi đơn COMPLETED; IN sẽ đăng ký để trừ kho. */
export type OrderCompletedHandler = (event: { orderId: string; branchId: string; completedAt: Date }) => Promise<void>;
```

## 11. Mã lỗi

| HTTP | Mã | Khi nào |
|---|---|---|
| 400 | `OR_IDEMPOTENCY_KEY_REQUIRED` | Thiếu hoặc sai định dạng `Idempotency-Key` |
| 403 | `AUTH_FORBIDDEN` | Thiếu quyền, ngoài phạm vi chi nhánh, gửi `customerPhone` khi không phải nhân viên |
| 403 | `OR_CANCEL_FORBIDDEN` | Vai trò không được hủy ở trạng thái này (BR-12) |
| 404 | `RESOURCE_NOT_FOUND` | Không có đơn/yêu cầu, hoặc ngoài phạm vi xem |
| 404 | `CA_BRANCH_NOT_FOUND` | Chi nhánh không tồn tại hoặc ngừng hoạt động |
| 409 | `OR_IDEMPOTENCY_CONFLICT` | Khóa đã dùng với nội dung khác |
| 409 | `OR_BRANCH_NOT_ACCEPTING_ONLINE` | Chi nhánh tạm ngừng nhận đơn online |
| 409 | `OR_BRANCH_BUSY` | Chi nhánh đã đủ số đơn chờ |
| 409 | `OR_TOTAL_CHANGED` | Tổng tiền đã đổi; `details.quote` |
| 409 | `OR_TERMINAL_MISMATCH` | Quầy khác quầy được phân công |
| 409 | `OR_SHIFT_NOT_OPEN` | Quầy chưa mở ca |
| 409 | `OR_STATUS_CHANGED` | `expectedStatus` không khớp |
| 409 | `OR_INVALID_TRANSITION` | Hành động không hợp với trạng thái/kênh |
| 409 | `OR_CONFIRMATION_EXPIRED` | Nhận đơn sau hạn |
| 409 | `OR_CANCEL_NOT_ALLOWED` | Đơn không còn được hủy theo yêu cầu khách |
| 409 | `OR_CANCEL_REQUEST_PENDING` | Đã có yêu cầu hủy đang chờ |
| 409 | `OR_REFUND_REQUIRED` | Đơn đã thu tiền, ca đã đóng; phải hoàn qua PA |
| 409 | `OR_INVALID_STATE` | Yêu cầu hủy không còn `PENDING` |
| 409 | `OR_CONCURRENT_UPDATE` | Xung đột transaction sau 3 lần thử; thử lại |
| 422 | `OR_LINES_INVALID` | Có dòng không hợp lệ; `details.lines` |
| 422 | `OR_PAYMENT_INSUFFICIENT` | Tiền khách đưa không đủ |
| 422 | `OR_PAYMENT_METHOD_INVALID` | Phương thức không hợp với kênh/giai đoạn |
| 422 | `VALIDATION_ERROR` | Sai schema |
| 429 | `AUTH_RATE_LIMITED` | Vượt giới hạn tần suất (route công khai), mã dùng chung với module auth |
