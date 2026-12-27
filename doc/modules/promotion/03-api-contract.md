# Promotion (PM) — Hợp đồng API

Thuộc [đặc tả Promotion](README.md). Tiền tố `/api/v1`.

## 1. Quy ước

Giống [OR §1](../order/03-api-contract.md):
- Thành công `{ "data": … }`; danh sách thêm `"meta": { "page", "pageSize", "total" }`. Lỗi `{ "error": { "code", "message", "details"?, "requestId" } }`.
- Tiền là số nguyên, field kết thúc bằng `Vnd`. Thời gian ISO 8601 UTC. Ngày (`startsOn`, `endsOn`) là `YYYY-MM-DD` và giờ (`hourFrom`, `hourTo`) là `HH:mm`, **đều theo giờ VN**.
- Route nhân viên dùng token phiên `STAFF`; route ghi cần thêm `Origin` hợp lệ và `X-Requested-With: MilktyWay`.
- Mọi thao tác ghi lên một KM đã có gửi `lockVersion`; lệch thì `409 PM_VERSION_CONFLICT`.

## 2. Danh sách endpoint

| Mã | Method | Đường dẫn | Quyền | Mục đích |
|---|---|---|---|---|
| P1 | GET | `/promotions` | `promotions.read` | Danh sách KM |
| P2 | GET | `/promotions/{promotionId}` | `promotions.read` | Chi tiết KM + số liệu dùng |
| P3 | POST | `/promotions` | `promotions.manage` | Tạo KM (nháp hoặc kích hoạt luôn) |
| P4 | PATCH | `/promotions/{promotionId}` | `promotions.manage` | Sửa KM |
| P5 | DELETE | `/promotions/{promotionId}?lockVersion=` | `promotions.manage` | Xóa KM nháp |
| P6 | POST | `/promotions/{promotionId}/activate` | `promotions.manage` | `DRAFT → ACTIVE` |
| P7 | POST | `/promotions/{promotionId}/end` | `promotions.manage` | `ACTIVE → ENDED` |
| P8 | POST | `/promotions/branch-scope` | `promotions.manage` | Bật/tắt KM tại một chi nhánh |
| P9 | GET | `/promotions/{promotionId}/redemptions` | `promotions.manage` | Lượt dùng của KM |
| P10 | GET | `/promotions/available?branchId=&channel=` | công khai (kênh `ONLINE`) hoặc `promotions.read` | KM có thể nhập lúc này |
| **Thay đổi ở OR** | | | | |
| Q1 | POST | `/orders/quote` | như OR | Thêm `promotionCodes` |
| S1 | POST | `/pos/orders` | như OR | Thêm `promotionCodes` |
| C1 | POST | `/orders` | như OR | Thêm `promotionCodes` |

## 3. Đối tượng `Promotion`

```json
{
  "id": "uuid", "code": "TRUA-VUI", "name": "Trưa vui giảm 20%", "description": "",
  "status": "ACTIVE", "effectiveStatus": "ACTIVE",
  "discountType": "PERCENT", "discountValue": 20, "buyQuantity": null, "giftQuantity": null,
  "product": null,
  "category": { "id": "uuid", "code": "milk-tea", "name": "Trà sữa" },
  "minQuantity": 2,
  "channels": ["COUNTER", "TAKEAWAY"],
  "branchMode": "INCLUDE",
  "branches": [ { "id": "uuid", "code": "CN01", "name": "Bến Nghé" } ],
  "startsOn": "2026-12-15", "endsOn": "2026-12-31", "hourFrom": "11:00", "hourTo": "14:00",
  "budgetVnd": 2000000, "usageLimit": 50, "usageScope": "BRANCH",
  "oncePerMember": false, "stackWithMemberTier": true, "stacking": "STACKABLE", "priority": 3,
  "usage": {
    "count": 37, "budgetUsedVnd": 412000, "budgetRemainingVnd": 1588000,
    "todayCount": 6,
    "byBranch": [ { "branchId": "uuid", "count": 21 } ]
  },
  "hasRedemptions": true,
  "activatedAt": "…", "endedAt": null,
  "lockVersion": 4, "createdAt": "…", "updatedAt": "…"
}
```

- `product`: `{ id, code, name }` hoặc `null`; `category` tương tự. Không cùng có giá trị.
- `branches` rỗng khi `branchMode = ALL`.
- `usage` chỉ đếm lượt `APPLIED`. `byBranch` chỉ có các chi nhánh đã có lượt.
- `hasRedemptions`: đã từng có lượt (kể cả `RELEASED`); `true` thì một số trường bị khóa (BR-P07).
- **QLCN và NV POS** (không có `promotions.manage`): không có `hasRedemptions`, `activatedAt`, `endedAt`; `usage` chỉ gồm `count`, tính **tại các chi nhánh của họ**.

