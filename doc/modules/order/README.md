# Module Order (OR) — Đặc tả

**Cập nhật triển khai 27/12/2026:** các luồng OR hiện hành đã có trong code; hợp đồng POS/ca, giảm thủ công và đổi/trả mới nhất ở [bàn giao FE](10-fe-operations-handoff.md) và OpenAPI. Tài liệu `01`–`06` bên dưới giữ mốc đặc tả ban đầu 04/12/2026 để tham khảo; không dùng trạng thái kế hoạch cũ làm danh sách thiếu hiện hành.
Thay thế phần OR trong các tài liệu cũ v0.1 ở [doc/](../../) (`01`–`04`); các tài liệu đó đã lỗi thời.

Đặc tả theo chuẩn chung ở [doc/backend-standards](../../backend-standards/README.md) và các quy ước đã dùng cho [Catalog](../catalog/README.md):

- khóa UUID, tách riêng mã nghiệp vụ;
- JSON camelCase, enum UPPER_SNAKE;
- phản hồi `{ data, meta? }`, lỗi `{ error: { code, message, details?, requestId } }`;
- tiền là số nguyên VND, thời gian ISO 8601 UTC, quy tắc ngày giờ tính theo `Asia/Ho_Chi_Minh`.

Tài liệu viết bằng tiếng Việt. Tên định danh, enum, đường dẫn API và mã lỗi giữ tiếng Anh.

## 1. Danh sách tài liệu

| #   | Tài liệu                                                    | Nội dung                                                                                      |
| --- | ----------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| 1   | [01-requirements.md](01-requirements.md)                    | Phạm vi, thuật ngữ, yêu cầu chức năng, quy tắc nghiệp vụ, máy trạng thái, phân quyền          |
| 2   | [02-data-model.md](02-data-model.md)                        | ERD, bảng, enum, ràng buộc, Prisma schema nháp, SQL bổ sung                                   |
| 3   | [03-api-contract.md](03-api-contract.md)                    | Endpoint, request/response, mã lỗi, port nội bộ                                               |
| 4   | [04-seed-and-acceptance.md](04-seed-and-acceptance.md)      | Dữ liệu seed, test nghiệm thu, việc FE phải sửa                                               |
| 5   | [05-implementation-plan.md](05-implementation-plan.md)      | Thứ tự làm, cách chia việc, định nghĩa hoàn thành                                             |
| 6   | [06-kiem-thu.md](06-kiem-thu.md) + [order.http](order.http) | Chạy test tự động, thử thủ công trên DB dev, kiểm tra cùng FE                                 |
| 7   | [07-stock-and-invoices.md](07-stock-and-invoices.md)        | OR-3: trừ kho FEFO khi hoàn tất, giá vốn thật, hóa đơn                                        |
| 8   | [08-complaints.md](08-complaints.md)                        | Khiếu nại sau đơn (B05 của handoff Customer)                                                  |
| 9   | [09-pos-drafts.md](09-pos-drafts.md)                        | Giữ đơn tại quầy (POS-01–06), chốt đơn giữ (M01), tổng theo bộ lọc (M04)                      |
| 10  | [10-fe-operations-handoff.md](10-fe-operations-handoff.md)  | POS-TERM-02/04, HANDOVER-01/02, SHIFT-01, M01 giảm thủ công và RET-01–06; cập nhật 27/12/2026 |

## 2. Nguồn đầu vào

- **Báo cáo bàn giao FE** `03-module-OR.md` (đọc code, 04/12/2026):
  - QLY `Milkty-Way-FrontEnd` (`main`, `2c251c9`): POS tại quầy, KDS, đổi trả, danh sách đơn.
  - Customer `MilktyWay-Customer-FE` (`main`): đặt online giao hàng, COD/QR mô phỏng, tra cứu đơn, yêu cầu hủy, khiếu nại.
- **Ma trận phân quyền** của nhóm, mục 5 "Đơn hàng" và 6 "Thanh toán".
- **Code BE đã có:**
  - CA: báo giá dòng và snapshot (`CatalogPricingPort`);
  - BR: chi nhánh, `acceptsOnline`, `maxPendingOnline`, quầy POS, ca tiền mặt;
  - AU: khách đăng nhập OTP, hội viên có `joinedAt`.
- **Góp ý OOP của giảng viên** trong tài liệu v0.1:
  - đơn online quá hạn chưa được nhận;
  - tạm ngừng nhận online theo chi nhánh;
  - chống tạo trùng;
  - snapshot giá trên dòng đơn.

**Phát hiện chính khi gộp 2 FE:**

1. Hai FE **bổ sung cho nhau**: Customer sinh đơn online, QLY xử lý đơn. Nhưng trên đơn online thì chưa bên nào nối với bên nào.
2. QLY dùng 3 trục trạng thái (`payment` / `preparation` / `delivery`); Customer dùng 1 trạng thái tổng. Đặc tả này chọn **một trạng thái tổng** và trả kèm 2 trục suy ra cho QLY (D-O1).
3. Cả hai FE lưu tùy chọn bằng chuỗi hiển thị (`"50%"`, tên topping). BE lưu `optionValueId` kèm snapshot của CA (D-O6).
4. Cả hai FE đều thiếu: hủy đơn, chi nhánh từ chối đơn online, đơn quá hạn, giao thất bại. Riêng QLY còn thiếu lịch sử trạng thái.

