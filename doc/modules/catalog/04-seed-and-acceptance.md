# Catalog (CA) — Dữ liệu seed, test nghiệm thu, việc FE phải sửa

Thuộc [đặc tả Catalog](README.md). Seed chạy lại được nhiều lần (upsert theo mã nghiệp vụ) và chỉ dùng cho DB development, test, demo.

## 1. Dữ liệu seed

### 1.1 Chi nhánh (module branch, seed nếu chưa có)

Lấy từ QLY `business-demo.ts:19-37`: `CN01` Bến Nghé, `CN02` Bàn Cờ, `CN03` Chợ Lớn, `CN04` Tân Hưng, `CN05` Hàng Xanh, `CN06` Làng Đại Học, `CN07` Bảy Hiền, `CN08` Cityland, `CN09` Phan Xích Long, `CN10` Bắc Hải, `CN11` Lãnh Binh Thăng, `CN12` Kênh Nước Đen. Tất cả đang hoạt động, nhận đơn online.

Tạo 2 tài khoản ADMIN bằng `npm run provision:staff` với mật khẩu lấy từ biến môi trường (để tách người lập và người duyệt, O-04; cách chạy ở [06](06-kiem-thu.md) §2). Không commit mật khẩu. Dữ liệu seed (bảng giá, công thức, khóa) ghi người tạo/duyệt là hai UUID cố định `00000000-0000-4000-8000-000000000001`/`…0002`, không phải tài khoản thật.

### 1.2 Danh mục

| code | name | sortOrder |
|---|---|---|
| `milk-tea` | Trà sữa | 1 |
| `fruit-tea` | Trà trái cây | 2 |
| `seasonal` | Theo mùa | 3 |
| `combo` | Combo | 4 |

### 1.3 Nhóm và giá trị tùy chọn

| Mã nhóm | Tên | kind | mode | Giá trị (code · tên · recipeFactor) | Mặc định trên món |
|---|---|---|---|---|---|
| `SUGAR` | Lượng đường | SUGAR_LEVEL | SINGLE | `0` 0% · 0 / `30` 30% · 0.3 / `50` 50% · 0.5 / `70` 70% · 0.7 / `100` 100% · 1 | `50` |
| `ICE` | Lượng đá | ICE_LEVEL | SINGLE | `NONE` Không đá · 0 / `LESS` Ít đá · 0.5 / `NORMAL` Vừa đá · 1 | `NORMAL` |
| `TOPPING` | Topping | TOPPING | MULTIPLE | xem 1.4 | không có |

### 1.4 Topping

Gộp danh sách của POS (QLY) và Customer:

| code | Tên | Giá toàn chuỗi | Công thức (1 phần) |
|---|---|---|---|
| `BLACK_PEARL` | Trân châu đen | 5.000 | BTP-006 30 g |
| `GOLDEN_PEARL` | Trân châu hoàng kim | 5.000 | BTP-007 30 g |
| `EGG_PUDDING` | Pudding trứng | 7.000 | BTP-008 40 g |
| `CHEESE_FOAM` | Kem phô mai | 10.000 | BTP-009 30 g |
| `ALOE` | Thạch nha đam | 5.000 | NL-015 30 g |

### 1.5 Món

Cả 12 đồ uống có M và L, L = M + 6.000 (khớp POS). ADMIN có thể đổi size từng món sau.

