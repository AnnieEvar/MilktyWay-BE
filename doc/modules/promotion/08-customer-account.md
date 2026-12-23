# Tài khoản khách hàng theo handoff Customer FE

**Phiên bản:** 1.0 · 24/12/2026
**Nguồn:** handoff "MILKTYWAY — Đối chiếu Customer Frontend và Backend" ngày 22/12/2026.
**Phạm vi:** B01 (phiên tra cứu đơn), B02 (sổ địa chỉ), B03 (món yêu thích), B06 (thời gian gửi lại OTP). B04 có ở [07-members.md](07-members.md), B05 có ở [doc/modules/order/08-complaints.md](../order/08-complaints.md).

## 1. Trạng thái từng mục của handoff

| Mã | Nội dung | Trạng thái |
|---|---|---|
| B01 | OTP theo mục đích, phiên tra cứu chỉ đọc | ✅ Mục 2 |
| B02 | Sổ địa chỉ | ✅ Mục 4 |
| B03 | Món yêu thích | ✅ Mục 5 |
| B04 | Điểm, hạng, lịch sử điểm | ✅ [07-members.md](07-members.md) |
| B05 | Khiếu nại | ✅ [08-complaints.md](../order/08-complaints.md) |
| B06 | Thời gian chờ gửi lại OTP | ✅ Mục 3 |
| B07 | OTP qua SMS thật | Giả lập: OTP cố định của PR #11 (`OTP_FIXED_ENABLED`, `OTP_FIXED_CODE`). Production bắt buộc tắt chế độ này và dùng webhook SMS |
| B08 | Kiểm tra vùng giao hàng | Chưa làm: handoff ghi "P2 nếu chốt nghiệp vụ", và làm sẽ đổi cách tính phí giao hiện tại |
| B09 | Thanh toán thật | Ngoài phạm vi: giữ thanh toán giả lập, tắt `PAYMENT_MOCK_ENABLED` khi public |
| B10, B11 | Đổi SĐT, sửa đơn đã đặt | Chưa chốt, không làm |

## 2. B01: OTP theo mục đích và phiên tra cứu

| Mã | Quy tắc |
|---|---|
| BR-L01 | `POST /customers/otp/request` nhận `purpose`: `LOGIN` (mặc định, như cũ) hoặc `LOOKUP`. Challenge lưu mục đích (`CUSTOMER_LOGIN` / `CUSTOMER_LOOKUP`) và chỉ sinh phiên đúng mục đích đó. |
| BR-L02 | Verify challenge `LOOKUP` tạo phiên `scope = LOOKUP`: chỉ có access token, sống **15 phút** (`lookupTtlSeconds` = 900), **không** có refresh token, **không** đặt cookie. Hội viên A đang đăng nhập trên cùng trình duyệt vẫn giữ phiên A. |
| BR-L03 | Phiên tra cứu là principal `CUSTOMER_LOOKUP`, chỉ được gọi: `GET /customers/me/orders`, `GET /customers/me/orders/:id` (đơn của SĐT đã xác thực), `POST /customers/me/orders/:id/cancel-requests`. Mọi route khác của khách trả `403`: hồ sơ, đăng ký hội viên, báo giá, đặt đơn, thanh toán, điểm, địa chỉ, yêu thích, khiếu nại. |
| BR-L04 | `POST /auth/logout` bằng token tra cứu chỉ thu hồi phiên đó và **không** xóa cookie hội viên. `GET /auth/me` trả `sessionScope: "LOOKUP"`. |

Cách chặn mặc định: mọi chỗ trong code kiểm tra `kind === "CUSTOMER"` tự động từ chối `CUSTOMER_LOOKUP`, chỉ ba route ở BR-L03 nhận cả hai.

## 3. B06: thời gian chờ gửi lại OTP

