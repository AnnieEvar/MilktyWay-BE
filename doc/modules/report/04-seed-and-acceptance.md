# Report (RP) — Seed, nghiệm thu, đối chiếu FE

Thuộc [đặc tả Report](README.md).

## 1. Dữ liệu seed

Seed hiện có chỉ có 7 đơn online, nên báo cáo demo gần như trống. RP thêm `scripts/seed/report.seed.ts`, chạy sau seed OR và PM, chạy lại không tạo trùng.

### 1.1 Đơn hoàn tất cho demo

- Chi nhánh CN01, CN02, CN03 (quầy `Q1`); **6 tháng** kết thúc hôm qua (giờ VN), để tab "Xu hướng 6 tháng" có đủ số liệu.
- Mỗi chi nhánh mỗi ngày 15–35 đơn, sinh bằng bộ số giả ngẫu nhiên **có hạt cố định**, nên mọi máy ra cùng dữ liệu.
- Giờ dồn vào 7–9h, 11–13h, 17–21h; kênh khoảng 55% tại quầy, 15% mang đi, 30% online; khoảng 30% đơn có hội viên demo; khoảng 10% có `TRASUA20`; khoảng 3% bị hủy.
- Giá tính bằng đúng hàm báo giá thật (`priceOrder` của OR, gồm PM). Mỗi đơn có dòng, sự kiện trạng thái và khoản thu; lượt KM ghi vào `order_promotions`.
- Khóa chống trùng: `idempotency_key = seed-report-{CN}-{ngày}-{số}`; đã có thì bỏ qua.
- Ca: mỗi ngày mỗi chi nhánh một ca đã đóng trên quầy `Q1`, người mở là `SEED_STAFF_ID`.
- Thêm khoảng 40 hội viên demo (SĐT `0912000001`…) với điểm rải đều 4 hạng, để báo cáo hội viên có cơ cấu hạng.

### 1.2 Phiếu chi

Mỗi tháng trọn trong 6 tháng, cho CN01 và CN02, đã duyệt:

| Danh mục | CN01 | CN02 |
|---|---|---|
| `RENT` | 25.000.000 | 18.000.000 |
| `PAYROLL` | 30.000.000 | 24.000.000 |
| `UTILITIES` | 4.000.000 | 3.000.000 |
| `MAINTENANCE` / `SUPPLIES` / `WASTE` | 500.000 / 800.000 / 300.000 | 400.000 / 600.000 / 200.000 |

- CN03: chỉ 3 tháng gần nhất, mặt bằng 40.000.000, nhân sự 35.000.000, để demo cờ `LOSS` và `LOW_MARGIN`.
- Tháng hiện tại: mỗi chi nhánh CN01–CN03 thêm 1 phiếu `PENDING` và CN02 thêm 1 phiếu `REJECTED`, để màn phiếu chi có đủ trạng thái.
- CN04–CN12 không có phiếu chi (cờ `NO_EXPENSES`).

## 2. Test nghiệm thu

Test tích hợp `tests/integration/report.integration.test.ts` dùng chi nhánh riêng `RPA`, `RPB` và bộ dữ liệu cố định dưới đây, dựng trực tiếp bằng DB admin client (cần điều khiển `business_date` và giờ tạo). Phần tính thuần (nhóm thời gian, điền nhóm trống, so kỳ trước, lãi/lỗ, thuế theo ô, cờ, tỷ lệ quay lại, CSV) có unit test `tests/unit/report-domain.test.ts`.

**Hội viên test:** M1 (250 điểm → SILVER), M2 (1.250 điểm → VIP), `joined_at` 01/11/2026.

**Đơn** (giá seed: TS01-M 39.000, TT01-M 35.000; D1 = 14/12/2026 thứ Hai, D2 = 15/12/2026):