| code | Tên | Danh mục | Loại | M | L | Tags | Nổi bật |
|---|---|---|---|---|---|---|---|
| TS01 | Trà sữa trân châu | milk-tea | DRINK | 39.000 | 45.000 | BEST_SELLER | 1 |
| TS02 | Trà sữa ô long | milk-tea | DRINK | 39.000 | 45.000 | | 2 |
| TS03 | Trà sữa matcha | milk-tea | DRINK | 45.000 | 51.000 | FAVORITE | |
| TS04 | Trà sữa khoai môn | milk-tea | DRINK | 42.000 | 48.000 | | |
| TS05 | Trà sữa chocolate | milk-tea | DRINK | 42.000 | 48.000 | | |
| TS06 | Trà sữa đường đen | milk-tea | DRINK | 45.000 | 51.000 | | |
| TT01 | Trà đào | fruit-tea | DRINK | 35.000 | 41.000 | REFRESHING | 3 |
| TT02 | Trà vải | fruit-tea | DRINK | 35.000 | 41.000 | | 4 |
| TT03 | Trà chanh dây | fruit-tea | DRINK | 35.000 | 41.000 | | |
| TT04 | Trà xoài | fruit-tea | DRINK | 39.000 | 45.000 | | 5 |
| MM01 | Trà dâu hibiscus | seasonal | DRINK | 42.000 | 48.000 | SEASONAL | |
| MM02 | Trà sen nhãn | seasonal | DRINK | 45.000 | 51.000 | SEASONAL | |
| CB01 | Combo đôi · 2 trà sữa M | combo | COMBO | ONE 69.000 | | SAVING | |
| CB02 | Combo tươi mát · 2 trà đào M | combo | COMBO | ONE 62.000 | | | |

- `sortOrder` theo thứ tự bảng (1–14). Mô tả lấy từ Customer `data.ts:134-295`. Seed đặt `imageUrl` là link Unsplash của Customer (chỉ cho dev), `imageKey` để null; ảnh thật upload qua R13.
- Đồ uống: SUGAR (bắt buộc, mặc định `50`), ICE (bắt buộc, mặc định `NORMAL`), TOPPING (không bắt buộc, min 0, không giới hạn số loại, mỗi loại 1 phần, bật cả 5 topping).
- Combo: chỉ SUGAR và ICE. Thành phần: CB01 = 2 × `TS01-M`, CB02 = 2 × `TT01-M`.
- Tất cả món ở trạng thái `ACTIVE`.

### 1.6 Bảng giá

`PL-2026-0001` "Bảng giá khởi tạo", `APPROVED`, `effectiveFrom = 2026-01-01T00:00:00+07:00`, ADMIN #1 tạo, ADMIN #2 duyệt. Gồm giá mọi size ở 1.5 và giá toàn chuỗi của mọi topping ở 1.4. Không có giá ghi đè.

### 1.7 Đơn vị và nguyên liệu (module inventory, tối thiểu)

Đơn vị: `g` (MASS), `ml` (VOLUME), `piece` (COUNT).

| code | Tên | kind | Đơn vị |
|---|---|---|---|
| NL-001 | Trà đen Assam | RAW | g |
| NL-002 | Bột sữa | RAW | g |
| NL-003 | Bột matcha | RAW | g |
| NL-004 | Bột khoai môn | RAW | g |
| NL-005 | Bột chocolate | RAW | g |
| NL-006 | Sốt đường đen | RAW | ml |
| NL-007 | Syrup đào | RAW | ml |
| NL-008 | Syrup vải | RAW | ml |
| NL-009 | Syrup chanh dây | RAW | ml |
| NL-010 | Syrup xoài | RAW | ml |
| NL-011 | Syrup dâu | RAW | ml |
| NL-012 | Nhãn ngâm | RAW | ml |
| NL-013 | Đá viên | RAW | g |
| NL-014 | Trân châu đen khô | RAW | g |
| NL-015 | Thạch nha đam | RAW | g |
| BTP-001 | Cốt hồng trà | PREPARED | ml |
| BTP-002 | Cốt trà ô long | PREPARED | ml |
| BTP-003 | Cốt hibiscus | PREPARED | ml |
| BTP-004 | Cốt trà sen | PREPARED | ml |
| BTP-005 | Nước đường | PREPARED | ml |
| BTP-006 | Trân châu đen đã nấu | PREPARED | g |
| BTP-007 | Trân châu hoàng kim | PREPARED | g |
| BTP-008 | Pudding trứng | PREPARED | g |
| BTP-009 | Kem phô mai | PREPARED | g |
| BB-001 | Ly nhựa 500 ml | PACKAGING | piece |
| BB-002 | Màng ép miệng ly | PACKAGING | piece |

