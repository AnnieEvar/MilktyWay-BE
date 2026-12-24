# Report (RP) — Yêu cầu

Thuộc [đặc tả Report](README.md).

## 1. Phạm vi

**Trong phạm vi (RP-1)**, theo từng màn FE QLY:

| Màn FE | Phần BE làm |
|---|---|
| Dashboard | Chỉ số theo khoảng (hôm nay/tuần/tháng hoặc tùy chọn) so kỳ trước; tách kênh; hội viên quay lại với khách mới/vãng lai; tỷ lệ hủy; so sánh chi nhánh; chi nhánh cần chú ý; biểu đồ lấy từ báo cáo bán hàng |
| Báo cáo bán hàng | Doanh thu, số ly, AOV, giảm giá, lợi nhuận gộp ước tính; nhóm theo giờ/ngày/tuần/tháng/quý/chi nhánh/kênh/ca; so kỳ trước; top món kèm xu hướng |
| Lãi/lỗ | Theo chi nhánh và theo tháng: doanh thu, giá vốn ước tính, chi phí theo danh mục từ phiếu chi đã duyệt, chi phí KM, thuế ước tính, lợi nhuận sau thuế, biên, hòa vốn; hiệu quả từng chương trình KM |
| Báo cáo khách | Tổng hội viên, hội viên mới, cơ cấu hạng và doanh thu theo hạng, tần suất ghé, tỷ lệ quay lại theo tuần, top khách |
| Phiếu chi | Lập, sửa, duyệt, từ chối, hủy phiếu chi; danh sách có tổng theo danh mục |
| Danh sách đơn (nút xuất) | Xuất CSV đúng bộ lọc của màn |

**RP-2 (sau IN):** tồn kho, cận hạn, hao hụt, tiêu hao, thu mua, nhà cung cấp, các ô kho của dashboard, giá vốn thật.

**Ngoài phạm vi:** kế toán tài chính, hóa đơn điện tử, điểm đã đổi (D-R3), dự báo, báo cáo theo nhân viên, tải file đính kèm thật của phiếu chi.

## 2. Cách tính

Chỉ số bán hàng chỉ tính trên **đơn ghi nhận**: `status = COMPLETED`, `business_date` trong `[from, to]` (BR-R01).

### 2.1 Bán hàng

| Chỉ số | Field | Cách tính |
|---|---|---|
| Doanh thu gộp | `grossSalesVnd` | `Σ subtotal_vnd` |
| Giảm hội viên | `memberDiscountVnd` | `Σ member_discount_vnd` |
| Giảm khuyến mãi | `promotionDiscountVnd` | `Σ promotion_discount_vnd` |
| Tổng giảm giá | `discountVnd` | hội viên + khuyến mãi. FE gọi là "Ưu đãi hội viên & voucher" hoặc "chi phí KM" |
| Tỷ lệ giảm giá | `discountRatePercent` | `discount / gross × 100` |
| **Doanh thu thuần** | `netSalesVnd` | `gross − discount − refunded` (không gồm phí giao) |
| Phí giao | `shippingFeeVnd` | `Σ shipping_fee_vnd` |
| Tiền thu | `collectedVnd` | `Σ total_vnd` |
| Số đơn = lượt khách | `orderCount` | Số đơn ghi nhận (RQ-03) |
| Số món | `itemCount` | `Σ order_items.quantity` (combo tính 1) |
| Số ly | `drinkCount` | `Σ quantity` của dòng `productType = DRINK` |
| Ly trung bình / ngày | `drinksPerDay` | `drinkCount / số ngày của kỳ`, 1 chữ số thập phân |
| Ly trung bình / đơn | `drinksPerOrder` | `drinkCount / orderCount`, 1 chữ số thập phân |
| **AOV** | `averageOrderVnd` | `round(netSales / orderCount)`; 0 khi không có đơn |
| Giá vốn | `estimatedCogsVnd` | Giá vốn thật của đơn có `cost_of_goods_vnd` (OR-3) + `round(gross còn lại × COGS% / 100)` (D-R4) |
| Phần giá vốn thật | `actualCogsVnd` | `Σ cost_of_goods_vnd` của nhóm |
| **Lợi nhuận gộp ước tính** | `grossProfitVnd` | `netSales − estimatedCogs` |
| Đơn hủy | `cancelledCount`, `cancelledValueVnd` | Đơn `CANCELLED` có `business_date` trong kỳ; giá trị = `Σ subtotal_vnd` |
| Tỷ lệ hủy | `cancelRatePercent` | `cancelled / (orderCount + cancelled) × 100` |
| Hoàn tiền | `refundedVnd` | `Σ refunds.amount_vnd` của các đơn `COMPLETED` trong nhóm (BR-R04) |
| Thay đổi so kỳ trước | `changePercent.{field}` | `(hiện tại − trước) / trước × 100`; `null` khi kỳ trước bằng 0 |

