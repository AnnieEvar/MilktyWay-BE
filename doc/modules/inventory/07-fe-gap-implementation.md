# Inventory — đối chiếu FE và triển khai BE

> Bổ sung 22/12/2026: xem [P1 — báo thiếu, trả NCC và báo cáo](08-p1-shortages-returns-reports.md)
> cho các API và số liệu mới hơn phần mô tả bên dưới.

Ngày: 21/12/2026. Nhánh: `feat/inventory`, tạo từ `origin/main` (`233b8d3`).
Đối chiếu cả FE local `2c251c9` và FE remote `36aeb80`, đặc biệt các màn còn
`useDemoState` và các ô thông báo thiếu API trên màn nguyên liệu.

## Phạm vi và ánh xạ màn hình

Mọi đường dẫn dưới đây có tiền tố `/api/v1/inventory`. Các API danh mục
`/items`, `/units` hiện có vẫn giữ contract. Không sửa mã nguồn FE trong thay đổi này.

| Màn FE                                       | Khoảng trống trước đây                   | BE bổ sung                                                                                                                                                     |
| -------------------------------------------- | ---------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `inventory/UnitsPage`                        | Thêm đơn vị chỉ lưu demo                 | Đọc/tạo/sửa `/unit-conversions`, kiểm tra `/convert`; hệ số có phiên bản, giới hạn đại lượng và nguyên liệu                                                    |
| `inventory/IngredientsPage`                  | Không có lô, tồn, KPI/cảnh báo           | `/warehouses`, `/lots`, `/lots/{id}`, `/balances`, `/summary`, `/stock-policy`, cập nhật `/lots/{id}/quality`                                                  |
| `suppliers/SuppliersPage`                    | NCC, trạng thái và công nợ mẫu           | Đọc/tạo/sửa `/suppliers`; công nợ/kim ngạch thực tế ở `/reports/purchases`                                                                                     |
| `purchases/AddPurchasePage`, `PurchasesPage` | PO chỉ tồn tại trong trình duyệt         | `/purchase-orders`, `/{id}`, `/{id}/place`, `/{id}/cancel`, `/{id}/payments`                                                                                   |
| `purchases/ReceiptsPage`                     | Kiểm nhận/lô chỉ cộng vào demo           | `POST /purchase-orders/{id}/receipts`; lịch sử `/receipts`; nhập có chứng từ ngoài PO qua `POST /receipts`                                                     |
| `production/BatchesPage`                     | Giữ chỗ, QC và truy vết mẫu              | `/batches`, `/{id}`, `/{id}/hold`, `/{id}/cancel`, `/{id}/complete`, `/{id}/trace`                                                                             |
| `distribution/DistributionPlanningPage`      | Kế hoạch cố định, bổ sung và lịch sử mẫu | `/fixed-plans`, `/plan-overrides`, `/{id}/expire`, `/{id}/promote`, `/distribution-matrix`, `/plans`, `/{id}/submit`, `/{id}/approve`, `/distribution-history` |
| `purchases/StockTransfersPage`               | Xuất/nhận chưa lưu BE                    | `/transfers`, `/{id}`, `/{id}/request-dispatch`, `/{id}/dispatch`, `/{id}/receive`; `/transfer-destinations` cho dữ liệu chọn nơi nhận                         |
| `inventory/StockAdjustmentPage`              | Kiểm kê/duyệt chỉ sửa demo               | `/count-sheet`, `/counts`, `/{id}/approve`, `/issues`, `/movements`                                                                                            |
| `stores/StoreIngredientsPage`                | Tồn quầy, giữ chỗ, lô mẫu                | `/balances?warehouseId=...`, `/lots?warehouseId=...`, `/stock-policy`                                                                                          |
| `stores/ShiftReconciliationPage`             | Nháp/gửi duyệt/chốt chưa lưu BE          | `/reconciliations`, `/{id}`, `/{id}/submit`, `/{id}/withdraw`, `/{id}/approve`; PATCH nháp và DELETE chưa duyệt có version                                     |
| `reports/InventoryReportPage`                | Cảnh báo/tắt cảnh báo mẫu                | `/balances`, `/summary`, `/lots?status=...`, `/threshold-mutes` có thao tác khôi phục và audit                                                                 |
| Báo cáo mua hàng/NCC                         | Tổng tiền và công nợ mẫu                 | `/reports/purchases` tính từ PO đã xác nhận, nhóm theo `supplierId`; có lọc ngày                                                                               |
| Cài đặt kho/mua hàng                         | Submit chỉ hiện toast                    | GET/PUT `/settings` có `lockVersion`; xem các quy tắc được thực thi bên dưới                                                                                   |

## Trạng thái và số tồn

### Đơn mua và kiểm nhận

