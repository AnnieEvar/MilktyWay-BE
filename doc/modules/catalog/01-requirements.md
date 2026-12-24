# Catalog (CA) — Yêu cầu

Thuộc [đặc tả Catalog](README.md).

## 1. Phạm vi

**Trong phạm vi (MVP):** danh mục; món loại DRINK, COMBO, FOOD; size; nhóm tùy chọn (đường, đá, topping, khác) và cấu hình tùy chọn theo từng món; combo; bảng giá toàn chuỗi có duyệt; công thức có phiên bản và duyệt; tính định lượng nguyên liệu; khóa bán theo chi nhánh; ảnh món; menu công khai và báo giá cho cả hai FE.

**Ngoài phạm vi (MVP):** giá theo chi nhánh hoặc kênh (schema đã sẵn, API đang tắt); lịch bán theo giờ; quà tặng và khuyến mãi (module promotion); giá vốn (cần lô hàng của module inventory); hết hàng theo tồn kho (module inventory); nhiều ảnh cho một món; combo lồng combo; import/export.

## 2. Thuật ngữ

| Thuật ngữ | Ý nghĩa |
|---|---|
| Category | Nhóm món, ví dụ `milk-tea`. Danh sách phẳng, có thứ tự hiển thị. |
| Product | Món trên menu. `type`: `DRINK` (pha theo công thức), `COMBO` (gói nhiều món), `FOOD` (bán nguyên). `code` là gốc mã SKU, ví dụ `TS01`. |
| ProductVariant | Size bán được của món. `sizeCode`: `M`, `L` (đồ uống), `ONE` (combo/đồ ăn). `sku` = `{productCode}-{sizeCode}`, ví dụ `TS01-L`. |
| OptionGroup | Nhóm lựa chọn dùng chung, có `kind`: `SUGAR_LEVEL`, `ICE_LEVEL`, `TOPPING`, `OTHER`. |
| OptionValue | Một lựa chọn, ví dụ đường `50`, đá `LESS`, topping `BLACK_PEARL`. Giá trị đường/đá có `recipeFactor` (hệ số định lượng). |
| Cấu hình tùy chọn của món | Món cho phép nhóm và giá trị nào, nhóm nào bắt buộc, min/max số lựa chọn, giới hạn số phần mỗi giá trị, giá trị mặc định. |
| ComboItem | Một thành phần của combo: một size của món DRINK/FOOD kèm số lượng. |
| PriceList | Phiếu thay đổi giá, đơn vị để duyệt: phần đầu (`effectiveFrom`, trạng thái) và các dòng giá. |
| Giá hiệu lực | Giá của một size hoặc một giá trị tùy chọn tại một thời điểm, lấy từ các bảng giá đã duyệt. |
| Recipe | Công thức có phiên bản cho một size, một topping, hoặc một bán thành phẩm. |
| Khóa món (menu lock) | Bản ghi "chi nhánh này tạm không bán" cho một món, một size hoặc một topping. |
| Readiness | Danh sách điều kiện một món phải đạt trước khi chuyển sang `ACTIVE`. |

## 3. Yêu cầu chức năng

Ưu tiên: **M** = bắt buộc trong MVP, **S** = nên có trong đồ án.