Mọi tỷ lệ và phần trăm làm tròn 1 chữ số thập phân.

### 2.2 Lãi/lỗ (theo chi nhánh, theo kỳ tháng)

Khớp `BranchPlRow` của `ProfitLossPage`:

| FE | Field BE | Cách tính |
|---|---|---|
| `orders` | `orderCount` | Như 2.1 |
| `revenue` | `grossSalesVnd` | Doanh thu gộp |
| `cogs` | `estimatedCogsVnd` | Như 2.1 |
| `opexRent` | `expenses.rentVnd` | Phiếu chi **đã duyệt**, danh mục `RENT`, ngày chi trong kỳ |
| `opexStaff` | `expenses.payrollVnd` | `PAYROLL` |
| `opexUtils` | `expenses.utilitiesVnd` | `UTILITIES` |
| (mới) | `expenses.otherVnd` | `MAINTENANCE` + `WASTE` + `SUPPLIES` |
| `promoCost` | `promotionCostVnd` | `discountVnd` (hội viên + KM) |
| `refunded` | `refundedVnd` | Hoàn tiền trên đơn `COMPLETED` của ô (BR-R04) |
| `totalCost` | `totalCostVnd` | `cogs + Σ expenses + promotionCost + refunded` |
| `preTaxBalance` | `preTaxProfitVnd` | `gross − totalCost` (= `net − cogs − expenses`) |
| `taxAmount` | `estimatedTaxVnd` | Tính cho **từng ô (chi nhánh, tháng)**: `round(preTax × TAX% / 100)` khi `preTax > 0`, ngược lại 0; dòng gộp nhiều ô là tổng thuế các ô (nên tab chi nhánh và tab xu hướng khớp nhau) |
| `afterTaxProfit` | `afterTaxProfitVnd` | `preTax − tax` |
| `netMarginPct` | `netMarginPercent` | `afterTax / gross × 100`; `null` khi gross = 0 |
| (dashboard) | `breakEvenSalesVnd` | `ceil(Σ expenses / (1 − COGS%/100))`: doanh thu gộp cần để bù chi phí vận hành (FE: `fixed / 0.6`) |
| (dashboard) | `breakEvenPercent` | `gross / breakEven × 100`; `null` khi chưa có phiếu chi |

### 2.3 Hiệu quả chương trình KM

Khớp `PromoCampaignResult`:

| FE | Field BE | Cách tính |
|---|---|---|
| `usageCount` | `uses` | Lượt `APPLIED` trên đơn ghi nhận trong kỳ |
| `budget` | `budgetVnd` | Từ PM |
| `campaignRevenue` | `ordersGrossSalesVnd` | Doanh thu gộp của các đơn có dùng mã |
| `discountCost` | `discountVnd` | Tổng `discount_vnd` của mã đó (không gồm giảm hội viên) |
| `cogsCost` | `estimatedCogsVnd` | `round(ordersGross × COGS% / 100)` |
| `taxAmount` | `estimatedTaxVnd` | Thuế ước tính trên `ordersGross − discount − cogs` khi dương |
| `afterTaxProfit` | `afterTaxProfitVnd` | `ordersGross − discount − cogs − tax` |
| `effectiveness` | — | FE tự xếp loại từ `afterTaxProfitVnd` và `returnOnDiscountPercent` |
| (mới) | `returnOnDiscountPercent` | `afterTaxProfit / discount × 100` |