## 4. Quản lý KM

### P1 `GET /promotions`

Query:
- `effectiveStatus`: một hoặc nhiều, ngăn bởi dấu phẩy (`DRAFT`, `SCHEDULED`, `ACTIVE`, `ENDED`);
- `channel`: KM có chứa kênh này;
- `branchId`: KM áp dụng tại chi nhánh này. QLCN/NV POS bị giới hạn trong chi nhánh được phân công; không gửi thì lấy mọi chi nhánh của họ;
- `q`: khớp `code` hoặc `name` (không phân biệt hoa thường);
- `sort=-createdAt` (mặc định), `startsOn`, `-priority`;
- `page`, `pageSize` (≤ 100).

Response: `data: Promotion[]`, `meta` phân trang. QLCN/NV POS không bao giờ thấy KM `DRAFT`.

### P2 `GET /promotions/{promotionId}`

Trả `Promotion`. Ngoài phạm vi xem (nháp với người không phải ADMIN, hoặc không áp tại chi nhánh của họ) → `404`.

### P3 `POST /promotions`

```json
{ "code": "trua-vui", "name": "Trưa vui giảm 20%", "description": "",
  "discountType": "PERCENT", "discountValue": 20,
  "productId": null, "categoryId": "uuid", "minQuantity": 2,
  "channels": ["COUNTER", "TAKEAWAY"],
  "branchMode": "INCLUDE", "branchIds": ["uuid"],
  "startsOn": "2026-12-15", "endsOn": "2026-12-31", "hourFrom": "11:00", "hourTo": "14:00",
  "budgetVnd": 2000000, "usageLimit": 50, "usageScope": "BRANCH",
  "oncePerMember": false, "stackWithMemberTier": true, "stacking": "STACKABLE", "priority": 3,
  "activate": false }
```

- `benefit` (tối đa 200 ký tự) và `naturalRuleText` (tối đa 2000 ký tự) là nội dung ưu đãi và quy định viết tay (M07). Chỉ để hiển thị cho nhân viên và khách, việc tính giá không đọc hai trường này. Sửa được cả khi khuyến mãi đã có lượt dùng. Trả về trong `Promotion` và trong `GET /promotions/available`.
- Mặc định khi bỏ trống: `description ""`, `benefit ""`, `naturalRuleText ""`, `minQuantity 1`, `branchMode ALL`, `usageScope CHAIN`, `oncePerMember false`, `stackWithMemberTier false`, `stacking EXCLUSIVE`, `priority 1`, `activate false`.
- `BUY_X_GET_Y`: gửi `buyQuantity`, `giftQuantity`, bỏ `discountValue` (hoặc 0).
- `activate: true` thì kiểm tra BR-P06 và tạo ở `ACTIVE`.
- Response `201`: `{ "data": Promotion }`. Ghi audit `PROMOTION_CREATED` (thêm `PROMOTION_ACTIVATED` nếu kích hoạt).

| Lỗi | Khi nào |
|---|---|
| `422 VALIDATION_ERROR` | Sai định dạng, ngoài giới hạn (BR-P01..P05), trường không hợp với loại giảm, `branchIds` rỗng khi `INCLUDE`/`EXCLUDE` |
| `409 PM_CODE_TAKEN` | Mã đã tồn tại |
| `404 PM_REFERENCE_NOT_FOUND` | `productId`, `categoryId` hoặc một `branchId` không tồn tại; `details.field` |
| `422 PM_NOT_ACTIVATABLE` | `activate: true` mà không đạt BR-P06; `details.reasons[]` |

### P4 `PATCH /promotions/{promotionId}`

Body: các trường của P3 (trừ `activate`) muốn đổi, cộng `lockVersion` bắt buộc. Gửi `branchIds` là thay cả danh sách.

- `DRAFT`: đổi tự do (chỉ kiểm tra định dạng).
- `ACTIVE`: kiểm tra định dạng, BR-P06 và các giới hạn khi đã có lượt (BR-P07).
- Response `200`: `{ "data": Promotion }`. Audit `PROMOTION_UPDATED` kèm danh sách trường đổi.

