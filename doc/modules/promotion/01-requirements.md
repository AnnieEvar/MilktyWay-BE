# Promotion (PM) — Yêu cầu

Thuộc [đặc tả Promotion](README.md).

## 1. Phạm vi

**Trong phạm vi (PM-1):**
- quản lý chương trình khuyến mãi (KM) theo mã: tạo, sửa, xóa nháp, kích hoạt, kết thúc;
- phạm vi áp dụng: chi nhánh, kênh, khoảng ngày, khung giờ, sản phẩm hoặc danh mục, số ly tối thiểu;
- giới hạn: ngân sách, trần lượt (toàn chuỗi / mỗi chi nhánh / mỗi ngày), mỗi hội viên một lần;
- cộng dồn: độc quyền hoặc cộng dồn, độ ưu tiên, có tắt ưu đãi hạng hay không;
- bật/tắt KM theo chi nhánh;
- áp mã khi báo giá và tạo đơn (mọi kênh); ghi lượt dùng; trả lượt khi hủy đơn;
- xem lượt dùng của một KM; danh sách KM đang áp cho một chi nhánh/kênh.

**PM-2 (sau, cùng PA):** thu hồi điểm khi hoàn tiền; cảnh báo KM chồng chéo; dự báo KM hết.

**Ngoài phạm vi:**
- voucher cá nhân (mã riêng cho từng khách), đổi điểm lấy giảm giá;
- quà tặng là sản phẩm/topping khác với món đã mua;
- tự động áp KM không cần mã;
- bảng hạng hội viên cấu hình được (giữ D-O5 của OR);
- điều kiện "ca sáng/chiều/tối" (D-P3).

## 2. Thuật ngữ

| Thuật ngữ | Ý nghĩa |
|---|---|
| Khuyến mãi (KM, `promotion`) | Một chương trình có **mã** (`code`) khách đọc cho thu ngân hoặc nhập khi đặt online |
| Dòng đủ điều kiện | Dòng đơn hợp lệ (`status = OK` ở CA) có sản phẩm khớp phạm vi KM (`productId` hoặc `categoryId`; cả hai rỗng = mọi món) |
| Số ly đủ điều kiện | Tổng `quantity` của các dòng đủ điều kiện |
| Còn lại của dòng | `lineTotalVnd` trừ các khoản giảm đã áp vào dòng trước đó (ưu đãi hạng, KM ưu tiên cao hơn) |
| Lượt dùng | Một dòng `order_promotions` trạng thái `APPLIED`. Một đơn dùng một KM tối đa một lượt |
| Ngân sách đã dùng | Tổng `discountVnd` của các lượt `APPLIED` |
| Trạng thái lưu (`status`) | `DRAFT`, `ACTIVE`, `ENDED`: do ADMIN đổi |
| Trạng thái hiệu lực (`effectiveStatus`) | `DRAFT`, `SCHEDULED`, `ACTIVE`, `ENDED`: BE suy ra khi đọc, theo §4 |
| Kết quả áp mã | `APPLIED` (đã giảm), `NOT_SELECTED` (hợp lệ nhưng bị loại do không được cộng dồn), `REJECTED` (không hợp lệ, kèm lý do) |

## 3. Yêu cầu chức năng

Ưu tiên: **M** = bắt buộc trong PM-1, **S** = nên có (PM-2).

