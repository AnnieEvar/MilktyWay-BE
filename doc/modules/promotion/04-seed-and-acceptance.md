# Promotion (PM) — Seed, nghiệm thu, việc FE phải sửa

Thuộc [đặc tả Promotion](README.md).

## 1. Dữ liệu seed

`scripts/seed/promotion.seed.ts`, upsert theo `code`, chạy hai lần không đổi kết quả. Chạy sau seed CA (cần chi nhánh, danh mục). KM seed dùng khoảng ngày rộng và khung giờ cả ngày để demo lúc nào cũng thử được.

Giá seed của CA dùng trong ví dụ: TS01-M (Trà sữa trân châu, danh mục `milk-tea`) 39.000; TT01-M (Trà đào, `fruit-tea`) 35.000.

| Mã | Tên | Loại | Phạm vi món | Kênh | Chi nhánh | Ngày · giờ | Giới hạn | Cộng dồn | Trạng thái |
|---|---|---|---|---|---|---|---|---|---|
| `TRASUA20` | Giảm 20% trà sữa | `PERCENT` 20 | danh mục `milk-tea`, tối thiểu 1 ly | cả 3 | `ALL` | 01/12/2026–31/12/2027 · 00:00–23:59 | ngân sách 5.000.000; `CHAIN` 1000 | `STACKABLE`, giữ ưu đãi hạng, ưu tiên 3 | `ACTIVE` |
| `MUA2TANG1` | Mua 2 tặng 1 | `BUY_X_GET_Y` 2+1 | mọi món | `COUNTER`, `TAKEAWAY` | `INCLUDE` CN01, CN02 | như trên | ngân sách 3.000.000; `BRANCH` 100 | `EXCLUSIVE`, **tắt** ưu đãi hạng, ưu tiên 5 | `ACTIVE` |
| `ONLINE10K` | Giảm 10.000đ đơn online | `FIXED` 10.000 | mọi món, tối thiểu 2 ly | `ONLINE` | `ALL` | như trên | ngân sách 2.000.000; `DAILY` 50; **mỗi hội viên 1 lần** | `STACKABLE`, giữ ưu đãi hạng, ưu tiên 2 | `ACTIVE` |
| `NOEL2026` | Noel 2026 | `PERCENT` 15 | mọi món | cả 3 | `ALL` | 20/12/2026–25/12/2026 · 08:00–22:00 | 1.000.000; `CHAIN` 200 | `EXCLUSIVE`, ưu tiên 1 | `DRAFT` |
| `HE2026` | Hè 2026 | `FIXED` 5.000 | mọi món | cả 3 | `ALL` | 01/06/2026–31/08/2026 · 00:00–23:59 | 1.000.000; `CHAIN` 200 | `STACKABLE`, ưu tiên 1 | `ENDED` |

Seed không tạo lượt dùng (`order_promotions`).

## 2. Test nghiệm thu

Mỗi AT là một `it(...)` trong `tests/integration/promotion*.integration.test.ts`; phần tính tiền còn có unit test cho hàm domain thuần (`tests/unit/promotion-domain.test.ts`). Test tích hợp tự tạo KM riêng (tiền tố mã `T-`) để không đụng seed. Mặc định: CN01, `COUNTER`, token POS, giờ trong khung.

**Giỏ chuẩn** trong bảng: TS01-M × 2 (78.000) + TT01-M × 1 (35.000), tạm tính 113.000.

### 2.1 Áp mã và tính tiền