Tiền tố `NL-`/`BTP-`/`BB-` giải quyết chuyện QLY dùng mã `TP-001` cho cả một món và một nguyên liệu.

### 1.8 Công thức (tất cả `APPROVED`, phiên bản 1)

Công thức của size được sinh theo quy tắc từ dữ liệu mock của POS QLY (`products.ts:167-178`). Size M:

| Nguyên liệu | Lượng | scaleBy | Áp dụng cho |
|---|---|---|---|
| Cốt trà: BTP-002 cho TS02, BTP-003 cho MM01, BTP-004 cho MM02, còn lại BTP-001 | 150 ml | NONE | mọi đồ uống |
| NL-002 Bột sữa | 35 g | NONE | chỉ trà sữa |
| Tạo vị: TS03 NL-003, TS04 NL-004, TS05 NL-005 (g); TS06 NL-006, TT01 NL-007, TT02 NL-008, TT03 NL-009, TT04 NL-010, MM01 NL-011, MM02 NL-012 (ml) | 25 | NONE | mọi món trừ TS01, TS02 |
| BTP-005 Nước đường | 25 ml | SUGAR_LEVEL | mọi đồ uống |
| NL-013 Đá viên | 180 g | ICE_LEVEL | mọi đồ uống |
| BB-001, BB-002 | mỗi loại 1 | NONE | mọi đồ uống |

Size L: mọi lượng (trừ bao bì) nhân 1,25 (cốt trà 187,5; bột sữa 43,75; tạo vị 31,25; nước đường 31,25; đá 225); bao bì giữ 1 (O-10).

Các bước (trà sữa): 1 "Đong cốt trà theo định mức." 2 "Hòa tan bột sữa và nguyên liệu tạo vị trong cốt trà." 3 "Thêm đường và đá theo tùy chọn, lắc đều 10 giây." 4 "Cho topping đã chọn vào ly, rót đồ uống, dập nắp và dán tem." Trà trái cây/theo mùa thay bước 2 bằng "Thêm nguyên liệu trái cây hoặc syrup theo món."

Công thức topping: bảng 1.4. Công thức bán thành phẩm: BTP-001 ra 10.000 ml từ NL-001 800 g; BTP-006 ra 5.000 g từ NL-014 2.000 g. Các bán thành phẩm khác chưa có công thức.

### 1.9 Khóa bán theo chi nhánh

Lấy từ seed của Customer (`q1→CN01`, `q3→CN02`, `bt→CN05`), lý do `OUT_OF_STOCK`:

| Chi nhánh | Món bị khóa | Hệ quả |
|---|---|---|
| CN01 | TS03, TT02 | |
| CN02 | TS01, TS06 | CB01 hết bán ở CN02 |
| CN05 | TT01, MM02 | CB02 hết bán ở CN05 |

## 2. Test nghiệm thu

Chạy trên dữ liệu seed. "Hiện tại" là đồng hồ test cố định trong tháng 12/2026 trừ khi ghi khác. CN03 không có khóa nào.