| Mã | Yêu cầu | Ưu tiên | Tiêu chí chấp nhận |
|---|---|---|---|
| PM-FR-01 | Tạo KM | M | ADMIN tạo ở `DRAFT` hoặc tạo và kích hoạt luôn; mã duy nhất; kiểm tra theo BR-P01..P05 |
| PM-FR-02 | Sửa KM | M | Gửi kèm `lockVersion`, lệch thì `409`; giới hạn sửa khi đã có lượt dùng (BR-P07) |
| PM-FR-03 | Xóa KM | M | Chỉ KM `DRAFT` |
| PM-FR-04 | Kích hoạt / kết thúc | M | `DRAFT → ACTIVE` khi đủ điều kiện kích hoạt (BR-P06); `ACTIVE → ENDED` bất kỳ lúc nào; `ENDED` là trạng thái cuối |
| PM-FR-05 | Bật/tắt theo chi nhánh | M | ADMIN bật hoặc tắt một hoặc nhiều KM tại một chi nhánh, giữ đúng ý nghĩa `INCLUDE`/`EXCLUDE` (BR-P08) |
| PM-FR-06 | Danh sách và chi tiết KM | M | Lọc theo trạng thái hiệu lực, kênh, chi nhánh, tìm theo mã/tên; kèm số lượt, ngân sách đã dùng, lượt theo chi nhánh, lượt hôm nay. QLCN/NV POS chỉ thấy KM đã kích hoạt có áp cho chi nhánh mình |
| PM-FR-07 | Áp mã khi báo giá | M | Báo giá của OR nhận `promotionCodes` (≤ 5); trả kết quả từng mã, tiền giảm KM, ưu đãi hạng có bị tắt không; không lưu gì |
| PM-FR-08 | Áp mã khi tạo đơn | M | Tính lại trong transaction tạo đơn; còn mã `REJECTED` thì `422`; tổng lệch thì `409 OR_TOTAL_CHANGED`; ghi lượt dùng cùng transaction |
| PM-FR-09 | Trả lượt khi hủy | M | Đơn chuyển `CANCELLED` (mọi lý do) thì các lượt của đơn → `RELEASED`, ngân sách và lượt được trả lại |
| PM-FR-10 | Lịch sử sử dụng | M | Danh sách lượt dùng của một KM: đơn, chi nhánh, ngày, tiền giảm, trạng thái; phân trang |
| PM-FR-11 | KM đang áp dụng | M | Cho một chi nhánh + kênh: các KM có thể nhập lúc này (để POS gợi ý) |
| PM-FR-12 | Ghi vết | M | Tạo, sửa, kích hoạt, kết thúc, xóa, bật/tắt theo chi nhánh đều ghi `audit_logs` |
| PM-FR-13 | Thu hồi điểm khi hoàn tiền | S | PM-2, cùng PA (D-P9) |
| PM-FR-14 | Cảnh báo KM chồng chéo | S | Khi lưu, trả danh sách KM đang chạy trùng ngày, giờ, kênh, chi nhánh, sản phẩm. Chỉ cảnh báo, không chặn |

## 4. Trạng thái

```
            create (status=DRAFT)           activate              end
  (none) ──────────────────────────▶ DRAFT ─────────▶ ACTIVE ─────────▶ ENDED
            create (activate=true) ─────────────────▶ ACTIVE
  DRAFT ── delete ──▶ (xóa hẳn)
```

**Trạng thái hiệu lực** (BE tính khi đọc, theo giờ VN):

| `status` lưu | Điều kiện | `effectiveStatus` |
|---|---|---|
| `DRAFT` | | `DRAFT` |
| `ENDED` | | `ENDED` |
| `ACTIVE` | Đã qua `endsOn` lúc `hourTo`, **hoặc** ngân sách đã dùng ≥ `budgetVnd`, **hoặc** hết sức chứa lượt (BR-P11) | `ENDED` |
| `ACTIVE` | Chưa tới ngày `startsOn` | `SCHEDULED` |
| `ACTIVE` | Còn lại | `ACTIVE` |

- `effectiveStatus = ACTIVE` nghĩa là "chương trình đang chạy". Ngoài khung giờ trong ngày thì mã vẫn bị từ chối với `PM_OUTSIDE_HOURS`.
- KM tự hết (theo thời gian, ngân sách, lượt) **không** đổi `status` lưu trong DB; chỉ `effectiveStatus` là `ENDED`. Hủy đơn trả lại ngân sách/lượt thì KM có thể chạy tiếp.
- Hết sức chứa lượt:
  - `CHAIN`: số lượt ≥ `usageLimit`;
  - `BRANCH`: mọi chi nhánh trong phạm vi đều đã đủ `usageLimit`;
  - `DAILY`: chỉ do thời gian (mỗi ngày có hạn mức mới).

## 5. Quy tắc nghiệp vụ

### 5.1 Cấu hình KM