| Lỗi | Khi nào |
|---|---|
| `409 PM_VERSION_CONFLICT` | `lockVersion` lệch; `details.current` là KM hiện tại |
| `409 PM_INVALID_STATE` | KM đã `ENDED` |
| `409 PM_IN_USE` | Đổi trường bị khóa hoặc hạ ngân sách/trần lượt dưới số đã dùng; `details.field` |
| `409 PM_CODE_TAKEN`, `404 PM_REFERENCE_NOT_FOUND`, `422 PM_NOT_ACTIVATABLE`, `422 VALIDATION_ERROR` | Như P3 |

### P5 `DELETE /promotions/{promotionId}?lockVersion=3`

Chỉ KM `DRAFT` (nháp không có lượt dùng). Response `204`. Audit `PROMOTION_DELETED`. KM không phải nháp → `409 PM_INVALID_STATE`.

### P6 `POST /promotions/{promotionId}/activate`

Body `{ "lockVersion": 3 }`. `DRAFT → ACTIVE`, đặt `activatedAt`. Kiểm tra BR-P06. Response `200` `Promotion`. Audit `PROMOTION_ACTIVATED`.
Lỗi: `409 PM_INVALID_STATE` (không phải nháp), `422 PM_NOT_ACTIVATABLE`, `409 PM_VERSION_CONFLICT`.

### P7 `POST /promotions/{promotionId}/end`

Body `{ "lockVersion": 4, "reason": "Hết nguyên liệu khuyến mãi" }` (`reason` 3–500 ký tự). `ACTIVE → ENDED`, đặt `endedAt`. Lượt đã áp giữ nguyên; đơn đang chờ có mã này vẫn hoàn tất bình thường. Response `200` `Promotion`. Audit `PROMOTION_ENDED` kèm lý do.
Lỗi: `409 PM_INVALID_STATE` (không phải `ACTIVE`), `409 PM_VERSION_CONFLICT`.

### P8 `POST /promotions/branch-scope`

```json
{ "branchId": "uuid", "enabled": false,
  "promotions": [ { "id": "uuid", "lockVersion": 4 } ] }
```

- Áp BR-P08 cho từng KM trong `promotions` (1–100 KM). KM đã `ENDED` → lỗi.
- Muốn tắt/bật **mọi** KM tại chi nhánh: FE lấy danh sách từ P1 rồi gửi đủ id kèm `lockVersion`. Không có chế độ "tất cả" ngầm định, để không sửa nhầm KM người dùng chưa thấy.
- Cả lô là một transaction: một KM lỗi thì không KM nào bị đổi.
- Response `200`: `{ "data": Promotion[] }` (các KM sau khi xử lý; KM không cần đổi thì giữ nguyên `lockVersion`). Audit `PROMOTION_BRANCH_SCOPE_CHANGED` cho mỗi KM bị đổi.

| Lỗi | Khi nào |
|---|---|
| `404 PM_REFERENCE_NOT_FOUND` | Chi nhánh hoặc một KM không tồn tại |
| `409 PM_VERSION_CONFLICT` | Một KM lệch `lockVersion`; `details.promotionId` |
| `409 PM_INVALID_STATE` | Một KM đã `ENDED` |

### P9 `GET /promotions/{promotionId}/redemptions`

Query: `status` (`APPLIED` / `RELEASED`), `branchId`, `from`, `to` (ngày VN), `page`, `pageSize`.

```json
{ "data": [
  { "id": "uuid", "status": "APPLIED", "discountVnd": 11000, "eligibleSubtotalVnd": 55000,
    "promotionVersion": 4,
    "order": { "id": "uuid", "code": "CN01-261215-0007", "channel": "COUNTER", "status": "COMPLETED", "totalVnd": 99000 },
    "branch": { "id": "uuid", "code": "CN01", "name": "Bến Nghé" },
    "customer": { "id": "uuid", "name": "Nguyễn An" },
    "businessDate": "2026-12-15", "createdAt": "…", "releasedAt": null } ],
  "meta": { "page": 1, "pageSize": 20, "total": 37 } }
```

### P10 `GET /promotions/available?branchId=&channel=`

KM mà lúc này **có thể** áp tại chi nhánh + kênh: `effectiveStatus = ACTIVE`, đúng phạm vi chi nhánh và kênh, đang trong khung giờ, chưa hết lượt tại chi nhánh/ngày. Chưa xét giỏ hàng và hội viên.

```json
{ "data": [ { "code": "TRUA-VUI", "name": "Trưa vui giảm 20%", "description": "",
              "discountType": "PERCENT", "discountValue": 20, "buyQuantity": null, "giftQuantity": null,
              "minQuantity": 2, "product": null, "category": { "id": "uuid", "code": "milk-tea", "name": "Trà sữa" },
              "hourTo": "14:00", "endsOn": "2026-12-31", "oncePerMember": false } ] }
```

