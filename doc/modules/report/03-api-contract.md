# Report (RP) — Hợp đồng API

Thuộc [đặc tả Report](README.md). Tiền tố `/api/v1`.

## 1. Quy ước

Giống [OR §1](../order/03-api-contract.md):
- Mọi route cần token phiên `STAFF`. Route ghi (phiếu chi) cần thêm `Origin` hợp lệ và `X-Requested-With: MilktyWay`.
- Ngày `YYYY-MM-DD`, tháng `YYYY-MM` theo giờ VN. Tiền là số nguyên VND. Phần trăm là số có 1 chữ số thập phân.
- Phạm vi chi nhánh theo BR-R11: `branchId` bỏ trống nghĩa là "mọi chi nhánh tôi được xem".
- Báo cáo trả `meta.generatedAt` và `meta.filters` (bộ lọc đã chuẩn hóa); header `Cache-Control: no-store`.

**`SalesTotals`**, khối chỉ số dùng chung (01 §2.1):

```json
{ "orderCount": 128, "itemCount": 301, "drinkCount": 274, "drinksPerDay": 274.0, "drinksPerOrder": 2.1,
  "grossSalesVnd": 6120000, "memberDiscountVnd": 182000, "promotionDiscountVnd": 240000,
  "discountVnd": 422000, "discountRatePercent": 6.9,
  "netSalesVnd": 5698000, "refundedVnd": 0, "shippingFeeVnd": 90000, "collectedVnd": 5788000,
  "averageOrderVnd": 44516, "estimatedCogsVnd": 2448000, "grossProfitVnd": 3250000,
  "cancelledCount": 6, "cancelledValueVnd": 270000, "cancelRatePercent": 4.5 }
```

**`Estimates`**: `{ "cogsSource": "ACTUAL_OR_ESTIMATED", "cogsPercent": 40, "taxPercent": 20 }` (BR-R10).

## 2. Danh sách endpoint

| Mã | Method | Đường dẫn | Quyền | Màn FE |
|---|---|---|---|---|
| R1 | GET | `/reports/dashboard?range=&from=&to=&branchId=` | `reports.read` | Dashboard |
| R2 | GET | `/reports/sales?from=&to=&branchId=&channel=&groupBy=&splitBy=` | `reports.read` | Báo cáo bán hàng; biểu đồ Dashboard |
| R3 | GET | `/reports/products?from=&to=&branchId=&channel=&groupBy=&categoryId=&sort=&limit=` | `reports.read` | Top món |
| R4 | GET | `/reports/promotions?from=&to=&branchId=` | `reports.read` | Lãi/lỗ, tab chương trình KM |
| R5 | GET | `/reports/customers?from=&to=&branchId=&limit=` | `reports.read` | Báo cáo khách |
| R6 | GET | `/reports/profit-loss?fromMonth=&toMonth=&branchId=&groupBy=` | `reports.read` | Lãi/lỗ, tab chi nhánh và xu hướng |
| E1 | GET | `/expenses?branchId=&category=&status=&from=&to=&q=&page=&pageSize=` | `reports.read` | Phiếu chi |
| E2 | POST | `/expenses` | `expenses.create` | Lập phiếu |
| E3 | PATCH | `/expenses/{expenseId}` | `expenses.create` | Sửa phiếu chờ duyệt |
| E4 | DELETE | `/expenses/{expenseId}?lockVersion=` | `expenses.create` | Xóa phiếu chờ duyệt |
| E5 | POST | `/expenses/{expenseId}/approve` | `expenses.approve` | Duyệt |
| E6 | POST | `/expenses/{expenseId}/reject` | `expenses.approve` | Từ chối |
| E7 | POST | `/expenses/{expenseId}/void` | `expenses.approve` | Hủy phiếu đã duyệt |
| R9 | GET | `/reports/export?report=&…` | `reports.read` | Mọi nút "Xuất" |

## 3. R1 Dashboard

Query: `range` = `today` / `week` / `month` (mặc định `today`), hoặc `from` + `to` (khi có thì bỏ qua `range`); `branchId`.

