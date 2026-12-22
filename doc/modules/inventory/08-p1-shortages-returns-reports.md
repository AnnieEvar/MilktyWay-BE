# P1 — báo thiếu, trả NCC và báo cáo inventory

Ngày: 22/12/2026. Bổ sung trên `feat/inventory`, sau commit `db22e69`.
Các luồng kho trước đó được giữ tại [đối chiếu FE–BE](07-fe-gap-implementation.md).
Mọi đường dẫn bên dưới có tiền tố `/api/v1/inventory`. DTO đầy đủ có trong `/docs`
và `/openapi.json`, sinh từ cùng endpoint registry của router.

## 1. Báo thiếu từ POS/KDS/kho

| Method | Đường dẫn         | Mục đích                                                     |
| ------ | ----------------- | ------------------------------------------------------------ |
| POST   | `/shortages`      | Tạo báo thiếu với `clientRequestId` duy nhất                 |
| GET    | `/shortages`      | Hộp thư theo chi nhánh/kho/trạng thái, có phân trang         |
| PATCH  | `/shortages/{id}` | Tiếp nhận, giải quyết hoặc từ chối, có phiên bản và phản hồi |

Ví dụ request POS:

```json
{
  "clientRequestId": "00000000-0000-4000-8000-000000000001",
  "branchId": "00000000-0000-4000-8000-000000000002",
  "productId": "00000000-0000-4000-8000-000000000003",
  "priority": "URGENT",
  "reason": "Quầy hết nguyên liệu cho món này"
}
```

Chọn đúng một vị trí (`branchId` hoặc `warehouseId`) và một đối tượng
(`productId` hoặc `inventoryItemId`). Nếu báo theo nguyên liệu thì có thể thêm
`quantityNeeded`, là chuỗi theo đơn vị chuẩn. Người gửi được xác định từ phiên đăng nhập.

POS được gửi/đọc báo thiếu tại chi nhánh phân công, không cần mở quyền đọc tồn kho.
Nhân viên kho dùng kho được phân công. Quản lý chi nhánh/ADMIN hoặc nhân viên kho
có phạm vi phù hợp xử lý báo thiếu; POS không được tự chốt.

Trạng thái: `OPEN → ACKNOWLEDGED → RESOLVED | REJECTED`; có thể giải quyết/từ chối
trực tiếp từ `OPEN`. Phiếu đã chốt không mở lại. PATCH cần `lockVersion`, `status`
và `resolution` có nội dung. Gửi lặp cùng `clientRequestId` hoặc phiên bản cũ trả 409.

Báo thiếu không tự trừ tồn, tự tạo phiếu giao hay khóa món. Sau xử lý, quản lý có
thể dùng API kế hoạch/cấp phát hoặc khóa menu hiện có. FE cần thay nút toast/
`localStorage` bằng API này và đọc phản hồi trong hộp thư.

## 2. Trả nhà cung cấp và hoàn công nợ

| Method | Đường dẫn                                     | Mục đích                                  |
| ------ | --------------------------------------------- | ----------------------------------------- |
| POST   | `/supplier-returns`                           | Lập phiếu nháp từ các dòng kiểm nhận thật |
| GET    | `/supplier-returns`, `/supplier-returns/{id}` | Đọc phiếu và số tiền credit               |
| POST   | `/supplier-returns/{id}/confirm`              | Xác nhận xuất trả và xử lý nghĩa vụ PO    |
| POST   | `/supplier-returns/{id}/cancel`               | Hủy bản nháp, không thay đổi tồn          |
| POST   | `/purchase-orders/{id}/refunds`               | Ghi nhận khoản NCC đã hoàn lại            |
| GET    | `/purchase-orders/{id}/refunds`               | Lịch sử các khoản hoàn đã ghi nhận        |

`settlement` có hai giá trị:

- `REPLACEMENT`: xuất trả và mở lại lượng hàng đạt còn phải giao trên PO. Đơn có
  thể chuyển về `PARTIAL`/`PLACED`. Không giảm giá trị phải trả vì NCC còn phải đổi hàng.
- `CREDIT`: xuất trả và giảm nghĩa vụ tiền đối với hàng đã nhận đạt. Phần chiết khấu
  và thuế được phân bổ cho hàng trả; phí vận chuyển ban đầu vẫn phải trả.