```mermaid
stateDiagram-v2
    [*] --> DRAFT
    DRAFT --> PLACED: place
    DRAFT --> CANCELLED: cancel nếu chưa trả tiền
    PLACED --> PARTIAL: nhận đạt một phần
    PLACED --> RECEIVED: nhận đạt đủ
    PLACED --> CANCELLED: chưa nhận đạt/chưa trả tiền
    PARTIAL --> RECEIVED: nhận phần còn lại
```

- Tạo PO không tạo lô và không cộng tồn. Giá trị PO do BE tính lại; tiền và số
  lượng là chuỗi thập phân. Chiết khấu không vượt tạm tính; đã trả không vượt tổng.
- Chỉ nhận PO `PLACED`/`PARTIAL`, tại kho `CENTRAL`, tối đa lượng còn lại của mỗi dòng.
- Nhận `PASS` tăng lượng đã nhận đạt của PO. `QUARANTINE` ghi lô thực nhận cách ly,
  không cộng khả dụng và không làm giảm lượng hàng đạt còn phải giao.
- Dòng nhận 0 được lưu biên bản với lý do, không tạo lô. Lô cách ly cần lý do.
- Phiếu nhận có mã duy nhất; gửi lại cùng mã hoặc version cũ không cộng tồn lần hai.
- Mỗi lần nhập có UUID lô riêng. Mã lô nhà cung cấp có thể lặp ở các đợt nhận từng phần.
- Ngày SX không sau ngày nhận, EXP phải sau ngày SX; hàng đạt không được hết hạn.
  Khi có đủ ngày SX/EXP, áp dụng tỷ lệ hạn dùng còn lại và số ngày tối thiểu trong cấu hình.
- `/payments` ghi nhận tổng tiền đã trả tăng dần, có lý do/audit; đây là sổ theo dõi
  thanh toán NCC, không tự chuyển tiền ra ngân hàng.

### Sơ chế F0 → F1

- Dùng công thức CA đã duyệt có `targetType=INVENTORY_ITEM`, đầu ra `PREPARED`.
  Chụp phiên bản, sản lượng và định lượng công thức vào mẻ; chỉnh công thức sau đó
  không làm đổi mẻ đã lập.
- Tạo mẻ giữ chỗ F0 theo FEFO, có thể chia trên nhiều lô. Lượng nguyên liệu được
  làm tròn lên tới `0.001` khi nhân tỷ lệ công thức, tránh tính thiếu đầu vào.
- `PROCESSING ↔ HELD` khi chưa hoàn tất. Hủy mẻ chưa hoàn tất giải phóng giữ chỗ.
- Hoàn tất trừ đầu vào/giải phóng giữ chỗ một lần, tính giá vốn từ lô đầu vào thật
  và tạo lô F1 tại `KITCHEN`. QC đạt → `COMPLETED`; QC không đạt → `HELD` và lô cách ly.
  Mẻ đã có kết quả QC không thể mở lại để trừ nguyên liệu lần nữa.
- Lô đầu vào đã hết hạn/cách ly/bị khóa sẽ chặn hoàn tất. Cần hủy mẻ để giải phóng
  giữ chỗ rồi xử lý nguyên liệu.
- Truy vết trả các lô đầu vào, lô đầu ra và phiếu giao liên quan trong phạm vi được phép.

### Cấp phát và điều chuyển

`DRAFT → PENDING_DISPATCH → IN_TRANSIT → RECEIVED | DISCREPANCY`.

- Nháp và yêu cầu xuất không trừ tồn. Xuất giao mới trừ nguồn; khi đang giao chưa
  cộng kho đích. Xác nhận thực nhận mới tạo lô tại kho đích.
- Giữ nguyên mã lô, ngày SX, EXP và giá vốn. Mỗi đợt giao có UUID lô nhận riêng và
  liên kết source/destination qua dòng phiếu để truy ngược.
- Thực nhận từ 0 tới thực cấp; có chênh lệch phải có lý do. Hàng hết hạn hoặc bị
  khóa/cách ly trong lúc vận chuyển sẽ được nhận cách ly.
- Hỗ trợ kho tổng/khu chế biến → bếp/quầy và quầy → quầy. Người xuất phải có phạm
  vi kho nguồn, người nhận phải có phạm vi kho đích. `/transfer-destinations` chỉ
  cung cấp danh mục vị trí, không tiết lộ số tồn ngoài phạm vi.
- Có gắn kế hoạch thì phải đúng kho đích/ngày/ca và kế hoạch đã duyệt; tổng số đã
  xuất theo kế hoạch không vượt số đã duyệt, kể cả nhiều phiếu giao.
- FORCE FEFO chặn bỏ qua lô cùng nguyên liệu/kho có EXP sớm hơn và còn khả dụng.
  Các lô có cùng EXP có thể thay thế nhau; WARN cho phép chọn lô với audit giao dịch.