| Mã | Yêu cầu | Ưu tiên | Tiêu chí chấp nhận |
|---|---|---|---|
| CA-FR-01 | Quản lý danh mục | M | Thêm, sửa, ngừng dùng; `code` duy nhất; sắp theo `sortOrder`. Không xóa cứng. Không ngừng dùng được danh mục còn món `ACTIVE` (`409 CA_CATEGORY_IN_USE`, `details.products`). |
| CA-FR-02 | Quản lý món | M | Tạo ở trạng thái `DRAFT`, sửa có khóa lạc quan, chỉ xóa khi còn `DRAFT` và chưa được dùng. Không đổi được `code` và `type`. |
| CA-FR-03 | Quản lý size | M | Đồ uống có M, L hoặc cả hai; combo/đồ ăn có đúng một size `ONE`. Size đã được tham chiếu thì chỉ ngừng dùng, không xóa. |
| CA-FR-04 | Quản lý nhóm và giá trị tùy chọn | M | Nhóm dùng chung có loại và kiểu chọn; giá trị có mã, tên, thứ tự, hệ số định lượng (đường/đá). |
| CA-FR-05 | Cấu hình tùy chọn theo món | M | Thay toàn bộ cấu hình của món trong một request: nhóm và giá trị cho phép, bắt buộc, min/max, giới hạn số phần, mặc định. |
| CA-FR-06 | Quản lý combo | M | Khai báo thành phần (size + số lượng); chỉ dùng size của món DRINK/FOOD; không lồng combo. |
| CA-FR-07 | Mở bán / ngừng bán món | M | Mở bán phải đạt readiness (BR-10); ngừng bán thì ẩn khỏi menu, không ảnh hưởng đơn cũ. |
| CA-FR-08 | Quản lý bảng giá có duyệt | M | Nháp → gửi duyệt → duyệt/từ chối; bảng đã duyệt không sửa được; tách người lập và người duyệt (cấu hình được). |
| CA-FR-09 | Xác định giá hiệu lực | M | Giá tại một thời điểm theo BR-07; bảng giá duyệt trước với ngày tương lai tự có hiệu lực đúng giờ. |
| CA-FR-10 | Quản lý công thức có phiên bản và duyệt | M | Mỗi đối tượng chỉ có một bản đang áp dụng; duyệt bản mới thì bản cũ chuyển `SUPERSEDED` trong cùng giao dịch. |
| CA-FR-11 | Tính định lượng nguyên liệu | M | Với các dòng đơn, trả lượng từng nguyên liệu, gồm hệ số đường/đá và topping (BR-14). |
| CA-FR-12 | Khóa / mở bán theo chi nhánh | M | Khóa món, size hoặc topping kèm lý do; giữ lịch sử; quản lý chi nhánh chỉ thao tác chi nhánh được giao. |
| CA-FR-13 | Trả menu của chi nhánh | M | Endpoint công khai trả danh mục, món, size kèm giá, cấu hình tùy chọn kèm giá, và tình trạng còn/hết của một chi nhánh. |
| CA-FR-14 | Báo giá các dòng | M | Endpoint công khai kiểm tra lựa chọn, áp mặc định, tính giá từng dòng và báo lỗi theo dòng, gồm lỗi giá đã đổi. |
| CA-FR-15 | Ghi nhật ký quyết định | M | Duyệt/từ chối, mở bán/ngừng bán, khóa/mở khóa đều ghi vào `audit_logs`. |
| CA-FR-16 | Ảnh món | M | Upload ảnh JPEG/PNG/WebP lên R2, lưu `imageKey` và `imageUrl`; thay ảnh thì xóa ảnh cũ sau khi cập nhật thành công. |
| CA-FR-17 | Giá theo chi nhánh/kênh | S | Bật `branchId`/`channel` trên bảng giá, thứ tự ưu tiên CHI NHÁNH+KÊNH > CHI NHÁNH > KÊNH > TOÀN CHUỖI. |

## 4. Quy tắc nghiệp vụ