Ví dụ phiếu nháp:

```json
{
  "code": "RT-20261222-001",
  "purchaseOrderId": "00000000-0000-4000-8000-000000000010",
  "settlement": "CREDIT",
  "reason": "NCC đồng ý nhận lại hàng lỗi",
  "lines": [
    {
      "receiptLineId": "00000000-0000-4000-8000-000000000011",
      "quantity": "2.500"
    }
  ]
}
```

GET/POST kiểm nhận hiện trả thêm `lines[].id` để FE lập phiếu trả, cùng
`qualityAtReceipt`. Mọi dòng trả thuộc cùng một PO và trừ đúng lô kiểm nhận gốc.
Tối đa lượng kiểm nhận chưa trả và số tồn vật lý chưa giữ chỗ. Lô đã dùng/chuyển
đi cần được hoàn về vị trí nguồn trước; không tạo tồn âm để trả NCC.

Tạo nháp không giữ chỗ hoặc trừ kho. Xác nhận kiểm tra lại lượng còn có thể trả,
ghi movement `SUPPLIER_RETURN`, xử lý credit/đổi hàng và audit trong cùng transaction.
Mã phiếu duy nhất, khóa phiên bản và trạng thái ngăn gửi lặp/trừ tồn hai lần.
Nhân viên kho có thể lập phiếu; quản lý có phạm vi kho hoặc ADMIN xác nhận.

Hàng `QUARANTINE` khi kiểm nhận chưa được tính là hàng đạt của PO. Xuất trả hàng
này không tạo thêm credit và không giảm lượng nhận đạt của PO.

Tính tiền dùng số nguyên theo đơn vị nhỏ nhất, không dùng số thực nhị phân.
Phân bổ theo giá trị các dòng hàng, chia phần dư để tổng credit khớp tới `0.01`.
Các lần trả một phần dùng lượng cộng dồn nên không tích lũy sai số làm tròn.

Chi tiết PO trả thêm:

| Trường         | Ý nghĩa                                            |
| -------------- | -------------------------------------------------- |
| `total`        | Tổng PO ban đầu, giữ nguyên lịch sử                |
| `creditVnd`    | Tổng nghĩa vụ đã giảm do trả hàng                  |
| `refundedVnd`  | Tổng tiền NCC đã hoàn, được ghi nhận bằng chứng từ |
| `netTotalVnd`  | `total - creditVnd`                                |
| `netPaidVnd`   | `paid - refundedVnd`                               |
| `debtVnd`      | `max(netTotalVnd - netPaidVnd, 0)`                 |
| `refundDueVnd` | `max(netPaidVnd - netTotalVnd, 0)`                 |

Ghi nhận hoàn tiền cần mã chứng từ duy nhất, `amount`, lý do và version PO hiện tại;
không vượt `refundDueVnd`. Đây là ghi sổ khoản đã hoàn thực tế, không tự chuyển tiền.
API ghi thanh toán PO hiện có cũng kiểm tra nghĩa vụ sau credit.

## 3. Báo cáo tồn theo kỳ, kiểm nhận và scorecard

| GET                  | Dữ liệu                                                                                                        |
| -------------------- | -------------------------------------------------------------------------------------------------------------- |
| `/reports/stock`     | Đầu kỳ, nhập, sản xuất, nhận/chuyển kho, sử dụng, hao hụt, trả NCC, điều chỉnh, cuối kỳ và giá trị tồn cuối kỳ |
| `/reports/receipts`  | Giá trị hàng thực nhận, số dòng đạt/cách ly/chưa rõ chất lượng theo từng phiếu nhận                            |
| `/reports/suppliers` | Số đợt giao, đúng hạn, QC đầu vào, lead time, điểm và xếp hạng NCC                                             |
| `/reports/purchases` | API cũ được cập nhật: nghĩa vụ mua, thanh toán ròng, công nợ, credit và tiền NCC còn phải hoàn                 |

Ba API mới bắt buộc `dateFrom`, `dateTo` dạng `YYYY-MM-DD`, tối đa 366 ngày.
Ngày Việt Nam bao gồm cả hai đầu: từ 00:00 ngày đầu tới trước 00:00 ngày tiếp sau
ngày cuối. Có phân trang và phạm vi kho trước khi tổng hợp; filter cụ thể xem OpenAPI.

