# Order (OR) — Yêu cầu

Thuộc [đặc tả Order](README.md).

## 1. Phạm vi

**Trong phạm vi (OR-1):**
- báo giá đơn;
- đơn **tại quầy** (`COUNTER`) và **mang đi** (`TAKEAWAY`) do NV POS lập và thu tiền ngay;
- đơn **online giao hàng** (`ONLINE`) trả bằng **COD**;
- tiếp nhận / từ chối đơn online;
- hàng đợi pha chế (KDS);
- giao hàng do nhân viên chi nhánh thực hiện;
- hủy đơn từ phía cửa hàng; yêu cầu hủy của khách;
- tự hủy đơn online quá hạn;
- lịch sử trạng thái;
- danh sách và chi tiết đơn cho nhân viên; "đơn của tôi" cho khách;
- ưu đãi hạng hội viên; tích điểm khi hoàn tất.

**OR-2 (sau):** trả trước MoMo/chuyển khoản giả lập; khiếu nại.

**Ngoài phạm vi:**
- đổi trả, hoàn tiền một phần/có duyệt, đối soát (module PA);
- mã khuyến mãi, đổi điểm (module PM);
- trừ kho (module IN);
- bán offline / đồng bộ (không có module SY);
- đơn sỉ, hóa đơn tạo tay;
- đến lấy, hẹn giờ, phí giao theo khu vực;
- tích hợp đối tác giao hàng;
- đơn giữ của POS (FE tự lưu trong localStorage).

## 2. Thuật ngữ

| Thuật ngữ | Ý nghĩa |
|---|---|
| Kênh (`channel`) | `COUNTER` tại quầy, `TAKEAWAY` mang đi, `ONLINE` đặt qua web khách hàng (giao tận nơi). Dùng lại enum `SalesChannel` đã có ở CA |
| Trạng thái (`status`) | Trạng thái tổng của đơn, xem §4 |
| Trạng thái thanh toán (`paymentStatus`) | Bản tóm tắt trên đơn: `UNPAID`, `PAID`, `VOIDED`, `PARTIALLY_REFUNDED`, `REFUNDED`. Chi tiết từng khoản nằm ở bảng `payments` |
| Khoản thanh toán (`payment`) | Một lần thu tiền (hoặc một phiên QR ở OR-2) gắn với đơn. Bảng thuộc module PA, tạo sớm |
| Hủy khoản thu (void) | Đơn tại quầy bị hủy **trong cùng ca đang mở**: khoản thu chuyển `VOIDED`, tiền trả lại khách ngay tại quầy; không cần quy trình hoàn tiền |
| Báo giá đơn | Giá từng dòng (từ CA) + ưu đãi hội viên + phí giao → tổng tiền |
| Snapshot dòng | Dữ liệu chụp lại lúc đặt: mã, tên, SKU, size, giá từng tùy chọn, thành phần combo. Không đổi khi menu đổi |
| Mã đơn (`code`) | `CN01-261204-0012`: mã chi nhánh, ngày theo giờ VN, số tăng dần trong ngày của chi nhánh |
| Số gọi món (`queueNumber`) | Số cuối của mã đơn (`12`), dùng để gọi khách và hiển thị ở KDS |
| Yêu cầu hủy | Bản ghi khách gửi để xin hủy đơn; đơn giữ nguyên trạng thái cho tới khi cửa hàng duyệt |
| Hạn tiếp nhận (`confirmDueAt`) | Thời điểm đơn online `PENDING_CONFIRMATION` tự hủy nếu chưa được nhận |
| Hội viên | Khách có `joinedAt`. Hạng tính từ **số dư điểm** |

## 3. Yêu cầu chức năng

Ưu tiên: **M** = bắt buộc trong OR-1, **S** = nên có (OR-2).