| Mã | Cho trước | Khi | Thì |
|---|---|---|---|
| AT-01 | Seed | Báo giá ở CN03: `TS01-L` × 2 kèm BLACK_PEARL và EGG_PUDDING, không gửi đường/đá | `unitPriceVnd` 57.000 (45.000 + 5.000 + 7.000), `lineTotalVnd` 114.000; trả SUGAR `50` và ICE `NORMAL` với `isDefaultApplied: true` |
| AT-02 | Seed | Báo giá ở CN03: `CB01-ONE` × 1, đường `70`, đá `LESS` | `unitPriceVnd` 69.000 |
| AT-03 | Seed | Báo giá `CB01-ONE` kèm BLACK_PEARL | Dòng `INVALID`, `CA_OPTION_NOT_ALLOWED` |
| AT-04 | Seed | Xem menu CN02 | TS01 `isAvailable: false`, `unavailableReason: LOCKED`; CB01 `COMPONENT_UNAVAILABLE`; báo giá `TS01-M` ở CN02 → `CA_PRODUCT_UNAVAILABLE` |
| AT-05 | Seed | Báo giá `TS01-M` kèm BLACK_PEARL số phần 2 | `CA_OPTION_LIMIT_EXCEEDED` |
| AT-06 | Seed | Báo giá `TS01-M` chọn đường `30` và `70` | `CA_OPTION_LIMIT_EXCEEDED` |
| AT-07 | Món mới TS07 chỉ có size M, giá M và công thức M đã duyệt | Mở bán; xem menu | Mở bán thành công; menu hiện TS07 với đúng một size `TS07-M` |
| AT-08 | Bảng giá TS01-M = 41.000, `effectiveFrom` 00:00 ngày mai (+07:00), đã duyệt | Báo giá hôm nay; báo giá ngày mai với `clientUnitPriceVnd` 39.000 | Hôm nay 39.000; ngày mai 41.000, `priceChanged: true` và có `CA_PRICE_CHANGED` |
| AT-09 | Giá ghi đè BLACK_PEARL = 7.000 cho TS03 đã duyệt | Báo giá TS03-M + BLACK_PEARL; TS01-M + BLACK_PEARL | 52.000 và 44.000 |
| AT-10 | `CATALOG_REQUIRE_SEPARATE_APPROVER=true` | ADMIN #1 duyệt bảng giá do chính mình tạo | `403 CA_SELF_APPROVAL_FORBIDDEN`; ADMIN #2 duyệt thành công |
| AT-11 | Công thức `TS01-M` v2 đang chờ duyệt | Duyệt | v2 `APPROVED`, v1 `SUPERSEDED`; chèn thêm một bản `APPROVED` cho cùng đối tượng bằng SQL bị chặn bởi `recipes_one_approved_per_target` |
| AT-12 | TS07 có M và L, mới duyệt giá M | Mở bán | `409 CA_PRODUCT_NOT_READY`, `details.problems` có `VARIANT_PRICE_MISSING` cho `TS07-L` |
| AT-13 | BRANCH_MANAGER được giao CN01 | Tạo khóa ở CN02 | `403 AUTH_FORBIDDEN` |
| AT-14 | Khóa BLACK_PEARL ở CN01 | Xem menu; báo giá TS01-M + BLACK_PEARL; báo giá TS01-M + EGG_PUDDING; mở khóa; báo giá lại | Giá trị `isAvailable: false`; `CA_OPTION_UNAVAILABLE`; báo giá thứ hai OK; sau khi mở khóa OK |
| AT-15 | Seed | Định lượng: `TS01-M` × 2, đường `50`, đá `LESS`, BLACK_PEARL | BTP-001 300.000 ml; NL-002 70.000 g; BTP-005 25.000 ml; NL-013 180.000 g; BB-001 2; BB-002 2; BTP-006 60.000 g |
| AT-16 | Seed | Định lượng: `CB01-ONE` × 1, đường `0`, đá `NONE` | Tách thành 2 × TS01-M: BTP-001 300.000; NL-002 70.000; BB-001 2; BB-002 2; bỏ các dòng bằng 0 |
| AT-17 | Đã đọc món với `lockVersion` 3, sau đó người khác sửa | PATCH với `lockVersion` 3 | `409 CA_VERSION_CONFLICT` |
| AT-18 | Seed | Ngừng bán TS01; xem menu CN03 | Không còn TS01; CB01 vẫn có, `COMPONENT_UNAVAILABLE` |
| AT-19 | Seed | Tạo bảng giá có `branchId` | `422 CA_PRICE_SCOPE_NOT_SUPPORTED` |
| AT-20 | CN04 chuyển sang ngừng hoạt động | Xem menu CN04 | `404 CA_BRANCH_NOT_FOUND` |
| AT-21 | Seed | Dòng giá cho giá trị đường `50` | `422 CA_PRICE_TARGET_INVALID` |
| AT-22 | Món DRAFT đã có dòng giá được duyệt | DELETE món | `409 CA_IN_USE` |
| AT-23 | Seed | POS_STAFF gọi `POST /catalog/price-lists` | `403 AUTH_FORBIDDEN` |
| AT-24 | Bảng giá vừa được duyệt | Kiểm tra `audit_logs` | Có một dòng `action = CATALOG_PRICE_LIST_APPROVED`, actor = người duyệt, target = bảng giá |
| AT-25 | R2 bật (test dùng `ImageStorage` giả) | Upload PNG cho TS01, rồi upload ảnh khác | Món có `imageUrl` mới; ảnh cũ bị xóa sau khi cập nhật thành công; file `.gif` bị từ chối `422 CA_IMAGE_INVALID` |