| Mã | Quy tắc |
|---|---|
| BR-P01 | **Mã.** 3–30 ký tự `A–Z`, `0–9`, `-`; BE cắt khoảng trắng và đổi sang chữ hoa. Duy nhất toàn hệ thống, kể cả KM đã `ENDED`. Tên 1–120 ký tự; mô tả ≤ 1000. |
| BR-P02 | **Loại giảm.** `PERCENT`: `discountValue` 1–100 (%). `FIXED`: `discountValue` 1.000–10.000.000 VND. `BUY_X_GET_Y`: `buyQuantity` 1–20, `giftQuantity` 1–20, `discountValue = 0`. Các trường không thuộc loại đang chọn phải bỏ trống/0. |
| BR-P03 | **Phạm vi món.** Tối đa một trong hai: `productId` (một món, mọi size) **hoặc** `categoryId`. Cả hai rỗng = mọi món. `minQuantity` 1–99 (mặc định 1): số ly đủ điều kiện tối thiểu. |
| BR-P04 | **Phạm vi bán.** `channels`: tập con không rỗng của `COUNTER`, `TAKEAWAY`, `ONLINE`. `branchMode`: `ALL` (mọi chi nhánh, bỏ qua danh sách), `INCLUDE` (chỉ các chi nhánh trong `branchIds`), `EXCLUDE` (mọi chi nhánh trừ `branchIds`). |
| BR-P05 | **Thời gian và giới hạn.** `startsOn ≤ endsOn` (ngày VN). `hourFrom < hourTo`, định dạng `HH:mm` (giờ VN), áp mỗi ngày trong khoảng `[hourFrom, hourTo)`; riêng `hourTo = 23:59` nghĩa là hết ngày (gồm cả 23:59:00–23:59:59). `budgetVnd` 1–1.000.000.000. `usageLimit` 1–1.000.000 theo `usageScope`: `CHAIN` (tổng toàn chương trình), `BRANCH` (mỗi chi nhánh), `DAILY` (mỗi ngày, toàn chuỗi). `priority` 1–5 (5 cao nhất). `stacking`: `EXCLUSIVE` hoặc `STACKABLE`. `stackWithMemberTier`: có giữ ưu đãi hạng khi áp mã này. `oncePerMember`: mỗi hội viên chỉ dùng một lần. |
| BR-P06 | **Điều kiện kích hoạt** (khi `activate`, hoặc khi sửa KM đang `ACTIVE`): phạm vi chi nhánh có ít nhất một chi nhánh đang hoạt động; `productId` (nếu có) là món không ở `DRAFT`; `categoryId` (nếu có) tồn tại; `endsOn ≥ hôm nay` (giờ VN). Không đạt thì `422 PM_NOT_ACTIVATABLE` kèm danh sách lý do. Lưu nháp thì không kiểm tra các điều này. |
| BR-P07 | **Sửa KM.** Mọi lần sửa, kích hoạt, kết thúc, bật/tắt chi nhánh đều gửi `lockVersion`; lệch thì `409 PM_VERSION_CONFLICT`. `ENDED` không sửa được (`409 PM_INVALID_STATE`). KM **đã có lượt dùng** (kể cả `RELEASED`) thì không đổi được `code`, `usageScope`, `oncePerMember`, `discountType`; không giảm `budgetVnd` xuống dưới ngân sách đã dùng; không giảm `usageLimit` xuống dưới số lượt đã dùng theo phạm vi (`CHAIN`: tổng; `BRANCH`: chi nhánh dùng nhiều nhất; `DAILY`: ngày dùng nhiều nhất). Vi phạm thì `409 PM_IN_USE`. Lượt đã áp **giữ nguyên** số tiền cũ (đã chụp trên đơn). |
| BR-P08 | **Bật/tắt theo chi nhánh** (giống `setBranchPromotions` của FE): với từng KM chưa `ENDED`, nếu trạng thái áp tại chi nhánh đã đúng thì bỏ qua; nếu không thì: `ALL` → đổi sang `EXCLUDE` với danh sách chỉ gồm chi nhánh đó (khi tắt); `INCLUDE` → thêm (bật) / bỏ (tắt) chi nhánh khỏi danh sách; `EXCLUDE` → bỏ (bật) / thêm (tắt). Tăng `lockVersion` của các KM bị đổi. Tắt khiến `INCLUDE` rỗng thì KM vẫn giữ, nhưng không áp ở đâu. |

### 5.2 Áp mã