| Mã | Yêu cầu | Ưu tiên | Tiêu chí chấp nhận |
|---|---|---|---|
| OR-FR-01 | Báo giá đơn | M | Trả giá từng dòng, ưu đãi hội viên, phí giao, tổng; báo lỗi theo dòng như CA; không lưu gì |
| OR-FR-02 | Lập đơn tại quầy / mang đi | M | NV POS của chi nhánh, trên một quầy có ca đang mở; thu tiền mặt / thẻ / chuyển khoản ngay; đơn sinh ra ở `CONFIRMED` và `PAID`, vào KDS |
| OR-FR-03 | Đặt đơn online COD | M | Khách (có hoặc không đăng nhập) đặt cho một chi nhánh đang nhận online và chưa quá tải; đơn ở `PENDING_CONFIRMATION`, `UNPAID` |
| OR-FR-04 | Chống tạo trùng | M | Theo `Idempotency-Key`: lặp lại cùng nội dung thì trả đơn cũ, khác nội dung thì `409` |
| OR-FR-05 | Kiểm tra lại giá khi đặt | M | BE tính lại; khác `expectedTotalVnd` thì `409 OR_TOTAL_CHANGED` kèm báo giá mới; không tạo đơn |
| OR-FR-06 | Tiếp nhận / từ chối đơn online | M | NV POS của chi nhánh; từ chối bắt buộc có lý do |
| OR-FR-07 | Tự hủy đơn online quá hạn | M | `PENDING_CONFIRMATION` quá `confirmDueAt` thì `CANCELLED` + `CONFIRMATION_TIMEOUT`; chậm nhất 1 phút sau hạn |
| OR-FR-08 | Hàng đợi pha chế | M | Đơn `CONFIRMED`, `PREPARING`, `READY` của một chi nhánh, xếp **cũ nhất trước**; mỗi đơn có số gọi món, các dòng và tùy chọn, thời gian chờ |
| OR-FR-09 | Cập nhật pha chế và bàn giao | M | Bắt đầu pha → xong → bàn giao (tại quầy/mang đi) hoặc bắt đầu giao → đã giao (online); gửi kèm trạng thái mong đợi, lệch thì `409` |
| OR-FR-10 | Ghi nhận thu COD | M | Đơn COD chuyển `COMPLETED` thì tạo khoản thu COD bằng tổng tiền, `paymentStatus = PAID` |
| OR-FR-11 | Giao thất bại | M | Đơn `DELIVERING` → `CANCELLED` + `DELIVERY_FAILED`, bắt buộc ghi chú |
| OR-FR-12 | Hủy từ phía cửa hàng | M | Theo BR-12; ghi lịch sử và audit; xử lý khoản thu theo BR-13 |
| OR-FR-13 | Yêu cầu hủy của khách | M | Khách gửi khi đơn `PENDING_CONFIRMATION` hoặc `CONFIRMED`, tối đa một yêu cầu đang chờ; nhân viên duyệt hoặc từ chối |
| OR-FR-14 | Lịch sử trạng thái | M | Mỗi lần chuyển trạng thái ghi một sự kiện: từ → sang, ai (nhân viên/khách/hệ thống), lúc nào, lý do |
| OR-FR-15 | Danh sách và chi tiết đơn (nhân viên) | M | Lọc theo chi nhánh, trạng thái, kênh, trạng thái thanh toán, khoảng ngày; tìm theo mã đơn / SĐT / tên khách; phân trang; tra theo `id` hoặc `code` |
| OR-FR-16 | Đơn của tôi (khách) | M | Theo phiên OTP; gồm đơn có `customerId` là mình hoặc SĐT người nhận trùng; lọc theo tab đang xử lý / hoàn tất / đã hủy |
| OR-FR-17 | Ưu đãi hạng hội viên | M | BE tự tính theo BR-06; tại quầy tra theo SĐT khách đưa; online chỉ khi khách đã đăng nhập và là hội viên |
| OR-FR-18 | Tích điểm | M | Đơn có hội viên chuyển `COMPLETED` và `PAID` thì cộng `floor(totalVnd / 10000)` điểm, đúng một lần |
| OR-FR-19 | Trả trước MoMo/chuyển khoản giả lập | S | D-O2; xem 03 §8 |
| OR-FR-20 | Khiếu nại | S | Khách gửi cho đơn của mình; QLCN/NV POS xử lý; xem 03 §8 |

## 4. Máy trạng thái

```
ONLINE trả trước (OR-2):  AWAITING_PAYMENT ──(thanh toán thành công)──▶ PENDING_CONFIRMATION
ONLINE COD:                                                              PENDING_CONFIRMATION
                                                                                │ accept (NV POS)
COUNTER / TAKEAWAY (đã thu tiền khi tạo) ─────────────────────────────────▶ CONFIRMED
                                                                                │ start
                                                                            PREPARING
                                                                                │ ready
                                                                              READY
                                         COUNTER/TAKEAWAY: complete ◀──────────┴──────────▶ ONLINE: dispatch
                                                     │                                          │
                                                     ▼                                      DELIVERING
                                                 COMPLETED ◀───────────── complete ─────────────┘

Mọi trạng thái chưa kết thúc ──(theo BR-12)──▶ CANCELLED (+ cancelReason)
```

