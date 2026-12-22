# Inventory (IN) — triển khai theo FE

> Cập nhật 22/12/2026: bổ sung [P1 — báo thiếu, trả NCC và báo cáo](08-p1-shortages-returns-reports.md).

> Cập nhật 21/12/2026: phần bên dưới giữ lại đặc tả lát danh mục ban đầu.
> Các luồng kho được bổ sung trên nhánh `feat/inventory` được mô tả tại
> [Đối chiếu FE và triển khai nghiệp vụ kho](07-fe-gap-implementation.md).
> Contract request/response đầy đủ được xuất cùng ứng dụng tại `/openapi.json` và `/docs`.

Ngày cập nhật: 04/12/2026. Ưu tiên luồng FE hiện có; làm phần ít phụ thuộc trước. Đây là đặc tả của lát đã triển khai, chưa đóng băng toàn bộ nghiệp vụ IN.

## 1. Phạm vi đợt đầu

Danh mục nguyên liệu phục vụ `Milkty-Way-FrontEnd/src/pages/inventory/IngredientsPage.tsx` tại `main` (`2c251c9`), cùng đơn vị chuẩn dùng khi tạo nguyên liệu. Nhóm dữ liệu kho chính cũng được đối chiếu với `origin/THuong` (`a8b2ba8`).

Đã triển khai:

- Đọc danh mục, tìm theo mã/tên, lọc nhóm/loại và phân trang; xem chi tiết một nguyên liệu.
- Thêm nguyên liệu theo form FE: mã, tên, nhóm, đơn vị chuẩn, tồn an toàn mặc định, bảo quản, hạn dùng tham chiếu theo ngày.
- Sửa tên, tồn an toàn mặc định, bảo quản và hạn dùng tham chiếu; dùng `lockVersion` chống ghi đè dữ liệu vừa được người khác sửa.
- Tra cứu đơn vị chuẩn và chiều đo; tên/mã nguyên liệu trùng bị từ chối, kể cả tạo đồng thời. Tên tiếng Việt được chuẩn hóa NFC và so sánh không phân biệt hoa/thường.
- Tạo/sửa nguyên liệu và audit before/after nằm trong cùng transaction.

Chưa triển khai: lô/tồn khả dụng, số liệu KPI/cảnh báo trên màn nguyên liệu, quy đổi/tạo đơn vị mới, chính sách tồn riêng theo kho/chi nhánh, NCC/PO/nhận hàng, sơ chế, kế hoạch/cấp phát, reservation và kiểm kê. API không trả số tồn mẫu thay cho dữ liệu chưa có.

## 2. Quyền và dữ liệu

- Đọc: `ADMIN`, `BRANCH_MANAGER`, `INVENTORY_STAFF`, có quyền `inventory.read`; không mở danh mục nội bộ cho guest/customer/POS.
- Ghi danh mục chung: chỉ `ADMIN`, đồng thời cần `inventory.manageItems`. Khớp FE: `can("ingredient.manage") && !scopedBranch()`.
- Các route này chỉ trả định nghĩa dùng chung toàn chuỗi, không trả tồn hoặc giao dịch ngoài phạm vi kho của người dùng.
- UUID là ID API; `code` là mã hiển thị. Giữ nguyên ID nguyên liệu đã được công thức CA tham chiếu.
- `minimum` là chuỗi thập phân không âm, tối đa 9 chữ số nguyên và 3 chữ số lẻ. Response cố định 3 chữ số lẻ. Đây là ngưỡng mặc định như FE, không phải số dư tồn hay online buffer.
- `shelfLifeDays` là số nguyên 1–36500 hoặc `null`; chỉ là tham chiếu, không đại diện hạn dùng thực tế của một lô hoặc mẻ.
- Nhóm FE `tea/dairy/syrup/topping/packaging/prepared` ánh xạ thành `TEA/DAIRY/SYRUP/TOPPING/PACKAGING/PREPARED`. Server suy ra `kind`: PREPARED/PACKAGING giữ nguyên, các nhóm khác là RAW.
- Dữ liệu lịch sử chưa phân nhóm có thể trả `group: null`. Không tự gán nhóm sai cho nguyên liệu ngoài danh sách seed đã biết (ví dụ đá viên).
- `baseUnitId` chọn từ API đơn vị; `baseUnit` trả mã như `g`, `ml`, `piece`; `dimension` là MASS/VOLUME/COUNT. FE dùng `name` của đơn vị để hiển thị nhãn tiếng Việt như “Cái”.

Mã, nhóm/loại, đơn vị chuẩn và trạng thái sử dụng chưa được đổi qua PATCH này để bảo toàn ý nghĩa các công thức đang tham chiếu. Cần nghiệp vụ riêng trước khi mở các thay đổi đó.

## 3. API

Mọi route dùng Bearer token. Ghi cần Origin trong `CORS_ORIGINS`, `Content-Type: application/json`, `X-Requested-With: MilktyWay`. Response `{ data, meta? }`; lỗi theo chuẩn BE.

- `GET /api/v1/inventory/units`: trả `data: [{ id, code, name, dimension }]`, không phân trang; danh sách đơn vị chuẩn hiện có, chưa phải bảng quy đổi của UnitsPage.
- `GET /api/v1/inventory/items`: `?q=&group=&kind=&includeInactive=false&page=1&pageSize=20`. `pageSize` tối đa 100; sắp xếp ổn định theo code rồi ID. Không hỗ trợ `status=low/expiring/...` khi chưa có lô.
- `GET /api/v1/inventory/items/{id}`: chi tiết định nghĩa, kể cả nguyên liệu không active.
- `POST /api/v1/inventory/items`: tạo và trả 201.
- `PATCH /api/v1/inventory/items/{id}`: cập nhật và trả 200.