```json
{ "data": {
  "from": "2026-12-01", "to": "2026-12-18",
  "previous": { "from": "2026-11-01", "to": "2026-11-18" },
  "current": { "…": "SalesTotals" },
  "prior": { "…": "SalesTotals" },
  "changePercent": { "netSalesVnd": 12.5, "orderCount": 8.0, "averageOrderVnd": 4.2, "drinkCount": 9.1, "cancelRatePercent": -0.6 },
  "openCount": 7,
  "byChannel": [ { "channel": "COUNTER", "orderCount": 60, "netSalesVnd": 2650000, "sharePercent": 46.5 },
                 { "channel": "TAKEAWAY", "orderCount": 21, "netSalesVnd": 940000, "sharePercent": 16.5 },
                 { "channel": "ONLINE", "orderCount": 47, "netSalesVnd": 2108000, "sharePercent": 37.0 } ],
  "customers": { "orderCount": 128, "returningMemberOrders": 41, "newOrGuestOrders": 87 },
  "branches": [ { "branch": { "id": "uuid", "code": "CN01", "name": "Bến Nghé" },
                  "netSalesVnd": 2100000, "orderCount": 48, "priorNetSalesVnd": 1900000, "growthPercent": 10.5 } ],
  "attention": [ { "branch": { "id": "uuid", "code": "CN04", "name": "Tân Hưng" },
                   "flags": ["NO_EXPENSES", "BELOW_BREAK_EVEN"] } ],
  "estimates": { "…": "Estimates" }
}, "meta": { "generatedAt": "…", "filters": { "branchIds": null } } }
```

- Thẻ FE: "Số ly đã bán" → `current.drinkCount`; "Doanh thu thuần" → `current.netSalesVnd`, chia "Tại quầy" và "Online / Mang đi" từ `byChannel`; "Lượng khách" → `customers`; "Đơn TB" → `current.averageOrderVnd`; "Hủy / Hoàn đơn" → `current.cancelledCount` và `cancelRatePercent` (hoàn tiền chờ PA).
- Biểu đồ doanh thu / lượng khách / số ly theo giờ, ngày, tuần, tháng, quý: gọi **R2** với `groupBy` tương ứng. Biểu đồ lượng khách theo chi nhánh: R2 với `splitBy=branch`.
- `openCount`: đơn chưa kết thúc (`AWAITING_PAYMENT` → `DELIVERING`) có `business_date` trong khoảng.
- `attention`: chỉ chi nhánh có cờ (BR-R13), tính trên tháng hiện tại và các tháng trước.
- Các ô kho ("NL dưới ngưỡng", "PO sắp về") chưa có (RP-2).

## 4. R2 Báo cáo bán hàng

Query: `from`, `to` (BR-R02), `branchId`, `channel`; `groupBy` = `hour` / `day` (mặc định) / `week` / `month` / `quarter` / `branch` / `channel` / `shift`; `splitBy=branch` (chỉ với nhóm theo thời gian).

```json
{ "data": {
  "totals": { "…": "SalesTotals" },
  "previous": { "from": "2026-11-01", "to": "2026-11-30", "totals": { "…": "SalesTotals" } },
  "changePercent": { "netSalesVnd": 14.8, "orderCount": 6.1, "averageOrderVnd": 8.2, "drinkCount": 7.3, "grossProfitVnd": 13.9 },
  "groupBy": "week",
  "rows": [ { "key": "2026-W49", "label": "Tuần 49 (30/11–06/12)", "from": "2026-11-30", "to": "2026-12-06",
              "…": "SalesTotals",
              "branches": [ { "branchId": "uuid", "orderCount": 120, "netSalesVnd": 5400000, "drinkCount": 260 } ] } ],
  "cancelReasons": [ { "reason": "CONFIRMATION_TIMEOUT", "count": 3, "valueVnd": 135000 } ],
  "estimates": { "…": "Estimates" }
}, "meta": { "generatedAt": "…", "filters": { "from": "2026-12-01", "to": "2026-12-31", "branchIds": null, "channel": null } } }
```