| Hành động | Từ | Sang | Ai | Ghi chú |
|---|---|---|---|---|
| `create` (POS) | — | `CONFIRMED` | POS_STAFF | Thu tiền cùng giao dịch |
| `create` (online COD) | — | `PENDING_CONFIRMATION` | Khách / khách vãng lai | Đặt `confirmDueAt = now + 5 phút` |
| `create` (online trả trước, OR-2) | — | `AWAITING_PAYMENT` | Khách | Đặt `paymentDueAt = now + 15 phút` |
| `paymentSucceeded` (OR-2) | `AWAITING_PAYMENT` | `PENDING_CONFIRMATION` | Hệ thống | Đặt `confirmDueAt` |
| `accept` | `PENDING_CONFIRMATION` | `CONFIRMED` | POS_STAFF | Từ chối nếu đã quá `confirmDueAt` |
| `reject` | `PENDING_CONFIRMATION` | `CANCELLED` (`STORE_REJECTED`) | POS_STAFF | Bắt buộc lý do |
| `start` | `CONFIRMED` | `PREPARING` | POS_STAFF, BRANCH_MANAGER | |
| `ready` | `PREPARING` | `READY` | POS_STAFF, BRANCH_MANAGER | |
| `complete` | `READY` (COUNTER/TAKEAWAY) | `COMPLETED` | POS_STAFF, BRANCH_MANAGER | Bàn giao tại quầy |
| `dispatch` | `READY` (ONLINE) | `DELIVERING` | POS_STAFF, BRANCH_MANAGER | |
| `complete` | `DELIVERING` (ONLINE) | `COMPLETED` | POS_STAFF, BRANCH_MANAGER | COD: ghi khoản thu (BR-14) |
| `cancel` | xem BR-12 | `CANCELLED` | POS_STAFF, BRANCH_MANAGER | Bắt buộc lý do |
| `approveCancelRequest` | `PENDING_CONFIRMATION`, `CONFIRMED` | `CANCELLED` (`CUSTOMER_REQUEST`) | POS_STAFF, BRANCH_MANAGER | |
| `expireConfirmation` | `PENDING_CONFIRMATION` | `CANCELLED` (`CONFIRMATION_TIMEOUT`) | Hệ thống | |
| `expirePayment` (OR-2) | `AWAITING_PAYMENT` | `CANCELLED` (`PAYMENT_EXPIRED`) | Hệ thống | |

**Trạng thái suy ra cho QLY** (trả kèm trong API, không lưu):

| `status` | `preparation` | `delivery` |
|---|---|---|
| `AWAITING_PAYMENT`, `PENDING_CONFIRMATION` | `null` | `null` |
| `CONFIRMED` | `WAITING` | `PICKUP` (quầy/mang đi) · `WAITING` (online) |
| `PREPARING` | `PREPARING` | như trên |
| `READY` | `READY` | như trên |
| `DELIVERING` | `null` | `DELIVERING` |
| `COMPLETED` | `null` | `DELIVERED` |
| `CANCELLED` | `null` | `null` |

## 5. Quy tắc nghiệp vụ