| Đơn | CN | Ngày · giờ VN | Kênh | Món | Hội viên / KM | Trạng thái | Gộp | Giảm | Thuần |
|---|---|---|---|---|---|---|---|---|---|
| O0 | RPB | 01/12 · 10:00 | `COUNTER` | TT01-M × 1 | M2 (VIP −10%) | `COMPLETED` | 35.000 | 3.500 | 31.500 |
| O1 | RPA | D1 · 08:30 | `COUNTER` | TS01-M × 2 | — | `COMPLETED` | 78.000 | 0 | 78.000 |
| O2 | RPA | D1 · 15:10 | `TAKEAWAY` | TT01-M × 1 | M1 (SILVER −5.000) | `COMPLETED` | 35.000 | 5.000 | 30.000 |
| O3 | RPA | D2 · 09:05 | `COUNTER` | TS01-M × 2 + TT01-M × 1 | `T-RP20` (20% trà sữa) | `COMPLETED` | 113.000 | 15.600 | 97.400 |
| O4 | RPB | D2 · 19:40 | `ONLINE` | TS01-M × 1 | M2 (VIP −10%), phí giao 15.000 | `COMPLETED` | 39.000 | 3.900 | 35.100 |
| O5 | RPA | D2 · 10:00 | `COUNTER` | TT01-M × 1 | — | `CANCELLED` | 35.000 | — | — |
| O6 | RPA | D2 · 11:00 | `COUNTER` | TS01-M × 1 | — | `CONFIRMED` | — | — | — |

**Phiếu chi RPA tháng 12/2026:** `RENT` 1.000.000, `PAYROLL` 400.000, `UTILITIES` 100.000 (đã duyệt); `SUPPLIES` 50.000 (`PENDING`), `MAINTENANCE` 30.000 (`REJECTED`), `WASTE` 20.000 (`VOIDED`). RPB không có phiếu chi.

### 2.1 Bán hàng, món, KM, hội viên (`from=D1&to=D2`)

| AT | Hành động | Kết quả mong đợi |
|---|---|---|
| AT-RP-01 | R2, ADMIN, cả 2 CN | `orderCount` 4, `grossSalesVnd` 265.000, `memberDiscountVnd` 8.900, `promotionDiscountVnd` 15.600, `discountVnd` 24.500, `discountRatePercent` 9,2, `netSalesVnd` 240.500, `shippingFeeVnd` 15.000, `collectedVnd` 255.500, `averageOrderVnd` 60.125, `estimatedCogsVnd` 106.000, `grossProfitVnd` 134.500, `itemCount` 7, `drinkCount` 7, `drinksPerDay` 3,5, `drinksPerOrder` 1,8, `cancelledCount` 1, `cancelRatePercent` 20,0. O0 (ngoài kỳ) và O6 (chưa xong) không được tính |
| AT-RP-02 | R2 `groupBy=day` | D1: 2 đơn, thuần 108.000; D2: 2 đơn, thuần 132.500 |
| AT-RP-03 | R2 | `previous` là 12/12–13/12, mọi số 0; `changePercent.netSalesVnd` `null` |
| AT-RP-04 | R2 `groupBy=branch`; `groupBy=channel` | RPA 3 đơn 205.400, RPB 1 đơn 35.100, `growthPercent` `null`. `COUNTER` 175.400 (72,9%), `TAKEAWAY` 30.000 (12,5%), `ONLINE` 35.100 (14,6%) |
| AT-RP-05 | R2 `groupBy=hour` | 24 dòng; giờ 8, 9, 15, 19 mỗi giờ 1 đơn và 1–3 ly; còn lại 0 |
| AT-RP-06 | R2 `from=2026-12-07` `groupBy=week`; `groupBy=quarter` | `2026-W50` = 0, `2026-W51` = 4 đơn; một dòng `2026-Q4` = 4 đơn |
| AT-RP-07 | R2 `groupBy=day&splitBy=branch` | Dòng D2: `branches` gồm RPA (1 đơn, 97.400) và RPB (1 đơn, 35.100) |
| AT-RP-08 | R2 khoảng 400 ngày; `from > to`; `groupBy=branch&splitBy=branch` | `422 RP_RANGE_TOO_LONG`; `422 VALIDATION_ERROR`; `422 VALIDATION_ERROR` |
| AT-RP-09 | R3 (mặc định `groupBy=variant`, `limit=5`) | TS01-M: số lượng 5, gộp 195.000, giảm 19.500, thuần 175.500, tỷ trọng 73,0, hạng 1, `trend` `null`. TT01-M: 2, 70.000, 5.000, 65.000, 27,0 |
| AT-RP-10 | R3 `groupBy=category` | `milk-tea` 175.500, `fruit-tea` 65.000 |
| AT-RP-11 | R4 | `T-RP20`: `uses` 1, `ordersGrossSalesVnd` 113.000, `discountVnd` 15.600, `estimatedCogsVnd` 45.200, `estimatedTaxVnd` 10.440, `afterTaxProfitVnd` 41.760, `returnOnDiscountPercent` 267,7 |
| AT-RP-12 | R5 | `activeMembers` 2, `memberOrders` 2 (thuần 65.100), `guestOrders` 2 (175.400), `returningMemberOrders` 1 (O4, vì M2 có O0 trước kỳ), `newOrGuestOrders` 3, `newMembers` 0. `byTier` VIP: 1 đơn, 35.100; SILVER: 1 đơn, 30.000. `retentionByWeek`: `2026-W51` hoạt động 2, quay lại 1, tỷ lệ 50,0. `topCustomers[0]` là M2 (35.100, chi nhánh mua nhiều nhất RPB) |
| AT-RP-13 | R1 `from=D1&to=D2` | `current` như AT-RP-01; `customers.returningMemberOrders` 1, `newOrGuestOrders` 3; `openCount` 1 (O6); `byChannel` như AT-RP-04 |
| AT-RP-14 | R1 `range=today` | `from = to` = hôm nay; `previous` là hôm qua |