| `groupBy` | `key` | `label` | Thêm |
|---|---|---|---|
| `hour` | `19` | `19:00–19:59` | luôn 24 dòng |
| `day` | `2026-12-01` | `01/12/2026` | |
| `week` | `2026-W49` | `Tuần 49 (30/11–06/12)` | `from`, `to` |
| `month` | `2026-12` | `Tháng 12/2026` | |
| `quarter` | `2026-Q4` | `Quý 4/2026` | |
| `branch` | uuid | `CN01 · Bến Nghé` | `branch`, `prior` (SalesTotals kỳ trước), `growthPercent` |
| `channel` | `COUNTER` | `Tại quầy` | `prior`, `growthPercent`, `sharePercent` |
| `shift` | uuid ca | `CN01-Q1 · 18/12 07:02–15:10` | `shift: { terminalCode, openedAt, closedAt }` |

- `branches` (khi `splitBy=branch`) chỉ gồm chi nhánh có đơn trong nhóm đó.
- Thẻ FE: "Tổng doanh thu" → `totals.netSalesVnd` + `changePercent`; "Số ly" → `drinkCount`, `drinksPerDay`; "AOV" → `averageOrderVnd`, `drinksPerOrder`; "Ưu đãi hội viên & voucher" → `discountVnd`, `discountRatePercent`. Biểu đồ "Doanh thu & lợi nhuận gộp" → `rows[].netSalesVnd`, `rows[].grossProfitVnd`. "Tỷ trọng kênh" → `groupBy=channel`. "Khung giờ" → `groupBy=hour`, `drinkCount`.

Lỗi: `422 RP_RANGE_TOO_LONG`; `422 VALIDATION_ERROR` (`from > to`, `splitBy` với nhóm không phải thời gian); `403 AUTH_FORBIDDEN`.

## 5. R3 Món bán chạy

Query: `from`, `to`, `branchId`, `channel`; `groupBy` = `variant` (mặc định, khớp FE "Trà sữa… (Size L)") / `product` / `category`; `categoryId`; `sort` = `-quantity` (mặc định) / `-netSales`; `limit` 1–200 (mặc định 5).

```json
{ "data": {
  "totals": { "quantity": 301, "netSalesVnd": 5698000 },
  "rows": [ { "rank": 1, "productId": "uuid", "code": "TS01", "name": "Trà sữa trân châu",
              "variantId": "uuid", "sku": "TS01-L", "sizeCode": "L", "label": "Trà sữa trân châu (Size L)",
              "category": { "id": "uuid", "code": "milk-tea", "name": "Trà sữa" },
              "quantity": 86, "orderCount": 71, "grossSalesVnd": 3354000, "discountVnd": 334000,
              "netSalesVnd": 3020000, "sharePercent": 53.0,
              "prior": { "quantity": 77, "netSalesVnd": 2690000 },
              "trend": { "quantityPercent": 11.7, "netSalesPercent": 12.3 } } ]
} }
```

`groupBy=product` bỏ `variantId`, `sku`, `sizeCode`; `category` chỉ còn `category` và số liệu. `trend` là `null` khi kỳ trước bằng 0.

## 6. R4 Hiệu quả chương trình KM

Query: `from`, `to`, `branchId`.

```json
{ "data": {
  "totals": { "uses": 52, "ordersGrossSalesVnd": 3810000, "discountVnd": 812000, "afterTaxProfitVnd": 1185000 },
  "rows": [ { "promotion": { "id": "uuid", "code": "TRASUA20", "name": "Giảm 20% trà sữa", "discountType": "PERCENT",
                             "startsOn": "2026-12-01", "endsOn": "2027-12-31",
                             "branchMode": "ALL", "branches": [], "scopeLabel": "Toàn chuỗi (12 CN)" },
              "uses": 31, "pendingUses": 2, "budgetVnd": 5000000, "budgetUsedVnd": 512000,
              "ordersGrossSalesVnd": 2320000, "discountVnd": 486000, "estimatedCogsVnd": 928000,
              "estimatedTaxVnd": 181200, "afterTaxProfitVnd": 724800, "returnOnDiscountPercent": 149.1 } ],
  "estimates": { "…": "Estimates" }
} }
```

- Chỉ KM có ít nhất một lượt trong kỳ; sắp theo `afterTaxProfitVnd` giảm dần.
- `scopeLabel` do BE ghép: "Toàn chuỗi (n CN)", "CN01, CN02", "Trừ CN03".
- Tính toán theo 01 §2.3: 2.320.000 − 486.000 − 928.000 = 906.000 trước thuế; thuế 20% = 181.200; sau thuế 724.800.