Ví dụ POST (UUID lấy từ GET units):

```json
{
  "code": "NL-027",
  "name": "Bột sữa mới",
  "group": "DAIRY",
  "baseUnitId": "00000000-0000-4000-8000-000000000003",
  "minimum": "1000.000",
  "storage": "Khô, thoáng",
  "shelfLifeDays": 365
}
```

`minimum`, `storage`, `shelfLifeDays` mặc định lần lượt là `"0"`, `""`, `null`. Không nhận `kind`, `dimension`, `actorId`, ID lô hay số tồn từ request.

Ví dụ PATCH tồn an toàn, dùng version từ response hiện tại:

```json
{ "lockVersion": 0, "minimum": "1500.000" }
```

Phải có ít nhất một trường cập nhật ngoài `lockVersion`. Trường bỏ qua được giữ nguyên; `shelfLifeDays: null` xóa hạn tham chiếu. Response tăng `lockVersion` một lần. Gửi version cũ trả 409, không tự ghi đè.

Một nguyên liệu trả về gồm `id`, `code`, `name`, `group`, `kind`, `baseUnitId`, `baseUnit`, `dimension`, `minimum`, `storage`, `shelfLifeDays`, `isActive`, `lockVersion`, `createdAt`, `updatedAt`. Khóa tên nội bộ không được trả ra API.

Lỗi nghiệp vụ:

- `409 IN_ITEM_CONFLICT`: trùng mã hoặc tên; không phân biệt hoa/thường.
- `409 IN_VERSION_CONFLICT`: version đã cũ.
- `409 IN_CONCURRENT_UPDATE`: hết lượt retry xung đột transaction.
- `404 IN_ITEM_NOT_FOUND`: không tìm thấy ID.
- `422 IN_UNIT_NOT_FOUND` / `IN_INVALID_REFERENCE`: đơn vị/tham chiếu không hợp lệ.
- `422 VALIDATION_ERROR`: payload/query không hợp lệ hoặc có field không hỗ trợ.
- Các lỗi xác thực/phân quyền/boundary dùng mã AU/shared hiện có.

## 4. Kết nối FE

Đợt này chuẩn bị BE; chưa thay FE đang dùng `useDemoState`.

Khi nối màn nguyên liệu:

1. Dùng ID đơn vị thật cho POST; đổi chuỗi nhóm/chiều đo ở adapter thay vì đổi luồng form. Với `cái`, chọn đơn vị có code `piece`.
2. Chuyển giá trị ô minimum sang chuỗi trước khi gửi. Lưu `lockVersion` từ response để cập nhật ngưỡng.
3. Đọc hết các trang nếu màn hình cần toàn bộ danh mục. Không trộn UUID thật với slug nguyên liệu của DemoState và công thức demo.
4. `group: null` hiển thị “Chưa phân nhóm”; không đoán nhóm từ tên.
5. Chỉ nối phần danh mục/form/ngưỡng khi triển khai adapter; số tồn, chi tiết lô và KPI phải chờ API kho, không suy ra từ `minimum` hoặc dữ liệu mẫu.

## 5. Migration và kiểm thử

Migration `202612040001_inventory_reference_data` mở rộng bảng hiện có, giữ nguyên khóa ngoại CA; thêm metadata, khóa tìm kiếm/tên duy nhất và CHECK số lượng/nhóm-loại. Backfill nhóm cho dữ liệu seed biết rõ; tên tiếng Việt lịch sử được chuẩn hóa khi backfill. Unique index sẽ từ chối dữ liệu cũ trùng mã/tên theo khóa chuẩn hóa thay vì tự gộp/xóa nguyên liệu.

Chưa áp dụng lên Supabase trong phiên này. Chạy migration vào database triển khai trước khi chạy phiên bản API mới; không chạy seed demo để migrate dữ liệu thật.

Kiểm thử: `npm run test:integration` dùng PostgreSQL tạm, chạy migrations thật và kiểm tra HTTP: quyền/Origin, bảo toàn tham chiếu CA, tiếng Việt, phân trang/lọc, duplicate đồng thời, decimal/ref validation, PATCH/version cạnh tranh, rollback khi audit lỗi, CHECK database. `npm test` có kiểm tra tài liệu OpenAPI/Scalar.

Kết quả phiên 04/12/2026: 57 unit test và 66 integration test đạt; lint, typecheck, Prisma validate và build đạt. Test migration trên dữ liệu tiếng Việt có sẵn giữ nguyên ID và liên kết công thức. Format check các file triển khai mới và các file đã format đạt; format check toàn repo còn báo 76 file có vấn đề sẵn, gồm file auth integration chỉ được thêm dependency inventory.

## 6. Thứ tự tiếp theo theo FE

1. Đơn vị/quy đổi và NCC: ít phụ thuộc trạng thái đơn hàng hoặc chính sách cấp phát; quy đổi đơn vị đếm cần phạm vi rõ để không mặc định chai/ly bằng nhau.
2. Điểm kho central/kitchen/counter và policy → PO/kiểm nhận → lô/balance/movement, hoàn thành luồng nhập thật trước khi nối KPI/tồn.
3. Mẻ F0→F1 và truy vết dùng công thức CA → xuất/nhận cấp phát → kế hoạch cố định/bổ sung tạm thời.
4. Kiểm kê/đối soát nguyên liệu và cảnh báo. Port giữ/xuất tồn cho OR cần thiết kế trước lúc tích hợp đơn hàng thực tế.

Không lấy danh sách 17 API v0.1 làm giới hạn chức năng; dùng FE và chuẩn BE hiện hành để bổ sung contract từng lát.