### Kiểm kê và đối soát

- Phiếu đếm chụp tồn lý thuyết, giá vốn, phiên bản lô; người đếm/duyệt lấy từ phiên
  đăng nhập. Số đếm không âm, có lý do; kiểm kê hiện tại dùng ngày Việt Nam hiện tại.
- Chỉ duyệt mới áp chênh lệch lên tồn và ghi movement. Khác người đếm và người duyệt;
  nếu lô có giao dịch mới hoặc giữ chỗ thì phải làm lại snapshot trước khi duyệt.
- Đối soát ca có `DRAFT → PENDING → APPROVED`; duyệt toàn bộ các dòng trong một
  transaction. Không thể duyệt riêng phiếu đếm thuộc một biên bản đối soát.
- Chủ bản nháp hoặc ADMIN có thể sửa; kho/ngày/ca giữ nguyên, thay đổi các giá trị
  đếm và lấy snapshot mới. Rút về nháp để sửa phiếu đã gửi duyệt. Có thể xóa phiếu
  chưa duyệt; snapshot và nội dung trước/sau được giữ trong audit. Phiếu chốt bị khóa.
- `/count-sheet` ẩn số tồn, lượng giữ chỗ và giá vốn khi `countMode=BLIND`; dùng API
  này để dựng form đếm. Các API báo cáo tồn vẫn dành cho nhân sự có quyền đọc kho.
- Sau chốt, tồn đếm trở thành số dư đầu kỳ tiếp theo; movement lưu delta và số dư
  sau giao dịch. Không nhận `opening`, `received`, `actualUse` giả từ FE để ghi đè tồn.

## Đơn vị, tồn và cảnh báo

- `/units` vẫn là đơn vị chuẩn để công thức/đơn hàng tham chiếu. `/unit-conversions`
  là tên quy đổi sang một đơn vị chuẩn, có hệ số dương tối đa 6 chữ số lẻ.
- Quy đổi không làm thay đổi đại lượng. Quy đổi bao gói đếm có hệ số khác 1 bắt buộc
  chỉ rõ nguyên liệu; không giả định mọi chai/ly/thùng đều chứa cùng một lượng.
- `/convert` kiểm tra nguyên liệu áp dụng và chỉ trả kết quả biểu diễn chính xác
  tới `0.001` trong giới hạn; không làm tròn mất lượng một cách âm thầm.
- Khả dụng = lô đạt, chưa hết hạn, chưa bị khóa, trừ lượng giữ chỗ. Lô hết hạn ngày
  hôm nay đã bị loại. EXP và ngày nghiệp vụ dùng lịch `Asia/Ho_Chi_Minh`.
- `/balances` có số tồn vật lý, khả dụng, giữ chỗ, bị khóa, giá trị tồn, EXP gần nhất,
  ngưỡng hiệu lực theo kho hoặc mặc định nguyên liệu, cờ thiếu và cờ tắt cảnh báo.
- Quy tắc `/threshold-mutes` có phạm vi một kho hoặc toàn chuỗi (chỉ ADMIN), lý do
  và phiên bản. Tắt cảnh báo không đổi ngưỡng/số tồn; `isActive=false` khôi phục cảnh báo.
- Ma trận phân phối cộng định mức cố định với các bổ sung `ACTIVE` nằm trong khoảng
  ngày hiệu lực; bổ sung hết hiệu lực không cộng. Promote cộng vào định mức đúng một lần.
- Báo cáo tồn dùng `/balances`, `/lots`, `/summary`, `/movements`; báo cáo PO/NCC dùng
  `/reports/purchases?dateFrom=YYYY-MM-DD&dateTo=YYYY-MM-DD&supplierId=...`.
  Lọc ngày bao gồm hai đầu. FE có thể xuất các dòng đã đọc ra CSV theo UI hiện có.

## Quyền và tích hợp

- Toàn bộ endpoint cần Bearer token. Ghi thêm Origin trong allowlist,
  `X-Requested-With: MilktyWay` và JSON. Phân trang `{ data, meta:{page,pageSize,total} }`.
- ADMIN quản lý định nghĩa dùng chung, NCC, đơn vị quy đổi, vị trí kho và cấu hình.
  Quản lý chi nhánh quản lý chính sách/định mức/kiểm kê của kho thuộc chi nhánh mình.
  Nhân viên kho kiểm nhận, sơ chế và xuất/nhận trong kho được phân công.
