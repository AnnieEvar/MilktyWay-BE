# AU — Tạo quản lý và nhân viên

Cập nhật: 04/12/2026. Quy tắc đã được người dùng xác nhận: ADMIN được cấp sẵn; ADMIN tạo quản lý chi nhánh; quản lý tạo nhân viên trong phạm vi được giao. Tài liệu này bổ sung contract AU; thay cho việc chỉ dùng script provision đối với mọi tài khoản mới.

## 1. Luồng và quyền

- ADMIN được bootstrap/provision nội bộ bằng cơ chế hiện có. API không cho tạo thêm ADMIN hoặc nâng tài khoản khác lên ADMIN qua PATCH access.
- ADMIN tạo `BRANCH_MANAGER`, gắn một chi nhánh đang hoạt động ngay khi tạo. ADMIN cũng có thể tạo thu ngân hoặc nhân viên kho để hỗ trợ vận hành.
- BRANCH_MANAGER chỉ tạo `POS_STAFF` hoặc `INVENTORY_STAFF` ở một trong các chi nhánh đang được phân công; không tạo ADMIN, quản lý ngang cấp hoặc nhân viên kho tổng.
- POS_STAFF, INVENTORY_STAFF và khách hàng không được tạo tài khoản nhân viên.
- Tài khoản mới có trạng thái ACTIVE, mật khẩu Argon2id và phân công ngay; không có bước tạo tài khoản không phạm vi rồi mới gán chi nhánh.
- Tạo user, assignment và audit `USER_CREATED` trong cùng transaction. Trùng email/mã trả conflict, không cập nhật hay reset mật khẩu tài khoản cũ.
- Hash mật khẩu ngoài transaction sau khi kiểm tra quyền; kiểm tra lại phiên, quyền và phạm vi trong transaction trước khi ghi.

Quyền `users.create` được trả trong `GET /api/v1/auth/me` cho ADMIN/BRANCH_MANAGER. Quyền này vẫn phải đi kèm kiểm tra vai trò được tạo và phạm vi.

## 2. API tạo tài khoản

`GET /api/v1/users/creation-options` trả `{ data: { roles, branches, warehouses, terminals } }` để điền dropdown form. ADMIN thấy địa điểm đang hoạt động toàn chuỗi và kho tổng; quản lý chỉ thấy chi nhánh được phân công cùng kho/quầy đang hoạt động ở đó. Không trả lựa chọn tạo ADMIN. Các ID trong response dùng cho POST bên dưới; API ghi vẫn kiểm tra lại quyền và trạng thái.

`POST /api/v1/users`, trả 201 `{ data: Staff }`. Cần Bearer token của người tạo, Origin trong `CORS_ORIGINS`, `X-Requested-With: MilktyWay` và JSON.

Ví dụ ADMIN tạo quản lý:

```json
{
  "employeeCode": "NV-QL-CN05-02",
  "fullName": "Nguyễn Văn An",
  "email": "an.manager@example.test",
  "phone": "0901234567",
  "password": "REPLACE_WITH_INITIAL_PASSWORD",
  "role": "BRANCH_MANAGER",
  "branchId": "00000000-0000-4000-8000-000000000005"
}
```

UUID phải lấy từ dữ liệu chi nhánh thật. `employeeCode` tự trim/viết hoa, tối đa 40 ký tự A–Z/0–9/_/-. `email` trim/viết thường, duy nhất. Họ tên tối đa 120 ký tự; mật khẩu bắt buộc 12–256 ký tự, không tự gán mật khẩu mặc định.

Để quản lý tạo thu ngân: đăng nhập bằng quản lý vừa tạo, gửi cùng API với `role: "POS_STAFF"`, `branchId` thuộc phân công của quản lý. Có thể thêm `terminalId` của quầy đang hoạt động tại chi nhánh đó; bỏ trống nghĩa là không giới hạn vào một quầy.

Để tạo nhân viên kho: dùng `role: "INVENTORY_STAFF"`, bắt buộc `warehouseId`; kho phải đang hoạt động và thuộc đúng `branchId`. Không gửi terminalId. Chỉ ADMIN được tạo nhân viên kho trung tâm với `branchId: null` và warehouse không thuộc chi nhánh.

`warehouseId`/`terminalId` mặc định null; `phone` có thể null/bỏ qua, nếu có phải là số Việt Nam 10 chữ số bắt đầu bằng 0. `reason` có thể gửi 5–500 ký tự; bỏ qua dùng “Tạo tài khoản nhân viên”. API từ chối field lạ như passwordHash/status/actorId.