## 7. R5 Báo cáo hội viên

Query: `from`, `to`, `branchId`, `limit` (1–100, mặc định 20).

```json
{ "data": {
  "summary": { "totalMembers": 412, "newMembers": 37, "activeMembers": 96,
               "memberOrders": 148, "memberNetSalesVnd": 6930000, "guestOrders": 210, "guestNetSalesVnd": 9120000,
               "visitsPerMonth": 1.5, "vipGoldVisitsPerMonth": 2.8,
               "returningMemberOrders": 121, "newOrGuestOrders": 237 },
  "vipGold": { "members": 45, "memberPercent": 10.9, "netSalesVnd": 3010000, "revenueSharePercent": 18.8 },
  "byTier": [ { "tier": "VIP", "members": 12, "memberPercent": 2.9, "orderCount": 61, "netSalesVnd": 1820000, "revenueSharePercent": 11.3 },
              { "tier": "GOLD", "…": "…" }, { "tier": "SILVER", "…": "…" }, { "tier": "BRONZE", "…": "…" } ],
  "retentionByWeek": [ { "week": "2026-W49", "label": "Tuần 49", "activeMembers": 40, "returningMembers": 27, "ratePercent": 67.5 } ],
  "topCustomers": [ { "customerId": "uuid", "name": "Khách hàng demo", "phone": "0900000001",
                      "tier": "VIP", "points": 1312, "orderCount": 7, "netSalesVnd": 402000,
                      "lastOrderAt": "…", "favoriteBranch": { "id": "uuid", "code": "CN01", "name": "Bến Nghé" } } ]
} }
```

- `byTier.members` đếm **mọi** hội viên theo hạng hiện tại (cơ cấu hạng); số đơn và doanh thu chỉ trong kỳ.
- Thẻ FE "Điểm tích lũy đã đổi" không có (D-R3).
- `revenueSharePercent` tính trên tổng doanh thu thuần của kỳ (hội viên + vãng lai).

## 8. R6 Lãi/lỗ

Query: `fromMonth`, `toMonth` (`YYYY-MM`, mặc định tháng trước; ≤ 12 tháng; một quý = 3 tháng), `branchId`, `groupBy` = `branch` (mặc định) / `month`.

```json
{ "data": {
  "fromMonth": "2026-10", "toMonth": "2026-12", "partial": true,
  "totals": { "orderCount": 5600, "grossSalesVnd": 260000000, "estimatedCogsVnd": 104000000,
              "expenses": { "rentVnd": 75000000, "payrollVnd": 90000000, "utilitiesVnd": 12000000, "otherVnd": 4000000, "totalVnd": 181000000 },
              "promotionCostVnd": 15000000, "totalCostVnd": 300000000, "preTaxProfitVnd": -40000000,
              "estimatedTaxVnd": 0, "afterTaxProfitVnd": -40000000, "netMarginPercent": -15.4,
              "breakEvenSalesVnd": 301666667, "breakEvenPercent": 86.2 },
  "rows": [ { "branch": { "id": "uuid", "code": "CN01", "name": "Bến Nghé" },
              "…": "cùng field như totals",
              "flags": ["LOSS"] } ],
  "estimates": { "…": "Estimates" }
} }
```

- `groupBy=branch`: một dòng mỗi chi nhánh, cộng dồn cả kỳ (tab "Chi nhánh"). `groupBy=month`: một dòng mỗi tháng, gộp các chi nhánh trong phạm vi, có `month` và `partial` (tab "Xu hướng 6 tháng").
- Thuế ước tính tính cho **từng ô (chi nhánh, tháng)** rồi mới cộng (01 §2.2), nên dòng chi nhánh, dòng tháng và `totals` luôn khớp nhau.
- Ánh xạ FE `BranchPlRow` ở 01 §2.2. Nút "Chỉ chi nhánh lỗ" lọc theo `afterTaxProfitVnd < 0` hoặc cờ `LOSS`.

## 9. Phiếu chi

**`Expense`**:

```json
{ "id": "uuid", "code": "PC-CN01-0021", "branch": { "id": "uuid", "code": "CN01", "name": "Bến Nghé" },
  "category": "RENT", "amountVnd": 35000000, "expenseDate": "2026-10-28",
  "description": "Tiền thuê mặt bằng kỳ 2 tháng 10/2026", "attachmentName": "HD-VAT-892.pdf",
  "attachmentFileId": "uuid",
  "attachment": { "fileId": "uuid", "name": "HD-VAT-892.pdf", "contentType": "application/pdf", "sizeBytes": 182044 },
  "status": "APPROVED",
  "createdBy": { "id": "uuid", "name": "Trần Thu Hà" },
  "reviewedBy": { "id": "uuid", "name": "Chủ doanh nghiệp" }, "reviewedAt": "…", "reviewNote": null,
  "voidedBy": null, "voidedAt": null, "voidReason": null,
  "lockVersion": 1, "createdAt": "…", "updatedAt": "…" }
```

`createdBy`, `reviewedBy` lấy tên từ bảng `users` lúc đọc.

**Chứng từ đính kèm (M06).** Tải tệp bằng `POST /files?purpose=EXPENSE`, rồi gửi `attachmentFileId` ở E2 hoặc E3. Tệp phải ở trạng thái `READY`, đúng mục đích `EXPENSE`, do chính người gọi tải lên và chưa gắn với phiếu chi khác; sai thì trả `422 FILE_ATTACHMENT_INVALID`. Khi gắn tệp mà không gửi `attachmentName`, nhãn lấy theo tên tệp. `attachmentName` vẫn nhận chữ tự do như trước để tương thích. Xem tệp bằng `GET /files/{attachmentFileId}`: ADMIN và QLCN của chi nhánh phiếu chi được xem. Tệp đã gắn thì không xóa được (`409 FILE_IN_USE`).

### E1 `GET /expenses`

Query: `branchId`, `category`, `status`, `from`, `to` (theo `expenseDate`), `q` (mã phiếu, mô tả), `page`, `pageSize`. Response: `data: Expense[]` (mới nhất trước), `meta` phân trang và `meta.summary` cho **toàn bộ bộ lọc** (không chỉ trang hiện tại):

```json
"summary": { "count": 42, "totalVnd": 96500000, "pendingTotalVnd": 2400000,
             "byCategory": { "RENT": 60000000, "PAYROLL": 28000000, "UTILITIES": 6850000, "MAINTENANCE": 850000, "WASTE": 700000, "SUPPLIES": 100000 },
             "byStatus": { "PENDING": 3, "APPROVED": 38, "REJECTED": 1, "VOIDED": 0 },
             "amountByStatus": { "PENDING": 2400000, "APPROVED": 96500000, "REJECTED": 500000, "VOIDED": 0 } }
```

Các thẻ FE "Tổng chi đang lọc", "Tiền thuê mặt bằng", "Lương nhân sự ca", "Điện nước & hủy hàng" lấy từ `summary` (thẻ cuối = `UTILITIES + WASTE`).

`count` và `byStatus` đếm mọi phiếu trong bộ lọc (dùng cho phân trang). `totalVnd` và `byCategory` **chỉ cộng phiếu `APPROVED`**, cùng quy tắc với P&L: phiếu `PENDING` còn có thể bị từ chối, phiếu `REJECTED` và `VOIDED` không phải là chi. `pendingTotalVnd` là tổng phiếu đang chờ duyệt; `amountByStatus` là tổng tiền theo từng trạng thái.

### E2 `POST /expenses`

```json
{ "branchId": "uuid", "category": "UTILITIES", "amountVnd": 6850000, "expenseDate": "2026-12-17",
  "description": "Hóa đơn điện máy lạnh & máy làm đá", "attachmentName": "EVN-202612.pdf" }
```

Response `201` `Expense`: `PENDING` khi người lập là QLCN; `APPROVED` (người duyệt là chính người lập) khi là ADMIN. Lỗi: `403` (chi nhánh ngoài phạm vi), `404 RESOURCE_NOT_FOUND` (chi nhánh), `422 RP_EXPENSE_DATE_INVALID` (sau hôm nay hoặc trước 01/01/2026), `422 VALIDATION_ERROR`.

### E3 `PATCH /expenses/{expenseId}`