| AT | Bối cảnh | Hành động | Kết quả mong đợi |
|---|---|---|---|
| AT-PM-01 | Seed | Q1 giỏ chuẩn + `TRASUA20`, không hội viên | `TRASUA20` `APPLIED`, giảm 15.600 (20% × 78.000, chỉ dòng trà sữa); `totalVnd` 97.400 |
| AT-PM-02 | Seed | Như AT-PM-01, `customerPhone` 0900000002 (SILVER) | Ưu đãi hạng 5.000 chia theo dòng: TS01 3.451, TT01 1.549. Còn lại TS01 74.549 → KM 14.910. `memberDiscountVnd` 5.000, `promotionDiscountVnd` 14.910, tổng 93.090 |
| AT-PM-03 | Seed | Q1 giỏ chuẩn + `MUA2TANG1` | 3 ly → tặng 1 ly rẻ nhất (TT01): giảm 35.000; tổng 78.000 |
| AT-PM-04 | Seed | Q1 giỏ chuẩn + `MUA2TANG1` + `TRASUA20` | `MUA2TANG1` (ưu tiên 5, `EXCLUSIVE`) `APPLIED`; `TRASUA20` `NOT_SELECTED` `PM_NOT_STACKABLE`; tổng 78.000 |
| AT-PM-05 | Seed | Q1 giỏ chuẩn + `MUA2TANG1`, SILVER | `memberDiscountSuppressed` `true`, `memberDiscountVnd` 0, tổng 78.000 |
| AT-PM-06 | Seed | Q1 `ONLINE` CN01, TS01-M × 2 + `ONLINE10K`, token khách VIP 0900000001 | Hạng VIP 10%: 7.800. Còn lại 70.200 → giảm 10.000. Phí giao 15.000 (tạm tính < 150.000). Tổng 75.200 |
| AT-PM-07 | Seed | Q1 `ONLINE` như AT-PM-06 nhưng không token | `ONLINE10K` `REJECTED` `PM_MEMBER_REQUIRED` |
| AT-PM-08 | Seed | Q1 `COUNTER` + `ONLINE10K`; Q1 CN03 + `MUA2TANG1` | Cả hai `REJECTED` `PM_OUT_OF_SCOPE` |
| AT-PM-09 | Seed | Q1 TS01-M × 2 + `MUA2TANG1` | `REJECTED` `PM_MIN_QUANTITY` (cần 3 ly) |
| AT-PM-10 | Seed | Q1 + `NOEL2026`; + `HE2026`; + `KHONGCO` | `PM_NOT_ACTIVE`, `PM_NOT_ACTIVE`, `PM_CODE_NOT_FOUND`. Q1 vẫn `200`, tổng như không có mã |
| AT-PM-11 | KM giờ 11:00–14:00 | Q1 lúc 15:00 (đồng hồ giả) | `PM_OUTSIDE_HOURS` |
| AT-PM-12 | Unit | `BUY_X_GET_Y` 2+1, một dòng TT01 × 3 (105.000) | Tặng 1: giảm `round(105.000 × 1/3)` = 35.000 |
| AT-PM-13 | Unit | `PERCENT` + `FIXED` cùng `STACKABLE`, khác ưu tiên | Mã ưu tiên cao tính trước trên tiền còn lại; tổng phân bổ dòng đúng bằng tổng giảm; không dòng nào giảm quá `lineTotalVnd` |
| AT-PM-14 | Unit | Mã `FIXED` 50.000 trên giỏ còn lại 0 sau mã trước | Mã đó `REJECTED` `PM_NO_DISCOUNT`, tính lại không có nó |

### 2.2 Tạo đơn, lượt dùng, hủy