| Mã | Quy tắc |
|---|---|
| BR-P09 | **Đầu vào.** `promotionCodes`: tối đa 5 mã; BE cắt khoảng trắng, đổi chữ hoa, bỏ mã trùng. Không gửi hoặc mảng rỗng thì OR tính như cũ. |
| BR-P10 | **Kiểm tra từng mã** (không phụ thuộc số tiền), theo thứ tự, gặp lỗi đầu tiên thì mã đó `REJECTED` với lý do: (1) không có mã → `PM_CODE_NOT_FOUND`; (2) `effectiveStatus ≠ ACTIVE` → `PM_NOT_ACTIVE`; (3) chi nhánh hoặc kênh ngoài phạm vi → `PM_OUT_OF_SCOPE`; (4) giờ VN hiện tại ngoài `[hourFrom, hourTo)` → `PM_OUTSIDE_HOURS`; (5) số ly đủ điều kiện < `minQuantity`, hoặc với `BUY_X_GET_Y` < `buyQuantity + giftQuantity` → `PM_MIN_QUANTITY`; (6) hết lượt tại chi nhánh/ngày của đơn theo BR-P11 → `PM_USAGE_EXHAUSTED`; (7) `oncePerMember` mà đơn không có hội viên → `PM_MEMBER_REQUIRED`; hội viên đã có lượt `APPLIED` của KM này → `PM_ALREADY_USED`. Hết ngân sách hoặc hết lượt toàn chuỗi đã làm `effectiveStatus = ENDED` nên rơi vào (2). |
| BR-P11 | **Đếm lượt** (chỉ lượt `APPLIED`): `CHAIN` đếm mọi lượt; `BRANCH` đếm lượt tại chi nhánh của đơn; `DAILY` đếm lượt có `businessDate` = ngày VN của đơn. Hết lượt khi số đếm ≥ `usageLimit`. |
| BR-P12 | **Chọn mã để cộng dồn.** Các mã qua BR-P10 xếp theo `priority` giảm dần, cùng ưu tiên thì theo `code` tăng dần. **Mã đứng đầu quyết định cách cộng dồn:** mã đứng đầu là `EXCLUSIVE` thì chỉ dùng riêng mã đó, các mã còn lại là `NOT_SELECTED`; mã đứng đầu là `STACKABLE` thì giữ mọi mã `STACKABLE`, các mã `EXCLUSIVE` là `NOT_SELECTED`. Lý do `PM_NOT_STACKABLE` luôn nêu tên mã `EXCLUSIVE` gây xung đột. |
| BR-P13 | **Tính tiền** trên các mã được chọn: (a) **Ưu đãi hạng** (BR-06 của OR) bằng 0 nếu có mã được chọn với `stackWithMemberTier = false` (`memberDiscountSuppressed = true`); nếu không thì tính như cũ và phân bổ xuống dòng theo `lineTotalVnd` (BR-07). (b) Lần lượt từng mã theo thứ tự BR-P12: `còn lại_i = lineTotalVnd_i − giảm đã áp_i` với dòng đủ điều kiện, 0 với dòng khác; `eligibleSubtotal = Σ còn lại_i`. `PERCENT`: `round(eligibleSubtotal × v / 100)`, phân bổ theo `còn lại_i`. `FIXED`: `min(v, eligibleSubtotal)`, phân bổ theo `còn lại_i`. `BUY_X_GET_Y`: `free = floor(số ly đủ điều kiện / (X + Y)) × Y`; xếp dòng đủ điều kiện theo `còn lại_i / quantity_i` tăng dần (cùng giá thì theo thứ tự dòng); với mỗi dòng lấy `n = min(free, quantity_i)`, giảm `round(còn lại_i × n / quantity_i)`, `free −= n`, dừng khi `free = 0`. Phân bổ dùng cách làm tròn lũy kế như BR-07 (tổng các phần đúng bằng tổng giảm). Giảm của một dòng không bao giờ vượt `lineTotalVnd` của dòng. (c) Một mã tính ra **0 đồng** → `REJECTED` `PM_NO_DISCOUNT`; vượt ngân sách còn lại → `REJECTED` `PM_BUDGET_EXHAUSTED`. Khi có mã bị loại ở bước (c), BE **bỏ mã đó, chọn lại theo BR-P12 trên các mã còn lại rồi tính lại từ bước (a)**: mã xếp sau được thay vào chỗ mã bị loại, kể cả mã trước đó là `NOT_SELECTED`. |
| BR-P14 | **Tổng đơn.** `promotionDiscountVnd = Σ discountVnd` các mã `APPLIED`. `totalVnd = max(0, subtotalVnd − memberDiscountVnd − promotionDiscountVnd + shippingFeeVnd)`. Phí giao vẫn tính trên tạm tính **trước** mọi giảm (BR-08). `order_items.discountVnd` = phần ưu đãi hạng + phần mọi KM của dòng. Điểm tích theo `totalVnd` sau giảm (BR-20). `promotionCodes` (đã chuẩn hóa, sắp xếp) nằm trong `requestHash` chống tạo trùng. |
| BR-P15 | **Hội viên.** Hội viên của đơn xác định như BR-06 của OR: tại quầy tra theo `customerPhone`, online là khách đang đăng nhập và có `joinedAt`. Có SĐT nhưng chưa là hội viên thì coi như không có hội viên. |
| BR-P16 | **Thời điểm.** Mọi điều kiện thời gian tính theo lúc báo giá (báo giá) hoặc lúc tạo đơn (tạo đơn), giờ VN. Báo giá lúc 16:59 rồi đặt lúc 17:00 với `hourTo = 17:00` thì mã bị từ chối khi đặt. |