Sổ tồn theo kỳ dựng từ movement và số dư, loại các phát sinh sau kỳ. Kiểm tra:

```text
cuối kỳ = đầu kỳ + nhập + đầu ra sơ chế + nhận điều chuyển
         - xuất điều chuyển - sử dụng - hao hụt - trả NCC + điều chỉnh
```

Giá trị tồn cuối kỳ dùng giá vốn của lô. Báo cáo kiểm nhận tính theo `receivedAt`,
giữ riêng số dòng PASS/QUARANTINE; giá trị hàng thực nhận gồm cả hàng đang cách ly,
không đồng nghĩa số tiền phải thanh toán.

`/reports/purchases` lọc theo ngày PO, phản ánh nghĩa vụ và thanh toán hiện tại sau
credit/hoàn tiền. API này không phải báo cáo dòng tiền lịch sử theo ngày giao dịch.
Công nợ và tiền NCC phải hoàn được cộng riêng từng PO; không tự bù khoản chờ hoàn
của một PO vào khoản còn nợ của PO khác.

Scorecard ban đầu dùng quy tắc công khai:

- Đúng hạn: số đợt có nhận hàng tới không sau ngày giao dự kiến / số đợt có nhận.
- QC: số dòng kiểm nhận đạt / số dòng có bằng chứng QC; không cộng các dòng nhận 0.
- Lead time: trung bình số ngày lịch từ ngày đặt đến ngày nhận của từng đợt giao.
- Điểm: 30% tỷ lệ đúng hạn + 70% tỷ lệ QC đạt. A+ từ 95, A từ 85, B từ 70, còn lại C.
- Thiếu dữ liệu giao hàng/QC hoặc có dòng chưa xác định QC thì điểm/xếp hạng là
  `null`, có `unassessedLines` để FE hiển thị thiếu bằng chứng. NCC chưa giao không có điểm giả.

`foodSafetyStandard` vẫn là mô tả do NCC khai báo, không phải kết quả xác minh chứng nhận.
FE có thể xuất CSV/PDF từ dữ liệu phân trang; chưa thêm dịch vụ tạo PDF tại BE.

## 4. Chất lượng lịch sử và migration

Migration mới: `202612220001_inventory_p1`. Không sửa migration đã push trước đó.

- Tạo bảng báo thiếu, phiếu trả/dòng trả và chứng từ hoàn tiền; thêm các chỉ mục,
  khóa ngoại và CHECK cho vị trí, trạng thái, số lượng, credit, quyền truy cập DB nội bộ.
- Lưu `qualityAtReceipt` ngay khi kiểm nhận mới. Đổi QC hiện tại của lô không làm đổi
  lịch sử đánh giá chất lượng NCC.
- Với kiểm nhận cũ, chỉ khôi phục QC từ audit gốc `IN_PURCHASE_RECEIVED`/
  `IN_STOCK_RECEIVED`. Không lấy QC hiện tại của lô để giả định QC ban đầu.
- Không tìm thấy bằng chứng thì để `null`; không chấm điểm và chặn trả hàng tự động
  đối với dòng đó cho tới khi dữ liệu lịch sử được đối soát.
- Migration chỉ được chạy trên PostgreSQL tạm khi kiểm thử trong phiên này. Chưa
  áp dụng lên database triển khai, chưa thay FE sang API mới.

## 5. Kiểm thử

```powershell
npm.cmd run db:generate
npm.cmd run db:validate
npm.cmd run typecheck
npm.cmd run lint
npm.cmd test
npm.cmd run test:integration
npm.cmd run build
```

Chạy riêng luồng P1: `npm.cmd run test:integration -- inventory-p1`.
Các kiểm tra bao gồm POS khác chi nhánh, xử lý thiếu quyền, gửi lặp/phiên bản cũ,
trả/đổi và cách ly, lượng đang giữ chỗ, credit sau chiết khấu/thuế, hoàn vượt số còn
phải hoàn, rollback khi audit lỗi, số dư qua biên ngày, báo cáo ngoài phạm vi và
khôi phục QC lịch sử từ audit.

Kết quả kiểm tra 22/12/2026: **118 unit test và 184 integration test đạt**;
lint, typecheck, Prisma validate, build và format các file thay đổi đạt.