| Mã | Quy tắc |
|---|---|
| BR-01 | **Mã.** Mã món: chữ in hoa, số và `-`, dài 2–20, duy nhất. Mã danh mục: slug kebab-case, duy nhất. Mã nhóm tùy chọn: UPPER_SNAKE, duy nhất. Mã giá trị tùy chọn: `[A-Z0-9_]`, duy nhất trong nhóm. |
| BR-02 | **Size.** DRINK: 1–2 size khác nhau trong {M, L}. COMBO và FOOD: đúng một size `ONE`. Không đổi được `sizeCode`. Size đã được bảng giá, công thức, combo, khóa món hoặc đơn hàng tham chiếu thì không xóa được, chỉ ngừng dùng. Món `ACTIVE` phải còn ít nhất một size đang dùng. |
| BR-03 | **SKU.** `sku = mã món + "-" + sizeCode`, do server sinh. |
| BR-04 | **Loại tùy chọn cho phép.** DRINK: mọi loại. COMBO: chỉ `SUGAR_LEVEL` và `ICE_LEVEL`, lựa chọn áp cho mọi ly trong combo. FOOD: không có tùy chọn. |
| BR-05 | **Cấu hình tùy chọn hợp lệ.** Nhóm `SINGLE`: `maxSelect = 1`, `maxQuantityPerValue = 1`. Nhóm `SUGAR_LEVEL`/`ICE_LEVEL` luôn là `SINGLE`. Nhóm `SINGLE` bắt buộc phải có đúng một giá trị mặc định. `0 ≤ minSelect ≤ maxSelect` (`maxSelect` null = không giới hạn). `maxQuantityPerValue ≥ 1`. Mỗi giá trị được cấu hình phải thuộc một nhóm đã cấu hình cho món. |
| BR-06 | **Kiểm tra lựa chọn** (báo giá và tạo đơn). Mỗi giá trị chọn phải được cấu hình cho món, đang dùng, và không bị khóa ở chi nhánh. Số giá trị mỗi nhóm nằm trong `[minSelect, maxSelect]`; số phần mỗi giá trị trong `[1, maxQuantityPerValue]`. Thiếu nhóm `SINGLE` bắt buộc thì tự áp mặc định; nhóm bắt buộc không có mặc định mà bị thiếu thì báo lỗi. Giá trị trùng trong request được gộp (cộng số phần) trước khi kiểm tra. |
| BR-07 | **Giá hiệu lực.** Với một đối tượng (size, hoặc giá trị tùy chọn có thể ghi đè theo món) tại thời điểm `t`: trong các dòng giá của bảng giá `APPROVED` có `effectiveFrom ≤ t`, lấy dòng có `effectiveFrom` muộn nhất; nếu bằng nhau thì lấy bảng có `reviewedAt` muộn nhất. Giá tùy chọn của một món = giá ghi đè riêng của món nếu có hiệu lực, nếu không thì giá mặc định toàn chuỗi. Giá trị `SUGAR_LEVEL` và `ICE_LEVEL` luôn miễn phí và không được có dòng giá. Giá trị `TOPPING` và `OTHER` phải có giá hiệu lực mới bán được. |
| BR-08 | **Giá một dòng.** `unitPriceVnd = giá size + Σ(giá tùy chọn × số phần)`; `lineTotalVnd = unitPriceVnd × quantity`; `quantity` là số nguyên 1–999 (module OR có thể đặt giới hạn thấp hơn theo kênh). Combo: `unitPriceVnd` = giá của size combo. Mọi số tiền là số nguyên VND; mỗi dòng giá trong khoảng 0–10.000.000. |
| BR-09 | **Còn bán** của (chi nhánh `b`, món `p`, size `v`, tùy chọn `O`) tại `t`: `b` đang hoạt động; `p` đang `ACTIVE`; `v` đang dùng; không có khóa đang hiệu lực trên (`b`, `p`) hoặc (`b`, `p`, `v`); không giá trị nào trong `O` bị khóa ở `b`; có giá hiệu lực cho `v` và cho mọi giá trị tính tiền trong `O`. Với COMBO, mọi size thành phần cũng phải còn bán theo đúng các điều kiện trên. |
| BR-10 | **Readiness để mở bán:** danh mục đang dùng; có ≥1 size đang dùng; mọi size đang dùng có giá hiệu lực ngay lúc này; nhóm `SINGLE` bắt buộc có mặc định; mọi giá trị `TOPPING`/`OTHER` được bật cho món có giá hiệu lực. DRINK: mọi size đang dùng và mọi topping được bật có công thức `APPROVED`. COMBO: có ≥1 thành phần; mỗi thành phần là size đang dùng của món DRINK/FOOD đang `ACTIVE`. |
| BR-11 | **Vòng đời món.** `DRAFT → ACTIVE` (phải đạt readiness) `→ INACTIVE → ACTIVE` (kiểm tra lại readiness). Chỉ xóa được món `DRAFT` chưa có giá đã duyệt, chưa có công thức đã duyệt và chưa nằm trong combo nào. Ngừng bán một món là thành phần combo thì các combo đó hết bán (BR-09), trạng thái combo không đổi. |
| BR-12 | **Quy trình bảng giá.** `DRAFT` (sửa, xóa được) `→ PENDING_APPROVAL` (gửi duyệt; có ≥1 dòng, đối tượng hợp lệ) `→ APPROVED` hoặc `REJECTED` (từ chối phải có ghi chú). `PENDING_APPROVAL → DRAFT` khi rút lại. Lúc duyệt, `effectiveFrom = max(effectiveFrom, now)`. Bảng `APPROVED` và `REJECTED` không sửa được; bảng bị từ chối có thể sao chép thành bản nháp mới. |
| BR-13 | **Quy trình công thức.** Giống bảng giá, thêm trạng thái `SUPERSEDED`. `versionNo` = số lớn nhất của cùng đối tượng + 1, gán lúc tạo. Duyệt thì đặt `approvedAt` và trong cùng giao dịch chuyển bản `APPROVED` trước đó sang `SUPERSEDED`. Công thức có ≥1 dòng, số lượng > 0 (tính theo đơn vị gốc của nguyên liệu), nguyên liệu đang dùng, không trùng. Công thức của size và topping tính cho 1 phần (`yieldQuantity = 1`). Công thức bán thành phẩm (`INVENTORY_ITEM`) tạo ra nguyên liệu loại `PREPARED`, `yieldQuantity` theo đơn vị gốc của nó. `scaleBy` chỉ dùng trên công thức của size và chỉ cho nhóm mà món có. |
| BR-14 | **Tính định lượng.** Với một dòng số lượng `n`: mỗi dòng của công thức size đang áp dụng tính `quantity × hệ số × n`; hệ số = `recipeFactor` của giá trị đường/đá được chọn khi `scaleBy = SUGAR_LEVEL/ICE_LEVEL` (không chọn thì 1), còn lại là 1. Cộng thêm công thức của từng topping với số phần `q`: các dòng × `q × n`. Combo được tách thành các thành phần, dùng lựa chọn đường/đá của combo. Kết quả cộng dồn theo nguyên liệu, làm tròn 3 chữ số thập phân, bỏ các dòng bằng 0. |
| BR-15 | **Tách người duyệt.** Khi `CATALOG_REQUIRE_SEPARATE_APPROVER=true`, người duyệt bảng giá hoặc công thức phải khác người tạo. Doanh nghiệp hiện chỉ có **một chủ kiêm ADMIN duy nhất**, nên cờ này để `false`: "duyệt" mang nghĩa *xác nhận + chốt thời điểm hiệu lực + ghi vết*, không phải kiểm soát hai người. Thao tác **Áp dụng** (`DRAFT → APPROVED` một bước) dùng cho trường hợp này. |
| BR-20 | **Bảo vệ món đang bán.** Size mới của món `ACTIVE` được tạo ở trạng thái ngừng dùng; bật size phải đạt readiness. Không tắt được nhóm tùy chọn đang bắt buộc, hoặc giá trị đang là mặc định của nhóm bắt buộc, của món `ACTIVE`. Readiness yêu cầu giá trị mặc định đang dùng. Đổi `recipeFactor` (làm đổi định lượng mà không tạo phiên bản công thức) ghi audit `CATALOG_OPTION_FACTOR_CHANGED`. |
| BR-16 | **Khóa món.** Đối tượng khóa là đúng một trong: món, món + size, giá trị tùy chọn. Mỗi (chi nhánh, đối tượng) có tối đa một khóa đang hiệu lực. Bắt buộc có `reason`; bắt buộc có `note` khi `reason = OTHER`. Mở khóa ghi lại người và thời điểm; không bao giờ xóa bản ghi khóa. |
| BR-17 | **Khóa lạc quan.** Sửa món, bảng giá nháp và công thức nháp phải gửi kèm `lockVersion`; lệch thì trả `409 CA_VERSION_CONFLICT`. |
| BR-18 | **Nhật ký.** Các thao tác sau ghi một dòng `audit_logs` trong cùng giao dịch: duyệt/từ chối bảng giá, duyệt/từ chối công thức, mở bán/ngừng bán món, khóa/mở khóa. `reason` = ghi chú duyệt, lý do ngừng bán, hoặc tên thao tác. |
| BR-19 | **Ảnh món.** Chỉ JPEG/PNG/WebP, tối đa theo `R2_MAX_IMAGE_BYTES` (mặc định 5 MiB). Upload thành công và cập nhật món thành công thì mới xóa ảnh cũ trên R2. Khi R2 tắt, endpoint upload trả `503 CA_IMAGE_STORAGE_DISABLED`. |