## 3. Việc FE phải sửa

### 3.1 Customer FE (`MilktyWay-Customer-FE`)

| Phần | Thay đổi |
|---|---|
| Chi nhánh | Lấy từ `GET /branches` (module branch); ID thành UUID; bỏ `q1`/`q3`/`bt` và `branch.unavailable`. |
| Menu | `GET /catalog/menu?branchId=` thay cho `products`, `availableAt` và phần combo viết cứng. Giá trên thẻ = `priceFromVnd`. Nhãn badge map từ `tags` (`BEST_SELLER` Bán chạy, `FAVORITE` Được yêu thích, `REFRESHING` Tươi mát, `SEASONAL` Theo mùa, `SAVING` Tiết kiệm, `NEW` Mới). Món nổi bật ở trang chủ và gợi ý khi giỏ trống lấy theo `isFeatured`/`featuredRank`. |
| Hộp chọn món | Size lấy từ `variants` (bỏ `allowLarge` và quy tắc +6.000); nhóm, mặc định và giá topping lấy từ `optionGroups`; combo chỉ hiện đường/đá. |
| Giỏ hàng | Mỗi dòng lưu `variantId`, `options[{ optionValueId, quantity }]`, `quantity`, cùng các field hiển thị lấy từ `snapshot`. Gọi `POST /catalog/price-quotes` khi mở giỏ và trước khi checkout; hiển thị dòng `INVALID` và `priceChanged`. |
| ID | `productId: number` thành chuỗi UUID. |

### 3.2 QLY FE (`Milkty-Way-FrontEnd`)

| Phần | Thay đổi |
|---|---|
| Vai trò | Map ở lớp adapter: `owner→ADMIN`, `manager→BRANCH_MANAGER`, `cashier→POS_STAFF`, `warehouse→INVENTORY_STAFF`. |
| POS | Đọc `GET /catalog/menu?branchId=` thay cho `data/sales/products.ts` và các hằng `POS_*`. Đá còn 3 mức (bỏ "Bình thường"). Gửi `optionValueId`, không gửi chuỗi hiển thị. Tính giá qua `POST /catalog/price-quotes` (hoặc API báo giá của module order sau này). |
| Danh sách/chi tiết món | R1/R2. Trạng thái `DRAFT/ACTIVE/INACTIVE`; `pending-recipe` thay bằng danh sách readiness; `branch-locked` thay bằng khóa theo từng chi nhánh. |
| Thêm món | Gửi R3 kèm `initialPrices` và `initialRecipes`; `useType` thay bằng công thức riêng của topping; chữ `optionRule` chuyển vào `note`. Ảnh upload qua R13 thay vì chỉ lưu tên file. |
| Danh mục | Chỉ còn một `code` dạng slug (bỏ mã `CAT-xx` và `key` trùng nghĩa). |
| Công thức | Dùng các endpoint E; trạng thái `DRAFT/PENDING_APPROVAL/APPROVED/REJECTED/SUPERSEDED`; `versionNo` là số nguyên; người duyệt lấy từ phiên đăng nhập; công thức theo mẻ ("Mẻ") dùng `targetType: INVENTORY_ITEM`. |
| Khóa món theo chi nhánh | Dùng B1–B3 kèm lý do; quản lý chỉ khóa ở chi nhánh của mình. |
| Màn hình cần làm thêm | Bảng giá (danh sách, tạo/sao chép, gửi duyệt, duyệt/từ chối); nhóm tùy chọn và cấu hình tùy chọn theo món; sửa combo; sửa món, mở bán, ngừng bán kèm readiness; lịch sử khóa món. |
