# PM-2 — Hội viên và điểm

**Phiên bản:** 1.0 · 23/12/2026
**Phạm vi:** API quản lý hội viên cho FE quản lý (màn `/customers`, tra hội viên tại POS) và API điểm của hội viên cho Customer FE (mục B04 của handoff Customer).
**Không thuộc phạm vi:** đổi điểm lấy tiền (REDEEM), điều chỉnh điểm thủ công (ADJUST), sửa hồ sơ khách từ phía quản lý.

## 1. Bối cảnh

- Điểm được tích khi đơn của hội viên hoàn tất và đã thu tiền (OR BR-20), và bị thu hồi khi hoàn tiền toàn phần (PA). Hoàn tiền một phần **không** thu hồi điểm.
- Từ PR #10, mỗi lần tích điểm có `expiresAt` theo cài đặt bán hàng (`loyaltyRetention`, mặc định 12 tháng). Điểm tích trước đó không có hạn.
- Hạng tính theo số dư điểm còn hạn (D-O5): BRONZE 0–199, SILVER 200–499, GOLD 500–999, VIP từ 1000.

## 2. Quy tắc

| Mã | Quy tắc |
|---|---|
| BR-M01 | **Số dư** = tổng điểm các giao dịch chưa hết hạn tại thời điểm đọc, giống `pointsBalance` của Order. Số âm hiển thị là 0. |
| BR-M02 | **Chi tiêu 12 tháng** = tổng `totalVnd` của đơn `COMPLETED` có `business_date` trong 365 ngày tính đến hôm nay (giờ VN). **Lần mua cuối** = `createdAt` của đơn `COMPLETED` mới nhất. |
| BR-M03 | **Tiến độ hạng**: `nextTier.pointsNeeded = minPoints hạng kế − số dư`; `progressPercent = floor((số dư − min hạng hiện tại) × 100 / độ rộng hạng)`; VIP là 100 và `nextTier = null`. |
| BR-M04 | **Lịch sử điểm**: mới nhất trước. `balanceAfter` là tổng cộng dồn đến giao dịch đó, **không** trừ điểm hết hạn (để khớp từng dòng). |
| BR-M05 | **Đăng ký tại cửa hàng**: nhân viên xác nhận khách đồng ý (`consent: true`). SĐT mới thì tạo khách (201); SĐT của khách vãng lai đã có (ví dụ từng đặt online) thì chuyển thành hội viên (200); SĐT đã là hội viên thì `409 PM_ALREADY_MEMBER`. Có ghi audit `MEMBER_ENROLLED_BY_STAFF`. |
| BR-M06 | **Quyền**: danh sách và chi tiết chỉ ADMIN (`members.read`), đúng như FE chỉ cho chủ chuỗi vào `/customers`. Tra theo SĐT (`members.lookup`) và đăng ký (`members.enroll`): ADMIN, BRANCH_MANAGER, POS_STAFF. API `/customers/me/loyalty*` cần phiên khách **đã là hội viên** (`403 PM_NOT_MEMBER` nếu chưa). |

## 3. API

| Mã | Method | Đường dẫn | Quyền | Ghi chú |
|---|---|---|---|---|
| M1 | GET | `/customers?q=&tier=&sort=&page=&pageSize=` | `members.read` | `q` tìm SĐT, tên, email. `tier` lọc theo số dư. `sort` ∈ `-lastOrderAt` (mặc định), `-points`, `-joinedAt`, `name` |
| M2 | GET | `/customers/lookup?phone=` | `members.lookup` | `{ id, phone, fullName, tier, points, benefit }`; `404 PM_MEMBER_NOT_FOUND` nếu không phải hội viên. Giảm giá giỏ vẫn lấy từ `POST /orders/quote` |
| M3 | GET | `/customers/:customerId` | `members.read` | Như M1 + `loyalty` (BR-M03) |
| M4 | GET | `/customers/:customerId/loyalty-transactions?page=&pageSize=` | `members.read` | BR-M04 |
| M5 | POST | `/customers` | `members.enroll` | Body `{ phone, fullName, email?, consent: true }`; BR-M05 |
| M6 | GET | `/customers/me/loyalty` | Khách hội viên | `{ points, tier, nextTier, progressPercent, benefit, tiers[], asOf }` |
| M7 | GET | `/customers/me/loyalty/transactions?page=&pageSize=` | Khách hội viên | BR-M04 |

`GET`/`PATCH /customers/me` vẫn ở module AU. Một dòng hội viên (`Member`):

```json
{
  "id": "…", "phone": "0977000002", "fullName": "Khách Online", "email": null,
  "isMember": true, "joinedAt": "2026-12-22T…", "tier": "SILVER", "points": 220,
  "completedOrders": 1, "spending12MonthsVnd": 95000, "lastOrderAt": "2026-12-22T…"
}
```

Một giao dịch điểm (`LoyaltyTransaction`):

```json
{ "id": "…", "type": "EARN", "points": 25, "balanceAfter": 245, "note": "",
  "expiresAt": "2027-12-22T…", "createdAt": "2026-12-22T…",
  "order": { "id": "…", "code": "CN01-261222-0007", "totalVnd": 250000 } }
```

FE gọi hạng thấp nhất là "member", BE gọi là `BRONZE`. Ngưỡng 200/500/1000 hai bên đã khớp.

## 4. Mã nguồn

- Domain: `src/modules/promotion/domain/loyalty.ts` (dùng `TIER_THRESHOLDS`, `TIER_DISCOUNTS`, `tierForPoints` của Order).
- Service: `src/modules/promotion/application/member.service.ts`, gộp vào `PromotionService`.
- Repository: `src/modules/promotion/infrastructure/prisma-member.repository.ts`.
- Route: `src/modules/promotion/http/promotion.routes.ts` (tag OpenAPI "PM - Members").

## 5. Kiểm thử

`tests/unit/member-loyalty.test.ts` và `tests/integration/member.integration.test.ts` (AT-MB-01…07): đăng ký tại quầy một lần, bắt buộc đồng ý, chuyển khách online thành hội viên, số dư bỏ điểm hết hạn, lịch sử có số dư cộng dồn, lọc theo hạng, chặn quyền, tra theo SĐT.
