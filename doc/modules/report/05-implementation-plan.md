# Report (RP) — Kế hoạch triển khai

Thuộc [đặc tả Report](README.md). Mục tiêu: **FE thay được mock ở màn báo cáo bán hàng, dashboard và nút xuất danh sách đơn sớm nhất**; lãi/lỗ và phiếu chi làm ngay sau.

Làm trên nhánh `quocan`, cập nhật theo `main` bằng fast-forward trước khi bắt đầu. Chỉ commit và push khi người phụ trách đồng ý; commit không ghi đồng tác giả Claude.

## 1. Thứ tự làm

Cấu trúc thư mục giống các module trước: `src/modules/report/{domain,application,infrastructure,http}`.

| Bước | Nội dung | Kết quả bàn giao | Ước lượng |
|---|---|---|---|
| 1 | Migration `expenses`, `expense_sequences`, chỉ mục `orders_completed_business_date_idx` (02 §3–5); quyền `expenses.create`, `expenses.approve`; 3 biến `REPORT_*` | DB sẵn sàng | 0,5 ngày |
| 2 | **Domain thuần + unit test**: khoảng ngày, `range`, kỳ trước (BR-R02, R03); khóa và nhãn `hour`…`quarter` kèm điền nhóm trống (BR-R05); `SalesTotals` và các tỷ lệ; lãi/lỗ theo ô (chi nhánh, tháng) và thuế (01 §2.2); hiệu quả KM (§2.3); hội viên, tần suất, tỷ lệ quay lại (§2.4); cờ (BR-R13); ghi CSV (BR-R12); máy trạng thái phiếu chi (BR-R16, R17). AT-RP-28..30 | Logic đúng, chưa có HTTP | 1,5 ngày |
| 3 | **R2, R3, R9 (`sales`, `products`, `orders`)**; tách hàm lọc `listOrders` của OR để dùng chung. AT-RP-01..10, 25..27 | **Mốc FE:** báo cáo bán hàng; xuất danh sách đơn | 1,5 ngày |
| 4 | **R1, R5** + AT-RP-12..14 | **Mốc FE:** dashboard, báo cáo khách | 1 ngày |
| 5 | **E1–E7** (phiếu chi) + audit. AT-RP-15..21 | **Mốc FE:** màn phiếu chi | 1 ngày |
| 6 | **R4, R6** + phần xuất còn lại. AT-RP-11, 22..24 | **Mốc FE:** lãi/lỗ (3 tab) | 1 ngày |
| 7 | Seed báo cáo (04 §1), OpenAPI tag "RP - Reports", `06-kiem-thu.md`, `report.http` | Demo có số liệu 6 tháng | 1 ngày |

Tổng khoảng **7,5 ngày công**.

**Trạng thái (19/12/2026): xong cả 7 bước, chưa commit.**
- Bước 1: migration `202612190001_add_reports` (`expenses`, `expense_sequences`, chỉ mục `orders_completed_business_date_idx`), quyền `expenses.create`, `expenses.approve`, 3 biến `REPORT_*`.
- Bước 2: `src/modules/report/domain/{period,metrics,profit-loss,members,campaigns,csv,expense}.ts`, 10 unit test.
- Bước 3–6: `report.service.ts` (R1–R6), `expense.service.ts` (E1–E7), `export.service.ts` (R9, stream CSV); OR tách `orderListWhere` / `orderListCriteria` để file xuất khớp danh sách đơn.
- Bước 7: seed `scripts/seed/report.seed.ts`, OpenAPI tag "RP - Reports" (14 endpoint), [06-kiem-thu.md](06-kiem-thu.md), [report.http](report.http).
- 16 test tích hợp (`tests/integration/report.integration.test.ts`) cùng unit test phủ 30/30 AT và seed.
- Sửa kèm ngoài module: `createPrismaClient` đặt `TimeZone=UTC` cho mọi phiên DB (Postgres nhúng trên Windows làm lệch giờ lưu −7 tiếng); test seed OR kiểm mã đơn duy nhất thay vì số gọi món (số gọi món đặt lại mỗi ngày nên test fail khi chạy từ 0h–4h).
- Khác đặc tả: QLCN truy cập phiếu chi của chi nhánh khác nhận `404` (như OR), không phải `403` (03 §11, AT-RP-20 đã sửa).

## 2. Cách làm

- **Bám mẫu các module trước:** factory `createReportService(deps)` / `createExpenseService(deps)` với `clock` tiêm vào; controller parse bằng zod; router `protect` / `write`; phạm vi chi nhánh như `scopeBranchIds` của OR.
- **Repository chỉ truy vấn, domain tính toán.** Repository trả các dòng đã `GROUP BY` (số nguyên, khóa nhóm). Domain điền nhóm trống, cộng tổng, tính tỷ lệ, nhãn, kỳ trước, thuế theo ô, cờ. Unit test không cần DB.
- **Một hàm lọc đơn dùng chung với OR** cho R9 `orders` và S2, để file xuất khớp màn hình.
- **Xuất CSV bằng stream:** `count` trước, quá 50.000 dòng thì trả `422` trước khi gửi header; sau đó ghi BOM, dòng tiêu đề, rồi đọc theo lô 1.000 và ghi dần.
- **`bigint`:** `sum(...)::bigint` và cột `amount_vnd` đọc ra `bigint`; đổi sang `Number` ở repository.
- **Giờ VN:** ngày, tuần, tháng, quý tính trên `business_date` / `expense_date` (đã là ngày VN); giờ trong ngày dùng `AT TIME ZONE 'Asia/Ho_Chi_Minh'`.
- **Mã phiếu chi:** `expense_sequences` với `INSERT … ON CONFLICT … RETURNING` trong transaction tạo phiếu (như mã đơn).
- **Seed:** dùng lại `priceOrder` thật để số trên đơn khớp quy tắc; ghi mỗi ngày một transaction.

## 3. Có thể cắt nếu thiếu thời gian

Theo thứ tự cắt trước:
1. Cờ `LOW_MARGIN` (FR-58 vốn là "nên có"), giữ `LOSS` và `NO_EXPENSES`;
2. `groupBy=shift` và `splitBy=branch` của R2 (FE vẽ một đường tổng);
3. `retentionByWeek` của R5;
4. Seed 6 tháng rút còn 2 tháng.

**Không cắt:** R1, R2, R3, R6, E1–E7, R9 `orders`. Đây là FR-54, FR-56, FR-57, FR-59 bắt buộc và là các màn FE đã dựng.

## 4. Định nghĩa hoàn thành

- `npm run check` xanh, trừ phần format sẵn có trên Windows (CRLF); các file mới đúng Prettier.
- 30 AT trong 04 §2 có test và pass.
- Trên DB seed: mọi thành phần trong bảng đối chiếu 04 §3 (trừ phần RP-2) có số liệu thật; CSV mở bằng Excel đúng tiếng Việt.
- Scalar hiển thị đủ 14 endpoint của RP.
- Mọi thay đổi hợp đồng được cập nhật vào 03 trước khi merge.
