# Module Report (RP) — Đặc tả

Trạng thái: **bản v1.1, đã triển khai RP-1** · 19/12/2026 · Phụ trách: nhóm BE
Thay thế phần RP trong các tài liệu cũ v0.1 ở [doc/](../../) (FR-54..59, UC-37..40, API-RP-01..06); các tài liệu đó đã lỗi thời.

> **v1.1 (18/12/2026):** viết lại để khớp các màn báo cáo của FE QLY (nhánh `THuong`): dashboard theo khoảng thời gian, lợi nhuận gộp, xu hướng món, lãi/lỗ có chi phí KM và thuế ước tính, hiệu quả từng chương trình KM, báo cáo hội viên theo hạng và tỷ lệ quay lại, **phiếu chi có duyệt** thay cho chi phí tháng nhập tay.

Đặc tả theo chuẩn chung ở [doc/backend-standards](../../backend-standards/README.md) và quy ước của [Order](../order/README.md), [Promotion](../promotion/README.md):
- khóa UUID; JSON camelCase, enum UPPER_SNAKE;
- phản hồi `{ data, meta? }`, lỗi `{ error: { code, message, details?, requestId } }`;
- tiền là số nguyên VND, thời gian ISO 8601 UTC; **ngày, tuần, tháng, quý và giờ trong ngày tính theo `Asia/Ho_Chi_Minh`**.

Tài liệu viết bằng tiếng Việt. Tên định danh, enum, đường dẫn API và mã lỗi giữ tiếng Anh.

## 1. Danh sách tài liệu

| # | Tài liệu | Nội dung |
|---|---|---|
| 1 | [01-requirements.md](01-requirements.md) | Phạm vi, cách tính từng chỉ số, phiếu chi, phân quyền |
| 2 | [02-data-model.md](02-data-model.md) | Bảng phiếu chi, chỉ mục cho `orders`, truy vấn tổng hợp |
| 3 | [03-api-contract.md](03-api-contract.md) | Endpoint báo cáo, phiếu chi, xuất CSV |
| 4 | [04-seed-and-acceptance.md](04-seed-and-acceptance.md) | Dữ liệu demo, test nghiệm thu, đối chiếu từng màn FE |
| 5 | [05-implementation-plan.md](05-implementation-plan.md) | Thứ tự làm, định nghĩa hoàn thành, trạng thái |
| 6 | [06-kiem-thu.md](06-kiem-thu.md) + [report.http](report.http) | Chạy test, thử thủ công, kiểm tra cùng FE |

## 2. Nguồn đầu vào

- **Code FE QLY** `Milkty-Way-FrontEnd`, nhánh `THuong` (18/12/2026). Đã đọc từng màn, **toàn bộ số liệu đang là mock trong component**:
  - `sales/DashboardPage.tsx`: khoảng hôm nay/tuần/tháng; thẻ số ly, doanh thu thuần (quầy với online/mang đi), lượng khách (hội viên quay lại với khách mới/vãng lai), AOV, hủy/hoàn, nguyên liệu dưới ngưỡng; biểu đồ doanh thu/lượng khách/số ly theo giờ, ngày, tuần, tháng, quý; lượng khách theo từng chi nhánh; bảng so sánh chi nhánh có % tăng trưởng.
  - `reports/SalesReportPage.tsx`: doanh thu (so kỳ trước), số ly và TB ly/ngày, AOV, giảm giá hội viên & KM (tỷ lệ %); biểu đồ doanh thu + **lợi nhuận gộp** theo tuần; tỷ trọng kênh; ly theo khung giờ; top 5 món (theo size) kèm **xu hướng** so kỳ trước; nút xuất.
  - `reports/ProfitLossPage.tsx`: lãi/lỗ từng chi nhánh (`orders, revenue, cogs, opexRent, opexStaff, opexUtils, promoCost, totalCost, preTaxBalance, taxAmount` 20%, `afterTaxProfit, netMarginPct`); tab hiệu quả chương trình KM (`usageCount, budget, campaignRevenue, discountCost, cogsCost, taxAmount, afterTaxProfit`); tab xu hướng 6 tháng.
  - `reports/CustomerReportPage.tsx`: tổng hội viên và hội viên mới, VIP+Gold (số lượng, tỷ trọng doanh thu), tần suất ghé quán/tháng, cơ cấu 4 hạng, tỷ lệ quay lại theo tuần, top khách (`totalSpent, ordersCount, points, favoriteBranch`).
  - `expenses/ExpensesPage.tsx`: phiếu chi `PC-CN01-0021` (chi nhánh, danh mục, mô tả, số tiền, ngày, người lập, người duyệt, đính kèm, trạng thái `Chờ Duyệt` / `Đã Duyệt Chi` / `Từ Chối`); 6 danh mục.
- **Ghi chú của Thương** (11/12): danh sách đơn cần doanh thu, lợi nhuận và xuất dữ liệu.
- **Đặc tả cũ** v0.1: FR-54..59.
- **Dữ liệu BE đã có:** `orders`, `order_items`, `order_promotions`, `payments`, `cash_shifts`, `loyalty_transactions`, `customers`, catalog, khuyến mãi. **Chưa có** tồn kho, lô, nhập hàng, giá vốn.

## 3. Các quyết định đã chốt (18/12/2026)