| AT | Bối cảnh | Hành động | Kết quả mong đợi |
|---|---|---|---|
| AT-PM-15 | Ca CN01 mở | S1 giỏ chuẩn + `TRASUA20`, `expectedTotalVnd` 97.400 | `201`; đơn có `promotionDiscountVnd` 15.600, `promotions[0].status` `APPLIED`; `items[0].discountVnd` 15.600; một dòng `order_promotions`. P2: `usage.count` 1, `budgetUsedVnd` 15.600 |
| AT-PM-16 | Seed | S1 + `KHONGCO` | `422 PM_PROMOTION_REJECTED`; không có đơn |
| AT-PM-17 | AT-PM-15 | S7 hủy đơn (ca còn mở) | Đơn `CANCELLED`; lượt `RELEASED`, có `releasedAt`; P2 `usage.count` 0, `budgetUsedVnd` 0 |
| AT-PM-18 | KM `BRANCH`, `usageLimit` 1, đã có 1 lượt tại CN01 | Q1 tại CN01; Q1 tại CN02 | CN01 `PM_USAGE_EXHAUSTED`; CN02 `APPLIED` |
| AT-PM-19 | KM `oncePerMember`, VIP đã có lượt `APPLIED` | Q1 lại với VIP | `PM_ALREADY_USED`. Hủy đơn cũ → Q1 lại thì `APPLIED` |
| AT-PM-20 | KM `PERCENT` 20%, ngân sách 20.000, đã dùng 15.600 | Q1 cần giảm 15.600 | `PM_BUDGET_EXHAUSTED` |
| AT-PM-21 | KM `CHAIN`, còn đúng 1 lượt | 2 request S1 song song, 2 khóa khác nhau | Đúng 1 đơn có lượt; request kia `422 PM_PROMOTION_REJECTED` hoặc `409 OR_TOTAL_CHANGED`. Không bao giờ có 2 lượt |
| AT-PM-22 | Báo giá có `TRASUA20` | ADMIN sửa thành 30% rồi S1 với tổng cũ | `409 OR_TOTAL_CHANGED`, `details.quote` theo 30% |
| AT-PM-23 | AT-PM-15 | ADMIN sửa `TRASUA20` thành 30% | Đơn cũ vẫn giảm 15.600 (ảnh chụp) |
| AT-PM-24 | AT-PM-15 | Gửi lại S1 cùng `Idempotency-Key`, bỏ `promotionCodes` | `409 OR_IDEMPOTENCY_CONFLICT` |
| AT-PM-25 | Đơn online có `ONLINE10K` chờ nhận | Tác vụ quét hủy đơn quá hạn | Lượt `RELEASED` |

### 2.3 Quản lý KM

| AT | Bối cảnh | Hành động | Kết quả mong đợi |
|---|---|---|---|
| AT-PM-26 | — | P3 mã `trasua20` (trùng sau khi đổi chữ hoa) | `409 PM_CODE_TAKEN` |
| AT-PM-27 | — | P3 có cả `productId` và `categoryId`; `PERCENT` 120; `BUY_X_GET_Y` thiếu `buyQuantity`; `hourFrom` ≥ `hourTo` | `422 VALIDATION_ERROR` mỗi trường hợp |
| AT-PM-28 | — | P3 `activate: true`, `endsOn` hôm qua | `422 PM_NOT_ACTIVATABLE` |
| AT-PM-29 | KM nháp | P6 → P4 với `lockVersion` cũ | P6 `200` `ACTIVE`; P4 `409 PM_VERSION_CONFLICT` |
| AT-PM-30 | KM đã có lượt | P4 đổi `code`; hạ `budgetVnd` dưới đã dùng | `409 PM_IN_USE` cả hai |
| AT-PM-31 | KM `ACTIVE`; KM `DRAFT` | P5 mỗi KM | `409 PM_INVALID_STATE`; `204` và KM biến mất |
| AT-PM-32 | KM `ACTIVE` | P7 kết thúc → P4 → Q1 có mã | `ENDED`; P4 `409 PM_INVALID_STATE`; Q1 `PM_NOT_ACTIVE` |
| AT-PM-33 | `MUA2TANG1` (`INCLUDE` CN01, CN02), `TRASUA20` (`ALL`) | P8 tắt cả hai tại CN02 | `MUA2TANG1` còn `INCLUDE` [CN01]; `TRASUA20` thành `EXCLUDE` [CN02]; `lockVersion` tăng |
| AT-PM-34 | KM `ACTIVE`, ngân sách đã dùng hết | P1 lọc `effectiveStatus=ENDED` | Có KM đó; `status` lưu vẫn `ACTIVE` |
| AT-PM-35 | Seed | QLCN gọi P3; NV POS CN03 gọi P1; QLCN gọi P9 | `403`; P1 không có `NOEL2026` (nháp) và không có `MUA2TANG1` (không áp CN03); `403` |
| AT-PM-36 | Seed | P10 không token: `ONLINE` CN01; `COUNTER` CN01 | Có `ONLINE10K`, `TRASUA20`, không có `MUA2TANG1`; `403` |
| AT-PM-37 | Mọi thao tác ghi của ADMIN | — | Mỗi lần có đúng một dòng `audit_logs` với action tương ứng (03 §4) |