## 3. Các quyết định đã chốt (04/12/2026)

| Mã    | Quyết định                                                                                                                                                                                                                                                                                                                                                                        |
| ----- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D-O1  | **Một trạng thái tổng `status`** cho mọi kênh: `AWAITING_PAYMENT → PENDING_CONFIRMATION → CONFIRMED → PREPARING → READY → (DELIVERING) → COMPLETED`, kết thúc khác là `CANCELLED` kèm `cancelReason`. API trả thêm `preparation` và `delivery` suy ra từ `status` cho QLY.                                                                                                        |
| D-O2  | **Thanh toán.** Tại quầy và mang đi: **thu tiền trước, tạo đơn sau** (đơn sinh ra ở `CONFIRMED`, đã `PAID`). Online **COD**: thu khi giao, ghi nhận lúc hoàn tất. Online **trả trước** (MoMo/chuyển khoản giả lập): đơn ẩn với chi nhánh cho tới khi trả xong; mỗi phiên QR 5 phút; giữ đơn tối đa 15 phút rồi hủy `PAYMENT_EXPIRED`. COD làm ở giai đoạn OR-1, trả trước ở OR-2. |
| D-O3  | **Đơn online chờ tiếp nhận quá 5 phút** thì tự hủy `CONFIRMATION_TIMEOUT`. Tác vụ quét chạy trong tiến trình server, cấu hình bằng biến môi trường.                                                                                                                                                                                                                               |
| D-O4  | **Giá menu đã gồm VAT.** Không có dòng thuế riêng; thu ngân không nhập % VAT.                                                                                                                                                                                                                                                                                                     |
| D-O5  | **Ưu đãi hội viên do BE tính** theo hạng: Thành viên −2.000đ, Bạc −5.000đ, Vàng −5%, VIP −10%; ngưỡng 0/200/500/1000 điểm. Không có ô % giảm nhập tay. Bảng hạng thuộc PM, OR dùng tạm dạng cấu hình trong code.                                                                                                                                                                  |
| D-O6  | **Dòng đơn lưu `variantId` và `optionValueId`** kèm snapshot từ báo giá CA (tên, SKU, size, tên và giá từng tùy chọn). Không lưu chuỗi `"50%"`.                                                                                                                                                                                                                                   |
| D-O7  | **Phí giao** 15.000đ, miễn phí khi tạm tính ≥ 150.000đ; tính trên tạm tính **trước** ưu đãi. Hai con số là cấu hình. Phí theo `DeliveryZone` để sau.                                                                                                                                                                                                                              |
| D-O8  | **Mã đơn** `{mã CN}-{yyMMdd}-{số 4 chữ số}`, ví dụ `CN01-261204-0012`; số tăng theo chi nhánh và ngày (giờ VN). Số đó cũng là **số gọi món** `queueNumber`.                                                                                                                                                                                                                       |
| D-O9  | **Bỏ yêu cầu "đổi đơn" (CHANGE)** của khách. Khách chỉ có yêu cầu hủy.                                                                                                                                                                                                                                                                                                            |
| D-O10 | **Hủy.** NV POS hủy trực tiếp khi đơn chưa vào pha chế; từ `PREPARING` trở đi chỉ QLCN được hủy. Khách chỉ gửi **yêu cầu hủy** để NV POS hoặc QLCN duyệt. Mọi lần hủy bắt buộc có lý do.                                                                                                                                                                                          |
| D-O11 | **Khách xem đơn** bằng phiên OTP sẵn có (`/customers/otp/*`). "Đơn của tôi" gồm đơn đặt bằng tài khoản **và** đơn có SĐT người nhận trùng SĐT đã xác thực. Đặt hàng không bắt buộc đăng nhập.                                                                                                                                                                                     |
| D-O12 | **Báo giá không lưu `quoteId`.** Khi tạo đơn, FE gửi `expectedTotalVnd`; BE tính lại, lệch thì trả `409 OR_TOTAL_CHANGED` kèm báo giá mới.                                                                                                                                                                                                                                        |
| D-O13 | **Chống tạo trùng** bằng header `Idempotency-Key`: cùng khóa + cùng nội dung thì trả lại đơn cũ; cùng khóa khác nội dung thì `409`.                                                                                                                                                                                                                                               |
| D-O14 | **Không có module SY.** Không bán offline, không đồng bộ. Tạm ngừng nhận online dùng `acceptsOnline` của BR.                                                                                                                                                                                                                                                                      |

## 4. Ranh giới với module khác