Body: các field của E2 muốn đổi (trừ `branchId`) + `lockVersion`. Chỉ phiếu `PENDING`; QLCN chỉ sửa phiếu mình lập. `attachmentFileId`: gửi id khác để thay tệp (tệp cũ được gỡ ra, người tải có thể xóa); `null` để gỡ tệp, khi đó `attachmentName` cũng về `null` nếu không gửi kèm; gửi lại đúng id đang gắn thì không đổi gì. Lỗi: `409 RP_INVALID_STATE`, `409 RP_VERSION_CONFLICT`, `403`.

### E4 `DELETE /expenses/{expenseId}?lockVersion=`

Như E3, response `204`.

### E5, E6, E7

| Endpoint | Body | Từ → sang |
|---|---|---|
| E5 `approve` | `{ "lockVersion": 0, "note": "" }` (`note` ≤ 500, tùy chọn) | `PENDING` → `APPROVED` |
| E6 `reject` | `{ "lockVersion": 0, "note": "Thiếu hóa đơn" }` (`note` 3–500, bắt buộc) | `PENDING` → `REJECTED` |
| E7 `void` | `{ "lockVersion": 1, "reason": "Nhập trùng phiếu PC-CN01-0020" }` (3–500) | `APPROVED` → `VOIDED` |

Response `200` `Expense`. Lỗi: `409 RP_INVALID_STATE` (sai trạng thái), `409 RP_VERSION_CONFLICT` (`details.current`), `403`.

## 10. R9 Xuất CSV

`GET /reports/export?report={report}&…`, trả `text/csv; charset=utf-8`, `Content-Disposition: attachment; filename="…"`, `X-Report-Generated-At` (BR-R12).

| `report` | Bộ lọc | Mỗi dòng |
|---|---|---|
| `sales` | như R2 (không `splitBy`) | một nhóm; dòng cuối "Tổng cộng" |
| `products` | như R3 (không giới hạn `limit`) | một món |
| `promotions` | như R4 | một chương trình |
| `customers` | như R5 (`limit` ≤ 5.000) | một hội viên |
| `profit-loss` | như R6 | một chi nhánh hoặc một tháng; dòng cuối "Tổng cộng" |
| `expenses` | như E1 (không phân trang) | một phiếu chi |
| `orders` | như S2 của OR (`branchId`, `status`, `channel`, `preparation`, `delivery`, `shiftId`, `paymentStatus`, `from`, `to`, `q`) | một đơn |

Cột của `orders`:

```csv
Mã đơn,Ngày,Giờ,Chi nhánh,Kênh,Trạng thái,Thanh toán,Khách,Số món,Tạm tính,Giảm hội viên,Giảm KM,Phí giao,Tổng,Mã KM,Ca
CN01-261218-0007,18/12/2026,08:15,CN01,Tại quầy,Hoàn tất,Đã thanh toán,Nguyễn Minh Anh,3,113000,5000,14910,0,93090,TRASUA20,CN01-Q1 07:02
```

Mỗi lần xuất ghi audit `REPORT_EXPORTED` (`details`: `report`, bộ lọc, số dòng). Lỗi như báo cáo tương ứng, cộng `422 RP_EXPORT_TOO_LARGE`.

## 11. Mã lỗi

| HTTP | Mã | Khi nào |
|---|---|---|
| 403 | `AUTH_FORBIDDEN` | Không có quyền; `branchId` ngoài phạm vi; QLCN sửa phiếu do người khác lập |
| 404 | `RESOURCE_NOT_FOUND` | Không có phiếu chi, phiếu của chi nhánh ngoài phạm vi, hoặc chi nhánh không tồn tại |
| 409 | `RP_VERSION_CONFLICT` | `lockVersion` lệch; `details.current` |
| 409 | `RP_INVALID_STATE` | Thao tác không hợp với trạng thái phiếu chi |
| 422 | `RP_RANGE_TOO_LONG` | Quá 366 ngày hoặc quá 12 tháng |
| 422 | `RP_EXPENSE_DATE_INVALID` | Ngày chi sau hôm nay hoặc trước 01/01/2026 |
| 422 | `RP_EXPORT_TOO_LARGE` | Xuất quá 50.000 dòng |
| 422 | `VALIDATION_ERROR` | Sai schema |