- Không token: chỉ được `channel=ONLINE`, khác thì `403 AUTH_FORBIDDEN`. Có token nhân viên: cần `promotions.read` và chi nhánh trong phạm vi.
- Không lộ ngân sách, số lượt.
- `404 CA_BRANCH_NOT_FOUND` khi chi nhánh không tồn tại hoặc ngừng hoạt động.

## 5. Thay đổi API của OR

### 5.1 Request: Q1, S1, C1

Thêm một trường tùy chọn:

```json
{ "…": "như cũ", "promotionCodes": ["TRUA-VUI", "MUA2TANG1"] }
```

- Tối đa 5 phần tử, mỗi phần tử 1–30 ký tự. BE chuẩn hóa theo BR-P09.
- S1 và C1: `promotionCodes` nằm trong `requestHash` (BR-P14). Gửi lại cùng `Idempotency-Key` mà đổi mã thì `409 OR_IDEMPOTENCY_CONFLICT`.

### 5.2 Response báo giá Q1 (và `details.quote` của `OR_TOTAL_CHANGED`)

Thêm các trường:

```json
{ "…": "như cũ",
  "subtotalVnd": 110000,
  "memberDiscountVnd": 0,
  "memberDiscountSuppressed": true,
  "promotionDiscountVnd": 22000,
  "promotions": [
    { "code": "TRUA-VUI", "promotionId": "uuid", "name": "Trưa vui giảm 20%",
      "result": "APPLIED", "discountVnd": 22000, "eligibleSubtotalVnd": 110000, "reason": null },
    { "code": "MUA2TANG1", "promotionId": "uuid", "name": "Mua 2 tặng 1",
      "result": "NOT_SELECTED", "discountVnd": 0, "eligibleSubtotalVnd": 0,
      "reason": { "code": "PM_NOT_STACKABLE", "message": "Mã TRUA-VUI không dùng chung được với mã khác." } },
    { "code": "SAIMA", "promotionId": null, "name": null,
      "result": "REJECTED", "discountVnd": 0, "eligibleSubtotalVnd": 0,
      "reason": { "code": "PM_CODE_NOT_FOUND", "message": "Mã khuyến mãi không tồn tại." } } ],
  "shippingFeeVnd": 0,
  "totalVnd": 88000 }
```

- `promotions` giữ đúng thứ tự mã đã chuẩn hóa trong request; rỗng khi không gửi mã.
- `memberDiscountSuppressed = true` khi có hội viên nhưng ưu đãi hạng bị tắt vì một mã `APPLIED` (BR-P13a). Không có hội viên thì luôn `false`.
- Mã bị từ chối **không** làm Q1 lỗi HTTP (D-P7).
- `lines[]` thêm `discountVnd` (ưu đãi hạng + KM của dòng) để FE hiển thị giảm theo món.

### 5.3 Tạo đơn S1, C1

Xử lý thêm trong transaction (sau bước báo giá lại của OR):
1. Còn mã `REJECTED` → `422 PM_PROMOTION_REJECTED`, `details.promotions` như 5.2. Không tạo đơn.
2. So `totalVnd` với `expectedTotalVnd` như cũ → `409 OR_TOTAL_CHANGED`.
3. Ghi đơn, rồi ghi `order_promotions` cho mỗi mã `APPLIED` (BR-P17).

### 5.4 Đơn `Order` / `CustomerOrder` (S3, C3, response S1/C1)

Thêm:

```json
{ "…": "như cũ",
  "promotionDiscountVnd": 22000,
  "promotions": [ { "code": "TRUA-VUI", "name": "Trưa vui giảm 20%", "discountType": "PERCENT",
                    "discountVnd": 22000, "status": "APPLIED" } ] }
```

- `items[].discountVnd` từ nay gồm cả phần KM.
- `status` của từng mã: `RELEASED` khi đơn đã hủy.
- Danh sách tóm tắt (S2) thêm `promotionDiscountVnd`.

### 5.5 Hủy đơn

Không đổi API. Mọi đường hủy (S5, S7, S11, tác vụ quét) trả lượt theo BR-P18.

## 6. Port nội bộ

PM cung cấp (export ở `modules/promotion/index.ts`), OR gọi **trong transaction của OR** (truyền repository/transaction client của OR vào):