| Mã | Quy tắc |
|---|---|
| BR-01 | **Kênh và người tạo.** `COUNTER`/`TAKEAWAY` chỉ do POS_STAFF tạo qua route POS. `ONLINE` chỉ qua route khách hàng (có hoặc không có phiên khách). Nhân viên không tạo đơn online thay khách. |
| BR-02 | **Điều kiện đơn tại quầy.** Người tạo có phân công đang hiệu lực tại chi nhánh. `terminalId` gửi lên phải thuộc chi nhánh đó; nếu phân công có gắn quầy thì phải đúng quầy đó. Quầy đang hoạt động và có **đúng một ca đang mở**. Khoản thu được gắn vào ca đó. |
| BR-03 | **Điều kiện đơn online.** Chi nhánh `isActive` và `acceptsOnline`. Số đơn `PENDING_CONFIRMATION` của chi nhánh `< maxPendingOnline`, nếu không thì `409 OR_BRANCH_BUSY`. Có người nhận: tên 1–80, SĐT `^0[0-9]{9}$` (chuẩn hóa: bỏ khoảng trắng/dấu, `+84…` → `0…`), địa chỉ 10–300; ghi chú ≤ 300. |
| BR-04 | **Dòng đơn.** 1–50 dòng. Mỗi dòng như dòng báo giá CA (`variantId`, `quantity`, `options[]`) cộng `note` ≤ 200. Số lượng: `ONLINE` 1–20, `COUNTER`/`TAKEAWAY` 1–99. Dòng phải qua kiểm tra của CA (còn bán tại chi nhánh, tùy chọn hợp lệ, có giá). Bất kỳ dòng `INVALID` nào → `422 OR_LINES_INVALID` kèm lỗi từng dòng. Không gộp dòng trùng. |
| BR-05 | **Tạm tính.** `subtotalVnd = Σ lineTotalVnd` lấy từ CA (`unitPriceVnd × quantity`). |
| BR-06 | **Ưu đãi hội viên.** Hạng theo số dư điểm: `≥1000` VIP, `≥500` GOLD, `≥200` SILVER, còn lại BRONZE. Mức giảm: BRONZE 2.000đ, SILVER 5.000đ, GOLD 5%, VIP 10%. `memberDiscountVnd = min(subtotalVnd, flat + round(subtotalVnd × percent / 100))`. Chỉ áp khi có hội viên (`joinedAt` khác null): tại quầy thì hội viên tìm theo SĐT khách đưa; online thì là khách đang đăng nhập. Hạng và mức giảm được **chụp lại** trên đơn. |
| BR-07 | **Phân bổ ưu đãi xuống dòng.** `memberDiscountVnd` chia cho các dòng theo tỷ lệ `lineTotalVnd`, làm tròn lũy kế để tổng các dòng đúng bằng tổng ưu đãi (dòng cuối nhận phần dư). Lưu ở `order_items.discountVnd`; PA dùng khi hoàn theo dòng. |
| BR-08 | **Phí giao.** Chỉ `ONLINE`: `shippingFeeVnd = subtotalVnd >= 150000 ? 0 : 15000` (tính trên tạm tính trước ưu đãi). Quầy/mang đi = 0. Cấu hình bằng `ORDER_SHIPPING_FEE_VND` và `ORDER_FREE_SHIPPING_FROM_VND`. |
| BR-09 | **Tổng.** `totalVnd = max(0, subtotalVnd − memberDiscountVnd + shippingFeeVnd)`. Giá đã gồm VAT; không có dòng thuế. |
| BR-10 | **Kiểm tra tổng.** Request tạo đơn có `expectedTotalVnd`; khác `totalVnd` BE vừa tính thì `409 OR_TOTAL_CHANGED`, `details.quote` là báo giá mới. Dòng có `priceChanged` của CA cũng bị coi là lệch. |
| BR-11 | **Thu tiền tại quầy.** Phương thức `CASH`, `CARD`, `BANK_TRANSFER`. `CASH`: `tenderedVnd ≥ totalVnd`, `changeVnd = tenderedVnd − totalVnd`. `CARD`/`BANK_TRANSFER`: không gửi `tenderedVnd`, số thu = `totalVnd`, không xác minh với ngân hàng. Khoản thu `SUCCEEDED` tạo cùng transaction với đơn. |
| BR-12 | **Ai được hủy.** POS_STAFF: đơn của chi nhánh mình ở `CONFIRMED` (và `PENDING_CONFIRMATION` qua `reject`); đơn `DELIVERING` chỉ với lý do `DELIVERY_FAILED`. BRANCH_MANAGER: mọi trạng thái chưa kết thúc trừ `AWAITING_PAYMENT`. `DELIVERY_FAILED` chỉ dùng khi đơn đang `DELIVERING`. Lý do nhân viên chọn: `STORE_CANCELLED`, `OUT_OF_STOCK`, `DELIVERY_FAILED`. Bắt buộc `note` 3–500 ký tự. |
| BR-13 | **Khoản thu khi hủy.** Đơn `UNPAID` (COD chưa giao): không làm gì. Đơn `PAID` tại quầy mà ca của khoản thu **còn mở**: khoản thu → `VOIDED`, `paymentStatus = VOIDED` (trả tiền mặt tại quầy, đảo thẻ/chuyển khoản do nhân viên xử lý ngoài hệ thống). Đơn `PAID` mà ca đã đóng: không hủy được ở OR-1, trả `409 OR_REFUND_REQUIRED` (sẽ đi qua quy trình hoàn tiền của PA). |
| BR-14 | **Thu COD.** Đơn `ONLINE` + `COD` chuyển `DELIVERING → COMPLETED` thì tạo khoản thu `COD` `SUCCEEDED` bằng `totalVnd`, `paymentStatus = PAID`. Khoản thu phải gắn vào một ca đang mở của chi nhánh để đối soát két: `shiftId` trong body nếu có (phải là ca đang mở của chi nhánh), nếu không thì ca đang mở của quầy người bấm, nếu người bấm không gắn quầy (quản lý chi nhánh) thì ca duy nhất đang mở của chi nhánh. Chi nhánh mở nhiều ca mà không chọn: `409 OR_SHIFT_REQUIRED` (`details.shifts`). Không có ca nào mở hoặc `shiftId` không hợp lệ: `409 OR_SHIFT_NOT_OPEN`, đơn giữ nguyên. |
| BR-15 | **Yêu cầu hủy của khách.** Chỉ khi đơn `PENDING_CONFIRMATION` hoặc `CONFIRMED` và chưa có yêu cầu `PENDING`; lý do 10–500 ký tự. Duyệt: đơn → `CANCELLED` + `CUSTOMER_REQUEST` (áp BR-13); nếu lúc duyệt đơn đã sang `PREPARING` trở đi thì `409 OR_CANCEL_NOT_ALLOWED` và nhân viên phải từ chối. Từ chối: bắt buộc ghi chú; đơn không đổi. Khách được gửi lại sau khi bị từ chối. Đơn bị hủy hoặc tự hủy vì lý do khác thì yêu cầu đang chờ chuyển `REJECTED` với ghi chú hệ thống. |
| BR-16 | **Hạn tiếp nhận.** `confirmDueAt = thời điểm vào PENDING_CONFIRMATION + ORDER_CONFIRM_TIMEOUT_MINUTES` (mặc định 5). Tác vụ quét chạy mỗi `ORDER_SWEEP_INTERVAL_SECONDS` (mặc định 30). `accept` sau hạn → `409 OR_CONFIRMATION_EXPIRED` (kể cả khi tác vụ quét chưa chạy). |
| BR-17 | **Chuyển trạng thái có điều kiện.** Mọi thao tác chuyển trạng thái nhận `expectedStatus`; trạng thái hiện tại khác thì `409 OR_STATUS_CHANGED`. Cập nhật DB dạng `UPDATE … WHERE status = :expected`; không đổi dòng nào thì cũng `409`. |
| BR-18 | **Lịch sử.** Mỗi lần đổi `status` ghi một `order_status_events` cùng transaction: `fromStatus`, `toStatus`, `actorType` (`STAFF`/`CUSTOMER`/`SYSTEM`), `actorId`, `reason`, `note`. Hủy, từ chối, hủy khoản thu còn ghi thêm `audit_logs`. |
| BR-19 | **Mã đơn.** Lấy số tiếp theo của (chi nhánh, ngày giờ VN) trong cùng transaction tạo đơn; `code = {branch.code}-{yyMMdd}-{số:04}`, `queueNumber = số`. Đơn online trả trước (OR-2) cũng lấy số lúc tạo. |
| BR-20 | **Tích điểm.** Khi đơn có `customerId` là hội viên chuyển sang `COMPLETED` và `paymentStatus = PAID`: cộng `floor(totalVnd / 10000)` điểm (bỏ qua nếu bằng 0), ghi `loyalty_transactions` loại `EARN`, khóa duy nhất theo (đơn, loại). Hủy hoặc hoàn sau đó **không** tự thu hồi ở OR-1 (PM làm). |
| BR-21 | **Phạm vi xem.** ADMIN xem mọi chi nhánh. BRANCH_MANAGER và POS_STAFF chỉ xem đơn của chi nhánh được phân công. Khách chỉ xem đơn có `customerId` là mình hoặc `recipientPhone` trùng SĐT của phiên. |
| BR-22 | **Dữ liệu hiển thị cho khách.** Không trả id nhân viên, quầy, ca; lịch sử chỉ có `actorType`. |