### 5.3 Ghi lượt và trả lượt

| Mã | Quy tắc |
|---|---|
| BR-P17 | **Ghi lượt.** Trong transaction tạo đơn của OR (Serializable): tính lại theo BR-P10..P14 với số liệu mới nhất; còn mã `REJECTED` → `422 PM_PROMOTION_REJECTED` (`details.promotions` là kết quả từng mã), không tạo đơn. Mỗi mã `APPLIED` ghi một dòng `order_promotions` (`APPLIED`) kèm ảnh chụp mã, tên, loại, `lockVersion`, `discountVnd`, `eligibleSubtotalVnd`, chi nhánh, ngày VN, khách. Hai đơn đồng thời tranh lượt cuối thì một đơn bị lỗi tuần tự hóa, OR thử lại và đơn đó nhận `422` hoặc `409 OR_TOTAL_CHANGED`. |
| BR-P18 | **Trả lượt.** Khi đơn chuyển `CANCELLED` (mọi lý do, mọi người thực hiện, cả tác vụ quét đơn quá hạn) thì mọi dòng `APPLIED` của đơn → `RELEASED`, ghi `releasedAt`, trong cùng transaction hủy. Đơn `COMPLETED` không bao giờ được trả lượt. |
| BR-P19 | **Ảnh chụp.** Sửa KM sau khi đơn đã đặt không làm đổi tiền giảm của đơn cũ. |

## 6. Phân quyền

Mở rộng [permissions.ts](../../../src/modules/auth-users/domain/permissions.ts).

| Quyền | Vai trò | Dùng cho |
|---|---|---|
| `promotions.manage` (đã có) | ADMIN | Tạo, sửa, xóa, kích hoạt, kết thúc, bật/tắt theo chi nhánh; xem mọi KM kể cả nháp; xem lượt dùng |
| `promotions.read` (mới) | ADMIN, BRANCH_MANAGER, POS_STAFF | Danh sách/chi tiết KM. QLCN và NV POS chỉ thấy KM **không phải nháp** có áp cho chi nhánh được phân công; không thấy lượt dùng chi tiết |
| (công khai) | Mọi người | KM đang áp cho một chi nhánh, kênh `ONLINE` (PM-FR-11), giới hạn tần suất như báo giá |
| (theo OR) | Theo route của OR | Gửi `promotionCodes` khi báo giá / tạo đơn: ai gọi được route đó thì gửi được mã |

## 7. Use case

| Mã | Use case | Tác nhân | Luồng chính | Ngoại lệ | Quy tắc |
|---|---|---|---|---|---|
| PM-UC-01 | Tạo KM | ADMIN | Nhập mã, loại giảm, phạm vi, thời gian, giới hạn → lưu nháp hoặc kích hoạt | Mã trùng → 409; thiếu điều kiện kích hoạt → 422 | BR-P01..P06 |
| PM-UC-02 | Sửa / kết thúc KM | ADMIN | Mở KM → sửa → lưu (kèm `lockVersion`); hoặc bấm kết thúc | Người khác vừa sửa → 409; đổi trường bị khóa khi đã dùng → 409 | BR-P07 |
| PM-UC-03 | Bật/tắt KM tại chi nhánh | ADMIN | Chọn chi nhánh → bật/tắt một hoặc mọi KM | — | BR-P08 |
| PM-UC-04 | Áp mã tại quầy | POS_STAFF | Nhập mã vào giỏ → báo giá hiển thị kết quả từng mã → thu tiền → tạo đơn | Mã bị từ chối → xóa mã hoặc chỉnh giỏ; giờ/lượt đổi lúc tạo → 422/409, báo giá lại | BR-P09..P17 |
| PM-UC-05 | Áp mã online | Khách | Nhập mã ở bước thanh toán (khi FE Customer có ô nhập) → báo giá → đặt | Như trên | BR-P09..P17 |
| PM-UC-06 | Hủy đơn có KM | POS_STAFF, BRANCH_MANAGER, khách (qua yêu cầu), hệ thống | Hủy đơn theo OR → lượt KM được trả | — | BR-P18 |
| PM-UC-07 | Xem hiệu quả KM | ADMIN | Mở KM → xem lượt dùng, ngân sách đã dùng, lượt theo chi nhánh, danh sách đơn | — | PM-FR-06, 10 |