Response dùng Staff presenter hiện có, bổ sung `phone`; có role, status, assignments, scopes. Không trả password/hash hoặc tạo session thay người dùng đang đăng nhập. Người mới đăng nhập bằng email và mật khẩu ban đầu qua `/auth/login`.

Lỗi:

- 401: thiếu/hết hạn/bị thu hồi phiên.
- 403 AUTH_FORBIDDEN: vai trò hoặc phạm vi không cho phép, hoặc Origin/header ghi không hợp lệ.
- 422 VALIDATION_ERROR: dữ liệu không hợp lệ, mật khẩu quá ngắn, role ADMIN hoặc field không hỗ trợ.
- 422 AU_INVALID_ASSIGNMENT: địa điểm không tồn tại/ngừng hoạt động hoặc quầy/kho thuộc chi nhánh khác.
- 409 RESOURCE_CONFLICT: email/mã nhân viên trùng, kể cả tạo đồng thời.
- 409 CONCURRENT_UPDATE: transaction hết lượt retry xung đột; không để lại tài khoản/phân công một phần.

## 3. Đối chiếu với FE

QLY FE `src/pages/users/UsersPage.tsx` đã có modal thêm nhân viên và giới hạn manager chỉ thấy vai trò thu ngân/kho. Modal hiện còn lưu demo trong localStorage; phiên BE này chưa nối form vào API.

Khi tích hợp:

1. Dùng cùng trang `/users`: ADMIN chọn vai trò/chi nhánh cho quản lý mới; manager chỉ chọn staff, chi nhánh bị khóa theo phân công.
2. Ánh xạ tên hiển thị sang BRANCH_MANAGER/POS_STAFF/INVENTORY_STAFF. Bỏ tùy chọn “Chủ Doanh Nghiệp (Admin)” khỏi form tạo; ADMIN được cấp nội bộ.
3. Gửi mã/tên/email/phone, password thực lấy từ ô nhập và UUID chi nhánh/quầy/kho; không gửi nhãn chi nhánh, role alias hoặc ghi password vào localStorage. FE hiện chưa bind/lưu giá trị ô mật khẩu vào payload tạo demo.
4. Sau 201, cập nhật danh sách từ response/GET users; lỗi không được tạo thêm bản ghi demo hoặc thông báo thành công.
5. Tài khoản kho phải chọn warehouse UUID hợp lệ từ `GET /users/creation-options`; không tự gán quyền toàn chuỗi từ branchId null. Nếu chưa có kho phù hợp, cần cấu hình kho trước khi tạo nhân viên kho.

Thông báo FE “buộc đổi mật khẩu ở lần đăng nhập đầu tiên” hiện chưa được BE thực thi. Khôi phục mật khẩu qua email là luồng riêng.

### Khôi phục mật khẩu nhân viên qua SMTP

Giữ nguyên hai endpoint `POST /api/v1/auth/password-reset/request` và `POST /api/v1/auth/password-reset/confirm`. Nhân viên yêu cầu mã qua email đã đăng ký, rồi gửi email, mã và mật khẩu mới để xác nhận. Mã có hiệu lực 5 phút và dùng một lần. Khi xác nhận thành công, BE thu hồi các phiên cũ.

Khai báo `SMTP_HOST` theo dạng `smtp.gmail.com:587`, `SMTP_USERNAME` là email gửi và `SMTP_PASSWORD` là App Password của tài khoản Gmail. Đặt cả ba biến để dùng SMTP cho email khôi phục nhân viên. Nếu để trống cả ba, hệ thống dùng mailbox hoặc webhook theo `OTP_PROVIDER`. `OTP_FIXED_ENABLED` và `OTP_PROVIDER` tiếp tục điều khiển OTP khách hàng.

## 4. Database và kiểm chứng

Migration `202612040002_staff_creation` chỉ bổ sung phone nullable và CHECK định dạng vào users; giữ nguyên tài khoản, hash và phân công cũ. Chưa áp lên Supabase trong phiên làm việc.

`tests/integration/staff-creation.integration.test.ts` chạy qua HTTP/PostgreSQL tạm: ADMIN → manager → staff với đăng nhập thật; ngăn tạo sai cấp/sai chi nhánh/kho; chống trùng đồng thời; không lộ mật khẩu; rollback user+assignment khi audit lỗi; thu hồi phiên giữa lúc hash ngăn tạo tài khoản. OpenAPI/Scalar có request/response của POST users.

Xác minh ngày 04/12/2026: 57 unit test và 74 integration test đạt, gồm 8 test cho luồng tạo tài khoản.