## 3. Việc FE phải sửa

### 3.1 QLY FE (`Milkty-Way-FrontEnd`)

**Màn KM (`PromotionsPage.tsx`) và màn KM theo chi nhánh (`BranchPromotionsPage.tsx`):** bỏ `promotions-store.ts` (localStorage), gọi P1–P9.

| FE hiện tại | Đổi thành |
|---|---|
| `id` = mã (`KM-001`), `code` | `id` là UUID; `code` riêng |
| `version` | `lockVersion` (gửi kèm mọi lần ghi) |
| `status`: `draft`, `scheduled`, `active`, `ended` | Hiển thị `effectiveStatus`; đổi trạng thái bằng P6 (kích hoạt) và P7 (kết thúc). Không còn chọn `scheduled` tay: KM kích hoạt với ngày bắt đầu ở tương lai tự là `SCHEDULED` |
| `channel`: `counter` / `takeaway` / `online` / `all` | `channels[]` (chọn nhiều; "tất cả" = cả 3) |
| `shift`: `morning` / `afternoon` / `evening` | **Bỏ** (D-P3); dùng `hourFrom`/`hourTo` |
| `startDate`, `endDate` | `startsOn`, `endsOn` |
| `branchMode` `all`/`include`/`exclude`, `branchIds` (mã CN) | `branchMode` `ALL`/`INCLUDE`/`EXCLUDE`, `branchIds` là UUID |
| `productId` (SKU), `productCategory` (chuỗi) | `productId` (UUID món, mọi size) **hoặc** `categoryId` (UUID) |
| `discountType` `none`/`percent`/`fixed`/`buy_x_get_y` | `PERCENT`/`FIXED`/`BUY_X_GET_Y` (bỏ `none`) |
| `budget`, `usageLimit`, `usageScope` `chain`/`branch`/`daily` | `budgetVnd`, `usageLimit`, `usageScope` `CHAIN`/`BRANCH`/`DAILY` |
| `budgetUsed`, `usageCount`, `branchUsage` | `usage.budgetUsedVnd`, `usage.count`, `usage.byBranch` (chỉ đọc) |
| `stackWithOtherPromo` `exclusive`/`stackable`, `stackable` (cũ) | `stacking` `EXCLUSIVE`/`STACKABLE` |
| `benefit`, `giftProductId`, `naturalRuleText`, `terminationRule` | **Bỏ**. Nội dung tự do đưa vào `description` |
| `findPromotionConflicts`, `getPromotionForecast` | Tạm giữ tính ở FE trên dữ liệu P1 (PM-2 mới có ở BE) |
| `setBranchPromotions(branchId, enabled, id?)` | P8 với danh sách `{ id, lockVersion }`; "tất cả" = gửi mọi KM đang hiển thị |
| Chặn sửa khi "có giao dịch chưa đối soát" (localStorage) | Bỏ; BE tự khóa trường khi đã có lượt (BR-P07) |

**POS (`PosCart.tsx`, `pos-order-api.ts`):**
- Thêm lại ô nhập mã (có thể gợi ý từ P10), gửi `promotionCodes` trong Q1 và S1.
- Hiển thị từng mã theo `promotions[].result` + `reason.message`; trừ `promotionDiscountVnd` và `memberDiscountVnd` khi `memberDiscountSuppressed = false`.
- Gặp `422 PM_PROMOTION_REJECTED` khi tạo đơn: hiển thị lại kết quả từng mã, cho thu ngân xóa mã lỗi.
- `expectedTotalVnd` lấy đúng `totalVnd` của Q1 (đã gồm KM).

**Danh sách / chi tiết đơn, hóa đơn:** hiển thị `promotionDiscountVnd` và `promotions[]`.

### 3.2 Customer FE (`MilktyWay-Customer-FE`)

Không bắt buộc. Nếu nhóm FE muốn (PQ-04): thêm ô "Mã khuyến mãi" ở bước thanh toán, gửi `promotionCodes` trong Q1/C1, hiển thị như POS; gợi ý mã bằng P10 `channel=ONLINE`. Khi chưa làm, đơn online vẫn chạy như cũ.