### 2.2 Phiếu chi và lãi/lỗ

AT-RP-15..20 tạo phiếu trên chi nhánh thứ ba `RPC` (có QLCN riêng), để không làm đổi số phiếu chi và lãi/lỗ của RPA, RPB.

| AT | Hành động | Kết quả mong đợi |
|---|---|---|
| AT-RP-15 | QLCN RPC: E2 cho RPC | `201`, `PENDING`, mã `PC-RPC-0001`, `createdBy` là QLCN RPC |
| AT-RP-16 | ADMIN: E5 với `lockVersion` 0; E5 lần nữa | `APPROVED`, `reviewedBy` là ADMIN; lần sau `409 RP_INVALID_STATE` |
| AT-RP-17 | ADMIN: E2 cho RPC | `201`, sinh ra `APPROVED`, `reviewedBy` = người lập; mã `PC-RPC-0002` |
| AT-RP-18 | QLCN RPC: E2 cho RPB; ngày mai; số tiền 500 | `403`; `422 RP_EXPENSE_DATE_INVALID`; `422 VALIDATION_ERROR` |
| AT-RP-19 | ADMIN: E6 không ghi chú; có ghi chú | `422 VALIDATION_ERROR`; `REJECTED` |
| AT-RP-20 | QLCN RPA sửa phiếu `PENDING` của chi nhánh RPC; QLCN RPC sửa phiếu `APPROVED` | `404` (ngoài phạm vi đọc như không có, giống OR); `409 RP_INVALID_STATE` |
| AT-RP-21 | E1 `branchId=RPA&from=2026-12-01&to=2026-12-31` | `summary.count` 6, `byStatus` `APPROVED` 3, `PENDING` 1, `REJECTED` 1, `VOIDED` 1; `totalVnd` 1.500.000 (chỉ phiếu `APPROVED`), `pendingTotalVnd` 50.000 |
| AT-RP-22 | R6 `fromMonth=toMonth=2026-12` | RPA: `orderCount` 3, gộp 226.000, giá vốn 90.400, `expenses` (mặt bằng 1.000.000, nhân sự 400.000, điện nước 100.000, khác 0, tổng 1.500.000), chi phí KM 20.600, tổng chi phí 1.611.000, trước thuế −1.385.000, thuế 0, sau thuế −1.385.000, biên −612,8, hòa vốn 2.500.000, mức đạt 9,0, `flags` có `LOSS`. RPB: 2 đơn, gộp 74.000, giá vốn 29.600, chi phí KM 7.400, trước thuế 37.000, thuế 7.400, sau thuế 29.600, biên 40,0, hòa vốn `null`, `flags` có `NO_EXPENSES`. `totals.estimatedTaxVnd` 7.400 |
| AT-RP-23 | R6 `groupBy=month` | Một dòng `2026-12`: gộp 300.000, trước thuế −1.348.000, thuế 7.400 (tổng các ô), sau thuế −1.355.400 |
| AT-RP-24 | E7 hủy phiếu `RENT` → R6 | `VOIDED`; chi phí RPA còn 500.000 |