## 6. Phân quyền

Mở rộng [permissions.ts](../../../src/modules/auth-users/domain/permissions.ts). Mọi thao tác của nhân viên trên một đơn đều kiểm tra phạm vi chi nhánh bằng `assertBranchPermission`.

| Quyền | Vai trò | Dùng cho | Nguồn ma trận |
|---|---|---|---|
| `orders.pos` (đã có) | POS_STAFF | Tạo đơn tại quầy/mang đi, thu tiền | "Tạo đơn hàng tại quầy POS", "Thu tiền đơn hàng tại POS" |
| `orders.read` (đã có) | ADMIN, BRANCH_MANAGER, POS_STAFF | Danh sách, chi tiết đơn | "Xem danh sách đơn hàng" |
| `orders.online` (mới) | POS_STAFF | Tiếp nhận / từ chối đơn online | "Tiếp nhận, xác nhận hoặc từ chối đơn online" |
| `orders.kitchen` (đã có) | BRANCH_MANAGER, POS_STAFF | Hàng đợi pha chế; start, ready, complete, dispatch | "Xem hàng đợi pha chế", "Cập nhật trạng thái pha chế, bàn giao" |
| `orders.cancel` (mới) | BRANCH_MANAGER, POS_STAFF | Hủy đơn (giới hạn theo BR-12); duyệt/từ chối yêu cầu hủy | "Yêu cầu đổi/hủy đơn trước khi hoàn tất" (phía cửa hàng) |
| (khách, phiên `CUSTOMER`) | Khách đã xác thực OTP | Đơn của tôi, gửi yêu cầu hủy | "Theo dõi đơn hàng của mình", "Xem lịch sử mua hàng cá nhân" |
| (công khai) | Mọi người | Báo giá, đặt đơn online (giới hạn tần suất theo IP) | "Đặt hàng online" |