Chi phí vận hành (phiếu chi) không phân bổ cho từng chương trình.

### 2.4 Hội viên

| Chỉ số | Field | Cách tính |
|---|---|---|
| Tổng hội viên | `totalMembers` | Khách có `joined_at` tính tới hết `to` |
| Hội viên mới | `newMembers` | `joined_at` (ngày VN) trong `[from, to]` |
| Hội viên hoạt động | `activeMembers` | Hội viên có ít nhất một đơn ghi nhận trong kỳ |
| Theo hạng | `byTier[]` | Mỗi hạng (hạng **hiện tại** theo điểm, PM): số hội viên, % số hội viên, số đơn, doanh thu thuần, % doanh thu toàn bộ |
| VIP + Gold | `vipGold` | Gộp hai hạng VIP, GOLD: số hội viên, % hội viên, % doanh thu thuần |
| Tần suất ghé / tháng | `visitsPerMonth` | `đơn của hội viên / activeMembers / (số ngày kỳ / 30)`; thêm `vipGoldVisitsPerMonth` cho VIP + Gold |
| Tỷ lệ quay lại theo tuần | `retentionByWeek[]` | Với mỗi tuần ISO trong kỳ: hội viên có đơn trong tuần **và** đã có đơn ghi nhận trước tuần đó / hội viên có đơn trong tuần × 100 |
| Lượt hội viên quay lại | `returningMemberOrders` | Đơn của hội viên đã có đơn ghi nhận trước `from` (dùng cho thẻ "Lượng khách" của dashboard) |
| Lượt khách mới / vãng lai | `newOrGuestOrders` | `orderCount − returningMemberOrders` |
| Top khách | `topCustomers[]` | Hội viên sắp theo doanh thu thuần trong kỳ: số đơn, doanh thu thuần, lần mua gần nhất, chi nhánh mua nhiều nhất, hạng và điểm hiện tại |

## 3. Yêu cầu chức năng

Ưu tiên: **M** = bắt buộc trong RP-1, **S** = nên có.

| Mã | Yêu cầu | Ưu tiên | Tiêu chí chấp nhận |
|---|---|---|---|
| RP-FR-01 | Dashboard | M | Khoảng `today` / `week` / `month` (tính tới hôm nay) hoặc `from`–`to`; chỉ số 2.1 so kỳ trước; tách 3 kênh; hội viên quay lại với khách mới/vãng lai; số đơn đang xử lý; so sánh chi nhánh (thuần, số đơn, % tăng trưởng); chi nhánh cần chú ý |
| RP-FR-02 | Báo cáo bán hàng | M | Khoảng ≤ 366 ngày, lọc chi nhánh và kênh; nhóm `hour`/`day`/`week`/`month`/`quarter`/`branch`/`channel`/`shift`; mỗi dòng có chỉ số 2.1 gồm lợi nhuận gộp; nhóm theo thời gian có thể tách theo chi nhánh (`splitBy=branch`) cho biểu đồ lượng khách từng chi nhánh; nhóm `branch`/`channel` có số kỳ trước cho từng dòng |
| RP-FR-03 | Món bán chạy | M | Theo món, size hoặc nhóm món; số lượng, gộp, giảm, thuần, số đơn, tỷ trọng, hạng; **xu hướng** so kỳ trước (số lượng và thuần) |
| RP-FR-04 | Hiệu quả chương trình KM | M | Mỗi mã có lượt trong kỳ: các field 2.3, phạm vi chi nhánh và ngày chạy của KM, lượt còn treo |
| RP-FR-05 | Báo cáo hội viên | M | Các chỉ số 2.4 |
| RP-FR-06 | Phiếu chi | M | Lập, sửa (khi chờ duyệt), duyệt, từ chối, hủy; danh sách lọc theo chi nhánh, danh mục, trạng thái, khoảng ngày, từ khóa; tổng theo danh mục của bộ lọc |
| RP-FR-07 | Lãi/lỗ | M | Theo kỳ tháng (≤ 12 tháng): mỗi chi nhánh các field 2.2; xu hướng theo tháng (`groupBy=month`); tổng toàn bộ; chi nhánh lỗ; nhãn nguồn số liệu |
| RP-FR-08 | Cờ chi nhánh | S | `LOSS`, `LOW_MARGIN`, `NO_EXPENSES`, `BELOW_BREAK_EVEN` (BR-R13). Chỉ cảnh báo |
| RP-FR-09 | Xuất CSV | M | Các báo cáo trên, danh sách phiếu chi và **danh sách đơn** (bộ lọc như S2 của OR); ghi audit `REPORT_EXPORTED` |