### 2.3 Quyền, xuất file, unit

| AT | Hành động | Kết quả mong đợi |
|---|---|---|
| AT-RP-25 | QLCN RPA: R2 không `branchId`; R2 `branchId=RPB`; NV POS gọi R2 | Chỉ RPA (3 đơn); `403`; `403` |
| AT-RP-26 | R9 `report=orders&from=D1&to=D2` | `200`, `text/csv`, BOM, `Content-Disposition`, `X-Report-Generated-At`; 6 dòng (O1–O6); có một dòng audit `REPORT_EXPORTED` |
| AT-RP-27 | R9 `report=sales&groupBy=day`; `report=profit-loss` | Dòng cuối "Tổng cộng" khớp AT-RP-01; AT-RP-22 |
| AT-RP-28 | Unit: cờ chi nhánh | 3 tháng trọn liên tiếp lỗ và có phiếu chi → `LOW_MARGIN`; tháng giữa không có phiếu chi → không có `LOW_MARGIN` nhưng có `NO_EXPENSES`; tháng hiện tại không tính vào `LOW_MARGIN` |
| AT-RP-29 | Unit: CSV | Ô có dấu phẩy, ngoặc kép, xuống dòng được bọc đúng; ô bắt đầu bằng `=` có `'` phía trước |
| AT-RP-30 | Unit: kỳ trước của `range=month` vào 31/03 | Kỳ hiện tại 01–31/03; kỳ trước 01–28/02 (tháng trước không đủ ngày thì lấy tới cuối tháng) |

## 3. Đối chiếu màn FE (QLY, nhánh `THuong`)