## 5. Use case

| Mã | Use case | Tác nhân | Luồng chính | Luồng phụ / ngoại lệ | Quy tắc |
|---|---|---|---|---|---|
| CA-UC-01 | Thêm món | ADMIN | Nhập thông tin, size, cấu hình tùy chọn, giá và công thức ban đầu (không bắt buộc) → server tạo món `DRAFT`, size, một bảng giá `DRAFT` và các công thức `DRAFT` trong một giao dịch | Trùng mã → 409; size hoặc cấu hình tùy chọn sai → 422 | BR-01–05 |
| CA-UC-02 | Duyệt giá và công thức ban đầu | ADMIN (người duyệt) | Gửi duyệt bảng giá và công thức → người duyệt chấp nhận; hoặc **Áp dụng** thẳng từ nháp khi chỉ có một ADMIN | Tự duyệt bị chặn (BR-15); từ chối kèm ghi chú | BR-12, BR-13 |
| CA-UC-03 | Mở bán món | ADMIN | Xem readiness → mở bán | Thiếu điều kiện → 409 `CA_PRODUCT_NOT_READY` kèm danh sách | BR-10 |
| CA-UC-04 | Đổi giá | ADMIN | Tạo bảng giá nháp (có thể sao chép giá hiện tại), sửa, đặt `effectiveFrom`, gửi duyệt → người duyệt chấp nhận | Ngày hiệu lực trong tương lai: giá cũ vẫn áp dụng tới lúc đó | BR-07, BR-12 |
| CA-UC-05 | Phiên bản công thức mới | ADMIN | Tạo nháp từ bản đang áp dụng, sửa, gửi duyệt → duyệt → bản cũ chuyển `SUPERSEDED` | Từ chối kèm ghi chú | BR-13 |
| CA-UC-06 | Khóa món ở chi nhánh | BRANCH_MANAGER, ADMIN | Chọn món / size / topping, lý do → khóa; menu và báo giá cập nhật ngay | Đã khóa → 409; chi nhánh ngoài phạm vi của quản lý → 403 | BR-16 |
| CA-UC-07 | Xem menu chi nhánh | Khách (không đăng nhập), POS_STAFF | Chọn chi nhánh → đọc menu kèm giá và tình trạng còn/hết | Chi nhánh ngừng hoạt động → 404 | BR-07, BR-09 |
| CA-UC-08 | Tùy chỉnh món và lấy báo giá | Khách, POS_STAFF | Chọn size, tùy chọn, số lượng → nhận đơn giá, thành tiền, các mặc định đã áp | Tùy chọn sai/đang khóa hoặc giá đã đổi → đánh dấu trên dòng | BR-06, BR-08, BR-09 |
| CA-UC-09 | Xem định lượng pha chế | POS_STAFF (KDS), INVENTORY_STAFF | Gửi các dòng → nhận lượng từng nguyên liệu và các bước pha | Thiếu công thức đã duyệt → lỗi trên dòng | BR-14 |
| CA-UC-10 | Đổi ảnh món | ADMIN | Upload ảnh → server lưu R2, cập nhật món, xóa ảnh cũ | Sai định dạng/quá dung lượng → 422; R2 tắt → 503 | BR-19 |