| Mã | Quyết định |
|---|---|
| D-R1 | **Đặc tả bám các màn FE QLY**: BE trả đúng các chỉ số màn đang hiển thị, để FE chỉ việc thay mock bằng API. Có 3 ngoại lệ ở D-R2, D-R3, D-R4. |
| D-R2 | **RP-1 chỉ làm phần bán hàng.** Báo cáo tồn, cận hạn, hao hụt, thu mua, nhà cung cấp, và các ô "nguyên liệu dưới ngưỡng", "PO sắp về" trên dashboard để **RP-2**, sau khi module IN có tồn kho và lô. |
| D-R3 | **Bỏ "điểm tích lũy đã đổi"** khỏi báo cáo khách: hệ thống không có đổi điểm (D-P4 của PM). |
| D-R4 | **Giá vốn và thuế là số ước tính.** Giá vốn = `REPORT_ESTIMATED_COGS_PERCENT` (mặc định 40) × doanh thu gộp. Thuế = `REPORT_ESTIMATED_TAX_PERCENT` (mặc định 20) × lợi nhuận trước thuế khi dương. Đây không phải số kế toán. Response luôn kèm nguồn và %, để FE ghi chú "ước tính". Từ OR-3 (23/12/2026), đơn được trừ kho đủ khi hoàn tất dùng giá vốn thật theo lô; các đơn còn lại vẫn ước tính, API giữ nguyên (`cogsSource = ACTUAL_OR_ESTIMATED`). |
| D-R5 | **Phiếu chi có duyệt** (khớp `ExpensesPage`). QLCN lập phiếu cho chi nhánh của mình (`PENDING`); ADMIN duyệt hoặc từ chối. Phiếu do ADMIN lập thì được duyệt luôn (một bước, giống "apply" của CA, vì chỉ có một ADMIN). Lãi/lỗ chỉ cộng phiếu **đã duyệt**. Đính kèm tạm lưu **tên file**; tải file thật để sau (dùng lại kho R2). |
| D-R6 | **Xuất CSV UTF-8 có BOM.** Không dùng thư viện XLSX/PDF; FE tự in PDF nếu muốn. |
| D-R7 | **Doanh thu ghi nhận theo đơn `COMPLETED`**, xếp vào **ngày kinh doanh của đơn** (`business_date`, ngày VN lúc tạo đơn). Đơn hủy đếm riêng; đơn đang xử lý không tính. |
| D-R8 | **Tính khi đọc, không có bảng tổng hợp.** Truy vấn `GROUP BY` trên `orders` có chỉ mục là đủ cho quy mô đồ án. |
| D-R9 | **Báo cáo chỉ cho ADMIN và QLCN** (`reports.read`). QLCN chỉ thấy chi nhánh được phân công. |

## 4. Ranh giới với module khác

| Module | RP dùng gì | Ghi chú |
|---|---|---|
| OR | `orders`, `order_items`, trạng thái, kênh, `shiftId`; hàm lọc danh sách đơn (dùng lại cho xuất CSV) | Chỉ đọc |
| PM | `order_promotions`, `promotions` (phạm vi, ngân sách, ngày), `loyalty_transactions`, hàm tính hạng | Chỉ đọc |
| CA | `products`, `categories` | Chỉ đọc |
| BR | `branches`, `cash_shifts`, `pos_terminals` | Chỉ đọc |
| AU | `reports.read` (đã có); thêm `expenses.create`, `expenses.approve`; `audit_logs` | 01 §6 |
| PA (sau) | Hoàn tiền: trừ khỏi doanh thu thuần theo ngày hoàn; ô "hoàn đơn" của dashboard | BR-R04 |
| IN (RP-2) | Giá vốn thật, tồn, lô, hao hụt; ô kho trên dashboard | Thay D-R4 |

**Việc cần sửa ngoài module report:**

| Việc | Thuộc | Lý do |
|---|---|---|
| Thêm quyền `expenses.create` (ADMIN, BRANCH_MANAGER), `expenses.approve` (ADMIN) | auth-users | 01 §6 |
| Chỉ mục `orders (business_date, branch_id) WHERE status = 'COMPLETED'` | migration của RP | 02 §3 |
| Biến môi trường `REPORT_ESTIMATED_COGS_PERCENT`, `REPORT_ESTIMATED_TAX_PERCENT`, `REPORT_LOW_MARGIN_MONTHS` | config | D-R4, BR-R13 |
| Tách hàm dựng điều kiện lọc của `listOrders` để RP dùng lại | order | Xuất CSV khớp màn danh sách đơn |
| Seed đơn hoàn tất 60 ngày và phiếu chi | seed | 04 §1 |

## 5. Giai đoạn

| Giai đoạn | Nội dung |
|---|---|
| **RP-1** (đặc tả đầy đủ trong bộ tài liệu này) | Dashboard, báo cáo bán hàng, món bán chạy, hiệu quả KM, báo cáo hội viên, phiếu chi có duyệt, lãi/lỗ theo chi nhánh và xu hướng tháng, xuất CSV (kể cả danh sách đơn) |
| RP-2 (sau IN) | Tồn kho, cận hạn, hao hụt, tiêu hao nguyên liệu, thu mua, nhà cung cấp; các ô kho trên dashboard; giá vốn thật |
| Cùng PA | Trừ hoàn tiền khỏi doanh thu, ô "hoàn đơn" |

## 6. Câu hỏi còn mở

| Mã | Câu hỏi | Đề xuất tạm |
|---|---|---|
| RQ-01 | Phí giao có vào doanh thu không | **Không** (thu hộ chi phí giao); hiển thị riêng `shippingFeeVnd` |
| RQ-02 | Khoảng tối đa một lần xem | 366 ngày; lãi/lỗ tối đa 12 tháng |
| RQ-03 | "Lượng khách" trên dashboard đếm gì | Số **đơn ghi nhận** (mỗi đơn là một lượt khách). Hệ thống không đếm người vào quán |
| RQ-04 | Phiếu chi đã duyệt có sửa hoặc xóa được không | Không sửa, không xóa. Sai thì ADMIN **hủy phiếu** (`VOIDED`, bắt buộc lý do, có audit) rồi lập phiếu mới |