| Màn | Thành phần FE | Lấy từ |
|---|---|---|
| **Dashboard** | Bộ chọn "Khoảng dữ liệu" hôm nay/tuần/tháng | R1 `range` |
| | Thẻ "Số ly đã bán" so với kỳ trước | R1 `current.drinkCount`, `changePercent.drinkCount` |
| | Thẻ "Doanh thu thuần": Tại quầy / Online + Mang đi | R1 `current.netSalesVnd`, `byChannel` |
| | Thẻ "Lượng khách": Hội viên quay lại / Khách mới, vãng lai | R1 `customers` |
| | Thẻ "Đơn TB (AOV)" | R1 `current.averageOrderVnd` |
| | Thẻ "Hủy / Hoàn đơn" | R1 `current.cancelledCount`, `cancelRatePercent` (hoàn tiền chờ PA) |
| | Thẻ "NL dưới ngưỡng", bảng cảnh báo tồn | **RP-2** (giữ mock hoặc ẩn) |
| | Biểu đồ Doanh thu / Lượng khách / Số ly theo Giờ–Ngày–Tuần–Tháng–Quý | R2 `groupBy` = `hour`…`quarter`; `netSalesVnd` / `orderCount` / `drinkCount` |
| | Biểu đồ lượng khách theo chi nhánh | R2 `splitBy=branch` |
| | Bảng so sánh chi nhánh (doanh thu, khách, tăng trưởng) | R1 `branches` |
| **Báo cáo bán hàng** | Chọn chi nhánh, Theo ngày / tuần / tháng | `branchId`; FE quy ra `from`/`to` |
| | 4 thẻ chỉ số | R2 `totals`, `changePercent` |
| | "Biểu đồ doanh thu & lợi nhuận gộp" | R2 `groupBy=week` (hoặc `day`), `netSalesVnd`, `grossProfitVnd` |
| | "Tỷ trọng kênh bán" | R2 `groupBy=channel`, `sharePercent` |
| | "Phân bổ lượng đơn theo khung giờ" | R2 `groupBy=hour`, `drinkCount` (FE tự gộp thành các khung 8–10h, 11–13h…) |
| | "Top 5 món bán chạy" (`name, category, quantity, revenue, trend`) | R3 (`label`, `category.name`, `quantity`, `netSalesVnd`, `trend.netSalesPercent`) |
| | Nút "Xuất PDF" | Đổi thành "Xuất CSV" → R9 `sales` / `products` |
| **Lãi/lỗ** | Tab chi nhánh, `BranchPlRow` | R6 `groupBy=branch` (ánh xạ ở 01 §2.2); kỳ `oct26`/`q3`/`q4` → `fromMonth`/`toMonth` |
| | Lọc "chỉ chi nhánh lỗ", sắp xếp | FE lọc và sắp trên `rows` |
| | Tab chương trình KM, `PromoCampaignResult` | R4 (ánh xạ ở 01 §2.3); `period` → `startsOn`–`endsOn`; `branchScopeLabel` → `scopeLabel`; `effectiveness` FE tự xếp |
| | Tab "Xu hướng 6 tháng" | R6 `groupBy=month`, 6 tháng gần nhất |
| | Ghi chú số liệu | Hiển thị "Giá vốn, thuế: ước tính {cogsPercent}%, {taxPercent}%" từ `estimates` |
| **Báo cáo khách** | 4 thẻ chỉ số | R5 `summary.totalMembers`, `newMembers`; `vipGold`; `visitsPerMonth`, `vipGoldVisitsPerMonth`. Thẻ "Điểm tích lũy đã đổi" **bỏ** (D-R3) |
| | "Cơ cấu 4 hạng thành viên" | R5 `byTier` |
| | "Tỷ lệ khách quay lại theo tuần" | R5 `retentionByWeek` |
| | Bảng khách thân thiết (`name, phone, tier, totalSpent, ordersCount, points, favoriteBranch`) | R5 `topCustomers` (`netSalesVnd`, `orderCount`) |
| **Phiếu chi** | Danh sách, lọc chi nhánh và danh mục | E1 |
| | 4 thẻ tổng | E1 `meta.summary` |
| | Lập phiếu (mã tự sinh, gửi duyệt) | E2 (BE sinh mã `PC-…`) |
| | Nút "Duyệt" | E5; thêm nút "Từ chối" (E6) và "Hủy phiếu" (E7) |
| | Trạng thái `Đã Duyệt Chi` / `Chờ Duyệt` / `Từ Chối` | `APPROVED` / `PENDING` / `REJECTED`, thêm `VOIDED` "Đã hủy" |
| | Danh mục chuỗi tiếng Việt | Đổi sang enum BR-R14 |
| **Danh sách đơn** | Nút "Xuất dữ liệu" | R9 `orders` với đúng bộ lọc đang chọn |
| **Báo cáo tồn, thu mua, NCC** | — | Giữ mock, chờ RP-2 |

Tải CSV: gọi bằng `fetch` có `Authorization`, đọc `blob()`, rồi tạo link tải. Không mở URL trực tiếp vì như vậy không gửi được token.