## 6. Phân quyền

Tên quyền mở rộng [permissions.ts](../../../src/modules/auth-users/domain/permissions.ts).

| Quyền | Vai trò | Dùng cho |
|---|---|---|
| (công khai) | mọi người | `GET /catalog/menu`, `GET /catalog/menu/products/{id}`, `POST /catalog/price-quotes` (giới hạn tần suất theo IP) |
| `catalog.read` (mới) | ADMIN, BRANCH_MANAGER, POS_STAFF, INVENTORY_STAFF | các endpoint danh sách/chi tiết, xem giá và công thức |
| `catalog.manage` (đã có) | ADMIN | tạo/sửa danh mục, món, size, tùy chọn, combo, ảnh, bản nháp, gửi duyệt, rút lại |
| `catalog.approve` (mới) | ADMIN | duyệt/từ chối bảng giá và công thức, mở bán/ngừng bán món |
| `catalog.branchAvailability` (đã có) | ADMIN (mọi chi nhánh), BRANCH_MANAGER (chi nhánh được giao, kiểm tra bằng `assertBranchPermission`) | khóa món |
| `orders.kitchen` hoặc `inventory.read` (đã có) | theo `permissions.ts` | `POST /catalog/requirements` |

Các route ghi dữ liệu của nhân viên dùng cùng lớp bảo vệ như route auth: access token dạng Bearer, `Origin` nằm trong danh sách cho phép, và header `X-Requested-With: MilktyWay`.