## 4. Quy tắc nghiệp vụ

### 4.1 Báo cáo

| Mã | Quy tắc |
|---|---|
| BR-R01 | **Đơn ghi nhận.** Chỉ đơn `COMPLETED`, xếp vào `business_date` (D-R7) kể cả khi hoàn tất sau nửa đêm. Đơn hủy không vào doanh thu. |
| BR-R02 | **Khoảng ngày.** `from`, `to` là ngày VN, tính cả hai đầu; `from ≤ to`; tối đa 366 ngày (`422 RP_RANGE_TOO_LONG`). Mặc định 30 ngày gần nhất. Dashboard nhận thêm `range`: `today` = hôm nay; `week` = từ thứ Hai tuần này tới hôm nay; `month` = từ ngày 1 tháng này tới hôm nay. |
| BR-R03 | **Kỳ trước.** Cùng số ngày, kết thúc ngay trước `from`. Riêng `range=week`/`month` so với **cùng số ngày đầu** của tuần/tháng trước (ví dụ 1–18/12 so với 1–18/11); tháng trước không đủ ngày thì lấy tới cuối tháng đó (31/03 so với 01–28/02). |
| BR-R04 | **Hoàn tiền (PA).** Khoản hoàn của đơn `COMPLETED` trừ khỏi doanh thu thuần, xếp vào **`business_date` của đơn** (không theo ngày hoàn) để mọi cách nhóm — giờ, ca, kênh, chi nhánh — khớp nhau và khớp P&L. Đơn hoàn toàn phần khi chưa hoàn tất đã chuyển `CANCELLED` nên không vào doanh thu. Báo cáo món (R3) cũng trừ hoàn tiền: khoản hoàn của đơn chia cho các dòng món theo tỷ lệ `lineTotalVnd − discountVnd`, tối đa bằng giá trị món của đơn (phần hoàn vượt, như phí giao, không tính vào món); mỗi dòng có `refundedVnd`. Báo cáo khuyến mãi (R4) trừ toàn bộ khoản hoàn của các đơn dùng mã khỏi lợi nhuận của chiến dịch (`refundedVnd`). |
| BR-R05 | **Nhóm theo thời gian.** `hour`: 0–23 theo giờ VN của `created_at`, đủ 24 dòng. `day`: mọi ngày trong kỳ. `week`: tuần ISO từ thứ Hai, khóa `2026-W51`. `month`: `2026-12`. `quarter`: `2026-Q4`. Nhóm không có đơn vẫn có dòng với số 0. `shift`: theo ca (chỉ đơn tại quầy/mang đi), kèm mã quầy, giờ mở/đóng. |
| BR-R06 | **Món.** Gộp theo `product_id` (`product`), `variant_id` (`variant`, kèm size; FE đang hiển thị dạng này) hoặc `category_id` của món (`category`). Tên lấy từ ảnh chụp trên dòng đơn mới nhất trong kỳ. Xu hướng: so cùng khóa ở kỳ trước. |
| BR-R07 | **Khuyến mãi.** Chỉ lượt `APPLIED` trên đơn ghi nhận; lượt trên đơn chưa kết thúc tính `pendingUses`. Ngân sách đã dùng lấy như PM (mọi lượt `APPLIED`, không lọc theo kỳ). Lọc `branchId` nghĩa là lượt dùng tại chi nhánh đó. |
| BR-R08 | **Hội viên.** Theo 2.4. Hạng và điểm là giá trị **hiện tại**. Top khách mặc định 20, tối đa 100. |
| BR-R09 | **Lãi/lỗ.** Kỳ là các tháng trọn `[fromMonth, toMonth]` (≤ 12). Doanh thu theo `business_date` của đơn; chi phí theo `expense_date` của phiếu **đã duyệt**. Tháng hiện tại tính tới hôm nay và có `partial: true`. |
| BR-R10 | **Nguồn số liệu.** Response lãi/lỗ, hiệu quả KM và báo cáo bán hàng kèm `estimates: { cogsSource: "ACTUAL_OR_ESTIMATED", cogsPercent, taxPercent }`: đơn đã trừ kho đủ khi hoàn tất dùng giá vốn thật theo lô, các đơn khác dùng `cogsPercent` (doc/modules/order/07-stock-and-invoices.md §3). |
| BR-R11 | **Phạm vi chi nhánh.** ADMIN: mọi chi nhánh hoặc một chi nhánh. QLCN: chỉ chi nhánh được phân công; `branchId` khác thì `403`; bỏ trống là mọi chi nhánh của họ. |
| BR-R12 | **CSV.** UTF-8 có BOM, phân cách dấu phẩy, xuống dòng CRLF; giá trị chứa dấu phẩy, ngoặc kép hoặc xuống dòng thì bọc ngoặc kép; tiền là số nguyên; tên cột tiếng Việt; ô bắt đầu bằng `=`, `+`, `-`, `@` thì thêm `'` (chống chèn công thức). Tên file `{report}_{from}_{to}_{yyyyMMddHHmm}.csv`; tối đa 50.000 dòng (`422 RP_EXPORT_TOO_LARGE`); header `X-Report-Generated-At`. |
| BR-R13 | **Cờ chi nhánh.** `LOSS`: lợi nhuận sau thuế < 0 trong kỳ. `NO_EXPENSES`: có tháng trong kỳ (kể cả tháng đang chạy) không có phiếu chi đã duyệt; lợi nhuận khi đó bị thổi phồng. `LOW_MARGIN`: lợi nhuận sau thuế âm `REPORT_LOW_MARGIN_MONTHS` (mặc định 3) tháng trọn liên tiếp có phiếu chi, tính lùi từ tháng trước tháng hiện tại. `BELOW_BREAK_EVEN`: tháng hiện tại có mức đạt hòa vốn < tỷ lệ số ngày đã qua trong tháng. |