- Gửi OTP thành công trả thêm `resendAfterSeconds` (60, hoặc 0 khi tắt giới hạn).
- Lỗi `429 AUTH_RATE_LIMITED` trả `error.details.retryAfterSeconds` và header `Retry-After` bằng **thời gian còn lại thật** của giới hạn đang chặn (60 giây giữa hai lần, tối đa 5 lần mỗi giờ). Header đã được mở qua CORS (`exposedHeaders`).
- Áp dụng cho mọi giới hạn dùng `auth.limit`, kể cả giới hạn theo IP.

## 4. B02: sổ địa chỉ

| Mã | Quy tắc |
|---|---|
| BR-A01 | Chỉ hội viên với phiên đầy đủ (`403 PM_NOT_MEMBER` khi chưa là hội viên). Mỗi khách chỉ thấy và sửa địa chỉ của mình (địa chỉ của người khác trả `404 PM_ADDRESS_NOT_FOUND`). |
| BR-A02 | Mỗi khách **đúng một địa chỉ mặc định** khi có địa chỉ: địa chỉ đầu tiên tự thành mặc định; `isDefault: true` chuyển mặc định sang địa chỉ đó; xóa địa chỉ mặc định thì địa chỉ mới nhất còn lại thành mặc định. Database có unique index bảo đảm. |
| BR-A03 | Tối đa 10 địa chỉ (`422 PM_ADDRESS_LIMIT`). Địa chỉ đã đưa vào đơn không đổi theo sổ địa chỉ. |

| Mã | Method | Đường dẫn | Ghi chú |
|---|---|---|---|
| A1 | GET | `/customers/me/addresses` | Mặc định đứng đầu |
| A2 | POST | `/customers/me/addresses` | `{ label, recipientName, phone, address, isDefault? }`; 201 |
| A3 | PATCH | `/customers/me/addresses/:addressId` | Trường bất kỳ; `isDefault` chỉ nhận `true` |
| A4 | DELETE | `/customers/me/addresses/:addressId` | 204 |

## 5. B03: món yêu thích

| Mã | Quy tắc |
|---|---|
| BR-A04 | Lưu theo món, toàn chuỗi, không gắn chi nhánh. `GET …?branchId=` trả `availability`: `AVAILABLE`, `UNAVAILABLE_AT_BRANCH` (món bị khóa ở chi nhánh đó), `DISCONTINUED` (món đã ngừng bán). |
| BR-A05 | Thêm món là idempotent (204). Món không tồn tại hoặc là bản nháp: `404 PM_REFERENCE_NOT_FOUND`. Món đã ngừng bán: `422 PM_PRODUCT_INACTIVE`. Tối đa 100 món (`422 PM_FAVORITE_LIMIT`). Xóa cũng idempotent. |

| Mã | Method | Đường dẫn |
|---|---|---|
| F1 | GET | `/customers/me/favorites?branchId=` |
| F2 | PUT | `/customers/me/favorites/:productId` |
| F3 | DELETE | `/customers/me/favorites/:productId` |

## 6. Dữ liệu

Migration `202612240001_customer_handoff`:

- `auth_sessions.scope` (`FULL` / `LOOKUP`; chỉ phiên khách mới được `LOOKUP`);
- CHECK mục đích OTP;
- bảng `customer_addresses` (unique một mặc định mỗi khách) và `customer_favorites`;
- bảng `order_complaints` (B05);
- REVOKE quyền của các role API.

## 7. Kiểm thử

`tests/integration/customer-handoff.integration.test.ts`:

- AT-CH-01, 02: phiên tra cứu không cookie, chỉ đọc đơn của SĐT, mọi route khác 403, logout không ảnh hưởng hội viên.
- AT-CH-03: thời gian chờ thật khi bị 429.
- AT-CH-04, 05: một địa chỉ mặc định, phạm vi của từng khách, giới hạn 10.
- AT-CH-06: yêu thích idempotent, tình trạng theo chi nhánh.
- AT-CH-07, 08: khiếu nại, xem mục B05.