```ts
export interface PromotionPricingInput {
  codes: string[];                      // đã chuẩn hóa
  branchId: string;
  channel: SalesChannel;
  at: Date;                             // lúc báo giá / tạo đơn
  businessDate: string;                 // YYYY-MM-DD giờ VN
  member: { customerId: string; tier: MemberTier } | null;
  lines: { index: number; productId: string; categoryId: string; quantity: number;
           lineTotalVnd: number; valid: boolean }[];
  memberDiscountVnd: number;            // OR tính theo BR-06 trước khi gọi
}
export interface PromotionPricingResult {
  memberDiscountSuppressed: boolean;
  memberLineDiscountsVnd: number[];     // 0 hết nếu bị tắt
  promotionLineDiscountsVnd: number[];
  promotionDiscountVnd: number;
  promotions: PromotionCodeResult[];    // như 03 §5.2
}

export interface PromotionPort {
  /** BR-P09..P13. Không ghi gì. */
  price(input: PromotionPricingInput): Promise<PromotionPricingResult>;
  /** BR-P17. Ghi một dòng order_promotions cho mỗi mã APPLIED. */
  recordRedemptions(orderId: string, input: PromotionPricingInput, result: PromotionPricingResult): Promise<void>;
  /** BR-P18. Gọi trong hàm cancel chung của OR. */
  releaseForOrder(orderId: string, at: Date): Promise<void>;
}
```

- Phần **tính toán** (BR-P12, BR-P13) là hàm thuần trong `modules/promotion/domain/`, test đơn vị không cần DB.
- OR vẫn giữ BR-06 (ưu đãi hạng), BR-08 (phí giao) và cộng tổng (BR-P14).

PM-2 (cùng PA):

```ts
export interface LoyaltyPort {
  /** Ghi REVOKE bằng đúng số điểm EARN của đơn, nếu có và chưa thu hồi. */
  revokeEarned(orderId: string, input: { at: Date; actorId: string; reason: string }): Promise<void>;
}
```

## 7. Mã lỗi

| HTTP | Mã | Khi nào |
|---|---|---|
| 403 | `AUTH_FORBIDDEN` | Thiếu quyền; ngoài phạm vi chi nhánh; P10 không token mà kênh khác `ONLINE` |
| 404 | `RESOURCE_NOT_FOUND` | Không có KM, hoặc ngoài phạm vi xem |
| 404 | `PM_REFERENCE_NOT_FOUND` | Sản phẩm, danh mục, chi nhánh trong request không tồn tại; `details.field` |
| 404 | `CA_BRANCH_NOT_FOUND` | P10: chi nhánh không tồn tại hoặc ngừng hoạt động |
| 409 | `PM_CODE_TAKEN` | Mã KM đã tồn tại |
| 409 | `PM_VERSION_CONFLICT` | `lockVersion` lệch; `details.current` |
| 409 | `PM_INVALID_STATE` | Thao tác không hợp với trạng thái (sửa KM `ENDED`, xóa KM không phải nháp, …) |
| 409 | `PM_IN_USE` | Sửa trường bị khóa khi KM đã có lượt dùng (BR-P07); `details.field` |
| 422 | `PM_NOT_ACTIVATABLE` | Không đạt điều kiện kích hoạt (BR-P06); `details.reasons[]` |
| 422 | `PM_PROMOTION_REJECTED` | Tạo đơn còn mã bị từ chối; `details.promotions` |
| 422 | `VALIDATION_ERROR` | Sai schema |

**Lý do từ chối mã** (`promotions[].reason.code` trong báo giá; không phải lỗi HTTP):

| Mã | Câu hiển thị |
|---|---|
| `PM_CODE_NOT_FOUND` | Mã khuyến mãi không tồn tại. |
| `PM_NOT_ACTIVE` | Chương trình chưa bắt đầu hoặc đã kết thúc. |
| `PM_OUT_OF_SCOPE` | Mã không áp dụng tại chi nhánh hoặc kênh bán này. |
| `PM_OUTSIDE_HOURS` | Mã chỉ áp dụng từ {hourFrom} đến {hourTo}. |
| `PM_MIN_QUANTITY` | Cần ít nhất {n} ly thuộc chương trình. |
| `PM_USAGE_EXHAUSTED` | Chương trình đã hết lượt {tại chi nhánh này / hôm nay}. |
| `PM_MEMBER_REQUIRED` | Mã chỉ dành cho hội viên. |
| `PM_ALREADY_USED` | Hội viên đã dùng mã này. |
| `PM_NO_DISCOUNT` | Mã không tạo thêm ưu đãi cho giỏ hàng này. |
| `PM_BUDGET_EXHAUSTED` | Chương trình không đủ ngân sách cho đơn này. |
| `PM_NOT_STACKABLE` (`NOT_SELECTED`) | Mã {code} không dùng chung được với mã khác. |