- Không tự mở phạm vi kho vì FE gửi `warehouseId`. Một nhân viên hiện chỉ có một
  phân công đang hoạt động; để sơ chế bằng tài khoản kho bếp, chuyển F0 từ kho tổng
  vào bếp trước, rồi chọn cả `sourceWarehouseId` và `warehouseId` là kho bếp đó.
  ADMIN có thể thực hiện luồng liên kho. Không tạo thêm phân công hoạt động song song.
- Không tự tạo kho mẫu trên database thật. ADMIN khai báo `CENTRAL`, `KITCHEN`,
  `COUNTER` bằng `POST /warehouses`; kho quầy bắt buộc có `branchId`, các kho dùng
  chung không gắn chi nhánh. Migration nhận diện các kho chi nhánh cũ là `COUNTER`.
- Các mutation dùng `lockVersion` hiện tại; `null` chỉ dùng khi tạo chính sách/
  cấu hình/định mức chưa có. Dùng response mới sau mỗi lần lưu. Lỗi cạnh tranh trả
  `409`, đọc lại và cho người dùng kiểm tra trước khi gửi lại.
- Số lượng/đơn giá/tiền trong API là chuỗi, UUID là ID; không gửi slug demo hoặc
  tên nhân sự thay cho ID. Trạng thái dùng enum viết hoa; adapter FE ánh xạ sang nhãn.
- Auth/staff assignment đã có API riêng; quản lý nhân sự trên màn đối soát cần dùng
  các API AU đó, không tạo một danh sách nhân viên kho độc lập từ DemoState.
- Chi tiết DTO, enum và method cho từng route nằm trong OpenAPI/Scalar sinh từ cùng
  schema/registry đang dùng ở router, tránh lệch contract giữa tài liệu và code.

## Cấu hình có hiệu lực và giới hạn

Các cấu hình được áp dụng vào nghiệp vụ: FEFO, số ngày cảnh báo cận hạn, chế độ
form kiểm kê mù/mở, cấp duyệt kiểm kê và chính sách hạn dùng khi kiểm nhận.

Các lựa chọn UI về lịch kiểm kê định kỳ, giờ hủy trân châu, tỷ lệ hao hụt, yêu cầu
ảnh chứng nhận và bán kính gợi ý điều chuyển được lưu có phiên bản để FE đọc lại.
Chúng chưa tạo job nền, tự hủy hàng, tải ảnh chứng nhận hoặc tính khoảng cách địa lý.
Luồng chuyển kho luôn xác nhận xuất/nhận rõ ràng; tùy chọn giao tự động không bỏ qua
các bước kiểm nhận. Cần triển khai riêng các tác vụ tự động khi có lịch/nhà cung
cấp lưu trữ và tọa độ thực tế. Đây là các thiết lập mô phỏng trong FE hiện tại.

Sổ inventory mới chưa tự trừ tồn theo đơn POS/online hoặc hoàn tồn theo hủy đơn.
Giao dịch tiêu hao thực tế có `/issues`; tích hợp reservation với OR cần một thay
đổi phối hợp riêng theo trạng thái đơn, tránh trừ hai lần khi nhân viên đã ghi tiêu hao.

## Migration và kiểm tra

Migration `202612200001_inventory_stock` bổ sung các bảng nghiệp vụ, chỉ mục và
CHECK về số lượng, giữ chỗ, giá trị PO, phiên bản, trạng thái và duyệt độc lập.
Không thay ID hay liên kết nguyên liệu/công thức hiện có; thu hồi quyền API database
của `PUBLIC`, `anon`, `authenticated` đối với các bảng nội bộ mới.

Phiên này chỉ chạy migration trên PostgreSQL tạm của test, chưa chạy trên Supabase/
database triển khai. Khi triển khai, chạy migration bằng tài khoản migration trước
khi chạy phiên bản API mới; cấp quyền runtime theo chuẩn hiện có, không chạy seed
demo vào dữ liệu thật.

```powershell
npm.cmd run db:generate
npm.cmd run db:validate
npm.cmd run typecheck
npm.cmd test
npm.cmd run test:integration
npm.cmd run build
```

Có thể chạy riêng `npm.cmd run test:integration -- inventory-workflows` để kiểm tra
luồng mới với PostgreSQL tạm. Bộ test bao phủ nhận từng phần/cách ly/nhận vượt PO,
gửi lặp, tranh chấp hoàn tất mẻ/xuất giao, giữ chỗ/rollback, phạm vi kho, số thập phân,
duyệt độc lập, snapshot cũ, sửa/xóa nháp, kiểm kê mù, cảnh báo và ma trận phân phối.

Kết quả kiểm tra 21/12/2026: **113 unit test và 174 integration test đạt**;
lint, typecheck, Prisma validate và build đạt. Format các file triển khai đạt.
Đã sửa fixture bảng giá tương lai trong catalog integration test để không làm
thay đổi giá của các bộ test khác khi ngày thực tế chuyển sang 21/12.