| Module | OR dùng gì                                                                                                   | Ghi chú                                                                                                                  |
| ------ | ------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------ |
| CA     | `CatalogPricingPort.priceLines` để kiểm tra lựa chọn, tính giá và lấy snapshot dòng                          | Đã có. OR gọi bên trong transaction của mình                                                                             |
| BR     | Chi nhánh (`isActive`, `acceptsOnline`, `maxPendingOnline`), quầy POS, ca tiền mặt đang mở                   | Đã có bảng; OR đọc trực tiếp qua repository của mình                                                                     |
| AU     | `Principal` nhân viên và khách; `assertBranchPermission`; `audit_logs`                                       | Thêm quyền mới (01 §6)                                                                                                   |
| PA     | Bảng `payments` (tạo sớm, tối thiểu), ghi khoản thu khi bán tại quầy và khi giao COD, hủy khoản thu trong ca | PA sau này thêm hoàn tiền, đối soát, cổng thanh toán                                                                     |
| PM     | Hạng hội viên và tích điểm: bảng `loyalty_transactions` tạo sớm, tối thiểu                                   | PM sau này thêm khuyến mãi, mã giảm giá, đổi điểm, bảng hạng cấu hình được                                               |
| IN     | Chưa trừ kho                                                                                                 | Điểm nối dự kiến: khi đơn `COMPLETED`, gọi `CatalogPricingPort.computeRequirements` rồi ghi phiếu xuất (làm ở module IN) |
| RP     | Đọc bảng đơn                                                                                                 | Không có ràng buộc ngược                                                                                                 |

### Việc cần sửa ngoài module order

| Việc                                                                                                                                                                                      | Thuộc                       | Lý do                                                            |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------- | ---------------------------------------------------------------- |
| Thêm quyền `orders.online` (POS_STAFF) và `orders.cancel` (BRANCH_MANAGER, POS_STAFF) vào `permissions.ts`                                                                                | auth-users                  | 01 §6                                                            |
| Gọi báo giá CA trong transaction của OR: `createPrismaCatalogRepository(tx).loadCatalogData` → `buildCatalogContext` → `priceLines` (đã có sẵn, chỉ cần dùng đúng client của transaction) | catalog                     | Báo giá và ghi đơn nằm trong cùng một transaction (BR-10, BR-03) |
| Thêm quan hệ ngược vào `Branch`, `Customer`, `PosTerminal`, `CashShift`, `Product`, `ProductVariant`, `OptionValue`                                                                       | branch, auth-users, catalog | Khóa ngoại từ bảng OR (02 §4)                                    |
| Tạo sớm bảng `payments` (PA) và `loyalty_transactions` (PM)                                                                                                                               | payment, promotion          | 02 §3.7, §3.8                                                    |
| Seed quầy POS cho CN01–CN03 và khách hàng demo                                                                                                                                            | branch, auth-users          | 04 §1                                                            |
| Khởi động / dừng tác vụ quét đơn quá hạn trong `server.ts`                                                                                                                                | bootstrap                   | BR-16                                                            |

## 5. Giai đoạn

| Giai đoạn                                      | Nội dung                                                                                                                                                                                                                                                                  |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **OR-1** (đặc tả đầy đủ trong bộ tài liệu này) | Báo giá; đơn tại quầy/mang đi (thu tiền mặt, thẻ, chuyển khoản); đơn online COD; tiếp nhận/từ chối; KDS; giao hàng; hủy từ phía cửa hàng; yêu cầu hủy của khách; tự hủy đơn quá hạn; lịch sử trạng thái; danh sách và chi tiết đơn; "đơn của tôi"; tích điểm khi hoàn tất |
| OR-2 (đặc tả tóm tắt ở 03 §8)                  | Trả trước MoMo/chuyển khoản giả lập; khiếu nại                                                                                                                                                                                                                            |
| Cùng PA                                        | Đổi trả, hoàn tiền một phần/toàn phần có duyệt, đối soát ca (luồng xem trước rồi mới duyệt của QLY)                                                                                                                                                                       |
| Cùng PM                                        | Mã khuyến mãi, đổi điểm, thu hồi điểm khi hoàn                                                                                                                                                                                                                            |
| Cùng IN                                        | Trừ kho theo công thức                                                                                                                                                                                                                                                    |

## 6. Câu hỏi còn mở

| Mã    | Câu hỏi                                                                  | Đề xuất tạm                                                                                   |
| ----- | ------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------- |
| OQ-01 | Kiểm tra giờ mở cửa khi đặt online                                       | Chưa kiểm tra vì `operatingHours` đang là chuỗi tự do. Dùng `acceptsOnline` để tắt thủ công   |
| OQ-02 | Đơn online có hình thức "đến lấy" không                                  | Chưa làm. Mô hình chừa chỗ qua kênh `ONLINE` + trường `fulfillment` sau này                   |
| OQ-03 | Ai giao hàng                                                             | Nhân viên chi nhánh. Không tích hợp đối tác giao hàng; NV POS bấm "Bắt đầu giao" và "Đã giao" |
| OQ-04 | Bảng hạng ở màn Hội viên của QLY (Bạc 5% / Vàng 10% / VIP 15%) lệch D-O5 | FE QLY sửa theo D-O5                                                                          |