ADMIN chỉ có quyền xem đơn, đúng với ma trận (ADMIN không tạo đơn, không thao tác KDS, không hủy).

## 7. Use case

| Mã | Use case | Tác nhân | Luồng chính | Ngoại lệ | Quy tắc |
|---|---|---|---|---|---|
| OR-UC-01 | Bán tại quầy | POS_STAFF | Chọn món → báo giá (có SĐT hội viên) → chọn phương thức, nhập tiền khách đưa → tạo đơn → in bill, đơn vào KDS | Không có ca mở → 409; giá đổi → 409 kèm báo giá mới; tiền thiếu → 422 | BR-02, 04–11, 19 |
| OR-UC-02 | Đặt online COD | Khách | Chọn chi nhánh → giỏ → báo giá → nhập người nhận → đặt → theo dõi | Chi nhánh tạm ngừng / quá tải → 409; giá đổi → 409 | BR-03–10, 16 |
| OR-UC-03 | Tiếp nhận đơn online | POS_STAFF | Xem đơn chờ → nhận (đơn vào KDS) hoặc từ chối kèm lý do | Quá hạn → 409, đơn đã tự hủy | BR-16, 17 |
| OR-UC-04 | Pha chế và bàn giao | POS_STAFF, BRANCH_MANAGER | KDS: bắt đầu → xong → bàn giao / giao hàng → đã giao | Trạng thái đã đổi → 409, tải lại | BR-14, 17, 20 |
| OR-UC-05 | Hủy đơn | POS_STAFF, BRANCH_MANAGER | Chọn đơn → lý do → hủy → hệ thống hủy khoản thu trong ca | Ca đã đóng → `OR_REFUND_REQUIRED`; NV POS hủy đơn đang pha → 403 | BR-12, 13 |
| OR-UC-06 | Khách xin hủy | Khách | Đơn của tôi → gửi lý do → chờ → nhận kết quả | Đã có yêu cầu chờ; đơn đã vào pha chế | BR-15 |
| OR-UC-07 | Duyệt yêu cầu hủy | POS_STAFF, BRANCH_MANAGER | Xem yêu cầu → duyệt (đơn hủy) hoặc từ chối kèm ghi chú | Đơn đã vào pha chế → chỉ được từ chối | BR-15 |
| OR-UC-08 | Đơn quá hạn | Hệ thống | Quét định kỳ → hủy đơn chờ quá hạn | — | BR-16 |
| OR-UC-09 | Tra đơn | Khách | Đăng nhập OTP → đơn của tôi theo tab → chi tiết + lịch sử | — | BR-21, 22 |