### 4.2 Phiếu chi

| Mã | Quy tắc |
|---|---|
| BR-R14 | **Danh mục** (khớp FE): `RENT` Mặt bằng, `PAYROLL` Lương & thưởng ca, `UTILITIES` Điện nước, `MAINTENANCE` Bảo trì máy, `WASTE` Hủy nguyên liệu cận date, `SUPPLIES` Vật tư quầy & bao bì. Lãi/lỗ gộp `MAINTENANCE` + `WASTE` + `SUPPLIES` vào `otherVnd`. |
| BR-R15 | **Nội dung.** Chi nhánh; danh mục; số tiền 1.000–10.000.000.000; ngày chi (ngày VN, không sau hôm nay, không trước 01/01/2026); mô tả 3–500; tên file đính kèm ≤ 200 (tùy chọn). Mã phiếu `PC-{mã CN}-{số 4 chữ số}`, số tăng theo chi nhánh. |
| BR-R16 | **Trạng thái.** `PENDING` → `APPROVED` (ADMIN duyệt) hoặc `REJECTED` (ADMIN từ chối, bắt buộc ghi chú 3–500). `APPROVED` → `VOIDED` (ADMIN hủy, bắt buộc lý do). `REJECTED` và `VOIDED` là trạng thái cuối. Phiếu do ADMIN lập thì sinh ra ở `APPROVED`, người duyệt là chính ADMIN đó (D-R5). |
| BR-R17 | **Ai làm gì.** QLCN: lập phiếu cho chi nhánh của mình; sửa hoặc xóa phiếu `PENDING` do chính mình lập. ADMIN: lập phiếu cho mọi chi nhánh; sửa hoặc xóa phiếu `PENDING` bất kỳ; duyệt, từ chối, hủy. Phiếu đã duyệt không sửa, không xóa. |
| BR-R18 | **Cập nhật có điều kiện.** Mọi thao tác sau khi tạo gửi `lockVersion`; lệch thì `409 RP_VERSION_CONFLICT`. Mọi thao tác ghi `audit_logs`: `EXPENSE_CREATED`, `EXPENSE_UPDATED`, `EXPENSE_DELETED`, `EXPENSE_APPROVED`, `EXPENSE_REJECTED`, `EXPENSE_VOIDED`. |

## 5. Phân quyền

Mở rộng [permissions.ts](../../../src/modules/auth-users/domain/permissions.ts).

| Quyền | Vai trò | Dùng cho |
|---|---|---|
| `reports.read` (đã có) | ADMIN, BRANCH_MANAGER | Mọi báo cáo RP-1, xem phiếu chi, xuất CSV; trong phạm vi BR-R11 |
| `expenses.create` (mới) | ADMIN, BRANCH_MANAGER | Lập, sửa, xóa phiếu chờ duyệt (BR-R17) |
| `expenses.approve` (mới) | ADMIN | Duyệt, từ chối, hủy phiếu chi |

NV POS và nhân viên kho không xem báo cáo bán hàng. `reports.inventory` (đã có) để dành cho RP-2.

## 6. Use case

| Mã | Use case | Tác nhân | Luồng chính | Ngoại lệ | Quy tắc |
|---|---|---|---|---|---|
| RP-UC-01 | Xem dashboard | ADMIN, QLCN | Chọn hôm nay/tuần/tháng → xem chỉ số so kỳ trước, kênh, lượt khách, so sánh chi nhánh; đổi biểu đồ doanh thu/lượt khách/số ly theo giờ…quý | — | BR-R01..R05 |
| RP-UC-02 | Xem báo cáo bán hàng | ADMIN, QLCN | Chọn kỳ, chi nhánh → xem thẻ chỉ số, biểu đồ doanh thu + lợi nhuận gộp, kênh, khung giờ, top món kèm xu hướng → xuất CSV | Kỳ quá 366 ngày → 422 | BR-R01..R06, R12 |
| RP-UC-03 | Lập phiếu chi | QLCN | Chọn danh mục, số tiền, ngày, mô tả, tên file → gửi duyệt | Ngày tương lai, số tiền sai → 422 | BR-R14..R17 |
| RP-UC-04 | Duyệt phiếu chi | ADMIN | Xem phiếu chờ duyệt → duyệt hoặc từ chối kèm ghi chú | Người khác vừa xử lý → 409 | BR-R16, R18 |
| RP-UC-05 | Xem lãi/lỗ | ADMIN, QLCN | Chọn tháng/quý → so các chi nhánh; xem chi nhánh lỗ; tab chương trình KM; tab xu hướng 6 tháng | Thiếu phiếu chi → cờ `NO_EXPENSES` | BR-R09, R10, R13 |
| RP-UC-06 | Xem báo cáo hội viên | ADMIN, QLCN | Chọn kỳ → cơ cấu hạng, tần suất, tỷ lệ quay lại, top khách | — | BR-R08 |
| RP-UC-07 | Xuất danh sách đơn | ADMIN, QLCN | Lọc ở màn danh sách đơn → "Xuất dữ liệu" → tải CSV | Quá 50.000 dòng → 422 | BR-R12 |
