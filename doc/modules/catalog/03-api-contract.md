# Catalog (CA) — Hợp đồng API

Thuộc [đặc tả Catalog](README.md). Đường dẫn gốc `/api/v1`. Mọi route CA dùng tiền tố `/catalog`. Tham số đường dẫn là UUID. Request và response theo quy ước chung ở [02-coding-conventions](../../backend-standards/02-coding-conventions.md).

## 1. Quy ước

- Thành công: `{ "data": … }`; danh sách thêm `"meta": { "page", "pageSize", "total" }`.
- Lỗi: `{ "error": { "code", "message", "details"?, "requestId" } }`. `message` là câu tiếng Việt cho người dùng; FE xử lý theo `code`.
- Field tiền kết thúc bằng `Vnd` và là số nguyên. Lượng nguyên liệu là chuỗi số thập phân tối đa 3 chữ số (ví dụ `"112.500"`) để tránh sai số số thực.
- Route của nhân viên cần `Authorization: Bearer <accessToken>`. Route ghi dữ liệu của nhân viên cần thêm `Origin` hợp lệ và `X-Requested-With: MilktyWay`.
- Sửa món, bảng giá nháp và công thức nháp phải gửi `lockVersion`; response trả về `lockVersion` mới.
- Route công khai (`/catalog/menu…`, `/catalog/price-quotes`) không cần token và bị giới hạn tần suất theo IP.
- `422 VALIDATION_ERROR` kèm `details: [{ "path": "variants.0.sizeCode", "code": "invalid_value" }]` (tối đa 20 phần tử) để FE tô đỏ đúng field.
- Route đọc của nhân viên (GET và `POST /catalog/requirements`) chỉ cần Bearer token; route ghi cần thêm `Origin` + `X-Requested-With`.

## 2. Danh sách endpoint

| # | Method | Đường dẫn | Quyền | Mục đích |
|---|---|---|---|---|
| **Công khai** | | | | |
| P1 | GET | `/catalog/menu?branchId=` | công khai | Toàn bộ menu của một chi nhánh kèm giá và tình trạng còn/hết |
| P2 | GET | `/catalog/menu/products/{productId}?branchId=` | công khai | Một món trong menu |
| P3 | POST | `/catalog/price-quotes` | công khai | Kiểm tra và tính giá các dòng giỏ hàng/POS |
| **Danh mục** | | | | |
| C1 | GET | `/catalog/categories?isActive=` | `catalog.read` | Danh sách danh mục |
| C2 | POST | `/catalog/categories` | `catalog.manage` | Thêm |
| C3 | PATCH | `/catalog/categories/{categoryId}` | `catalog.manage` | Sửa name, description, sortOrder, isActive |
| **Món** | | | | |
| R1 | GET | `/catalog/products?q=&categoryId=&type=&status=&page=&pageSize=&sort=` | `catalog.read` | Danh sách quản trị; `sort` ∈ `sortOrder`, `code`, `name`, `updatedAt`, `createdAt` (hai khóa ngày xếp mới nhất trước). Mỗi món có `createdAt` và `updatedAt` |
| R2 | GET | `/catalog/products/{productId}` | `catalog.read` | Chi tiết quản trị: size, tùy chọn, combo, giá hiện tại, trạng thái công thức, readiness |
| R3 | POST | `/catalog/products` | `catalog.manage` | Tạo món `DRAFT`, có thể kèm bảng giá và công thức ban đầu |
| R4 | PATCH | `/catalog/products/{productId}` | `catalog.manage` | Sửa thông tin |
| R5 | DELETE | `/catalog/products/{productId}` | `catalog.manage` | Xóa món `DRAFT` chưa được dùng |
| R6 | GET | `/catalog/products/{productId}/readiness` | `catalog.read` | Danh sách điều kiện mở bán (BR-10) |
| R7 | POST | `/catalog/products/{productId}/activate` | `catalog.approve` | `DRAFT/INACTIVE → ACTIVE` |
| R8 | POST | `/catalog/products/{productId}/deactivate` | `catalog.approve` | `ACTIVE → INACTIVE` |
| R9 | POST | `/catalog/products/{productId}/variants` | `catalog.manage` | Thêm size (chỉ DRINK) |
| R10 | PATCH | `/catalog/variants/{variantId}` | `catalog.manage` | displayName, sortOrder, isActive |
| R11 | PUT | `/catalog/products/{productId}/options` | `catalog.manage` | Thay toàn bộ cấu hình tùy chọn |
| R12 | PUT | `/catalog/products/{productId}/combo-items` | `catalog.manage` | Thay toàn bộ thành phần combo |
| R13 | PUT | `/catalog/products/{productId}/image` | `catalog.manage` | Upload/thay ảnh món (R2) |
| R14 | DELETE | `/catalog/products/{productId}/image` | `catalog.manage` | Xóa ảnh món |
| **Nhóm tùy chọn** | | | | |
| G1 | GET | `/catalog/option-groups` | `catalog.read` | Nhóm kèm giá trị |
| G2 | POST | `/catalog/option-groups` | `catalog.manage` | Thêm nhóm |
| G3 | PATCH | `/catalog/option-groups/{optionGroupId}` | `catalog.manage` | name, sortOrder, isActive |
| G4 | POST | `/catalog/option-groups/{optionGroupId}/values` | `catalog.manage` | Thêm giá trị |
| G5 | PATCH | `/catalog/option-values/{optionValueId}` | `catalog.manage` | name, recipeFactor, sortOrder, isActive. Đổi `recipeFactor` ghi audit `CATALOG_OPTION_FACTOR_CHANGED` |
| **Giá** | | | | |
| L1 | GET | `/catalog/price-lists?status=&page=&pageSize=` | `catalog.read` | Danh sách bảng giá |
| L2 | GET | `/catalog/price-lists/{priceListId}` | `catalog.read` | Chi tiết kèm các dòng |
| L3 | POST | `/catalog/price-lists` | `catalog.manage` | Tạo nháp (có thể sao chép giá hiện tại) |
| L4 | PATCH | `/catalog/price-lists/{priceListId}` | `catalog.manage` | Sửa nháp (gửi `items` thì thay toàn bộ dòng) |
| L5 | DELETE | `/catalog/price-lists/{priceListId}` | `catalog.manage` | Xóa nháp |
| L6 | POST | `/catalog/price-lists/{priceListId}/submit` | `catalog.manage` | `DRAFT → PENDING_APPROVAL` |
| L7 | POST | `/catalog/price-lists/{priceListId}/withdraw` | `catalog.manage` | `PENDING_APPROVAL → DRAFT` |
| L8 | POST | `/catalog/price-lists/{priceListId}/approve` | `catalog.approve` | `→ APPROVED` |
| L9 | POST | `/catalog/price-lists/{priceListId}/reject` | `catalog.approve` | `→ REJECTED` |
| L11 | POST | `/catalog/price-lists/{priceListId}/apply` | `catalog.manage` + `catalog.approve` | Áp dụng: `DRAFT → APPROVED` trong một bước (gửi duyệt + duyệt) |
| L10 | GET | `/catalog/prices?productId=&at=` | `catalog.read` | Giá hiệu lực của một món (size và tùy chọn) tại một thời điểm |
| **Công thức** | | | | |
| E1 | GET | `/catalog/recipes?targetType=&productId=&optionValueId=&outputItemId=&status=&page=&pageSize=` | `catalog.read` | Danh sách, kèm `estimatedCostVnd` (M05) |
| E2 | GET | `/catalog/recipes/{recipeId}` | `catalog.read` | Chi tiết kèm dòng nguyên liệu, các bước và `cost` giá vốn ước tính (M05) |
| E3 | POST | `/catalog/recipes` | `catalog.manage` | Tạo nháp (mới, hoặc từ một phiên bản có sẵn) |
| E4 | PATCH | `/catalog/recipes/{recipeId}` | `catalog.manage` | Sửa nháp |
| E5 | DELETE | `/catalog/recipes/{recipeId}` | `catalog.manage` | Xóa nháp hoặc bản bị từ chối |
| E6 | POST | `/catalog/recipes/{recipeId}/submit` | `catalog.manage` | `DRAFT → PENDING_APPROVAL` |
| E7 | POST | `/catalog/recipes/{recipeId}/withdraw` | `catalog.manage` | `PENDING_APPROVAL → DRAFT` |
| E8 | POST | `/catalog/recipes/{recipeId}/approve` | `catalog.approve` | `→ APPROVED`, bản trước → `SUPERSEDED` |
| E9 | POST | `/catalog/recipes/{recipeId}/reject` | `catalog.approve` | `→ REJECTED` |
| E11 | POST | `/catalog/recipes/{recipeId}/apply` | `catalog.manage` + `catalog.approve` | Áp dụng: `DRAFT → APPROVED` trong một bước, bản trước → `SUPERSEDED` |
| E10 | POST | `/catalog/requirements` | `orders.kitchen` hoặc `inventory.read` | Định lượng nguyên liệu và các bước pha cho các dòng |
| **Khóa bán theo chi nhánh** | | | | |
| B1 | GET | `/catalog/branches/{branchId}/menu-locks?active=` | `catalog.branchAvailability` | Danh sách khóa của chi nhánh |
| B2 | POST | `/catalog/branches/{branchId}/menu-locks` | `catalog.branchAvailability` | Tạo khóa |
| B3 | POST | `/catalog/menu-locks/{lockId}/release` | `catalog.branchAvailability` | Mở khóa |

## 3. Endpoint công khai

### P1 `GET /catalog/menu?branchId={uuid}`

Chỉ trả món `ACTIVE` thuộc danh mục đang dùng. Món không bán được vẫn có trong danh sách với `isAvailable: false` để FE hiện "Tạm hết". Header `Cache-Control: private, max-age=15`.

```json
{
  "data": {
    "branch": { "id": "6b1e…", "code": "CN01", "name": "Bến Nghé", "isActive": true, "acceptsOnline": true },
    "generatedAt": "2026-11-29T03:00:00.000Z",
    "categories": [
      { "id": "c1…", "code": "milk-tea", "name": "Trà sữa", "sortOrder": 1 }
    ],
    "optionGroups": [
      { "id": "g1…", "code": "SUGAR", "name": "Lượng đường", "kind": "SUGAR_LEVEL", "selectionMode": "SINGLE", "sortOrder": 1,
        "values": [ { "id": "v50…", "code": "50", "name": "50%", "sortOrder": 3 } ] },
      { "id": "g3…", "code": "TOPPING", "name": "Topping", "kind": "TOPPING", "selectionMode": "MULTIPLE", "sortOrder": 3,
        "values": [ { "id": "vbp…", "code": "BLACK_PEARL", "name": "Trân châu đen", "sortOrder": 1 } ] }
    ],
    "products": [
      {
        "id": "p1…", "code": "TS01", "name": "Trà sữa trân châu", "description": "Trà đậm vị…",
        "type": "DRINK", "categoryId": "c1…", "imageUrl": "https://…",
        "tags": ["BEST_SELLER"], "isFeatured": true, "featuredRank": 1, "sortOrder": 1,
        "isAvailable": true, "unavailableReason": null, "priceFromVnd": 39000,
        "variants": [
          { "id": "pv1…", "sku": "TS01-M", "sizeCode": "M", "displayName": "Size M", "priceVnd": 39000, "isAvailable": true },
          { "id": "pv2…", "sku": "TS01-L", "sizeCode": "L", "displayName": "Size L", "priceVnd": 45000, "isAvailable": true }
        ],
        "optionGroups": [
          { "optionGroupId": "g1…", "code": "SUGAR", "isRequired": true, "minSelect": 1, "maxSelect": 1, "maxQuantityPerValue": 1,
            "values": [ { "optionValueId": "v50…", "code": "50", "isDefault": true, "priceVnd": 0, "isAvailable": true } ] },
          { "optionGroupId": "g3…", "code": "TOPPING", "isRequired": false, "minSelect": 0, "maxSelect": null, "maxQuantityPerValue": 1,
            "values": [ { "optionValueId": "vbp…", "code": "BLACK_PEARL", "isDefault": false, "priceVnd": 5000, "isAvailable": false } ] }
        ],
        "comboItems": []
      },
      {
        "id": "p101…", "code": "CB01", "name": "Combo đôi · 2 trà sữa M", "type": "COMBO",
        "isAvailable": false, "unavailableReason": "COMPONENT_UNAVAILABLE", "priceFromVnd": 69000,
        "variants": [ { "id": "pv101…", "sku": "CB01-ONE", "sizeCode": "ONE", "displayName": "Combo", "priceVnd": 69000, "isAvailable": false } ],
        "comboItems": [ { "variantId": "pv1…", "sku": "TS01-M", "productName": "Trà sữa trân châu", "quantity": 2 } ]
      }
    ]
  }
}
```

- `priceFromVnd` = giá thấp nhất trong các size còn bán (giá in trên thẻ món, dùng để sắp xếp tăng/giảm); `null` nếu chưa size nào có giá.
- `unavailableReason` ∈ `LOCKED`, `VARIANTS_UNAVAILABLE`, `COMPONENT_UNAVAILABLE`, `PRICE_MISSING`. Lý do khóa chi tiết (ví dụ `OUT_OF_STOCK`) chỉ nhân viên xem được (B1).
- Chỉ liệt kê các giá trị tùy chọn được bật cho món; `priceVnd` là giá hiệu lực áp cho riêng món đó.
- `branch.acceptsOnline` lấy từ module branch để Customer FE biết chi nhánh có nhận đơn online không.
- Lỗi: `404 CA_BRANCH_NOT_FOUND` (chi nhánh không tồn tại hoặc ngừng hoạt động), `422 VALIDATION_ERROR`.

### P2 `GET /catalog/menu/products/{productId}?branchId=`

Trả một phần tử của `products` ở P1, cùng cấu trúc. `404 RESOURCE_NOT_FOUND` nếu món không ở trạng thái `ACTIVE`.

### P3 `POST /catalog/price-quotes`

Request:

```json
{
  "branchId": "6b1e…",
  "lines": [
    {
      "variantId": "pv2…",
      "quantity": 2,
      "options": [
        { "optionValueId": "vbp…", "quantity": 1 },
        { "optionValueId": "vpud…" }
      ],
      "clientUnitPriceVnd": 57000
    }
  ]
}
```

- `lines`: 1–50 dòng; `quantity` số nguyên 1–999; `options[].quantity` mặc định 1; `clientUnitPriceVnd` không bắt buộc.

Response `200` (payload đúng định dạng thì luôn trả 200; vấn đề được báo theo từng dòng):

```json
{
  "data": {
    "branchId": "6b1e…",
    "pricedAt": "2026-11-29T03:00:00.000Z",
    "isValid": true,
    "subtotalVnd": 114000,
    "lines": [
      {
        "index": 0,
        "status": "OK",
        "errors": [],
        "snapshot": {
          "productId": "p1…", "productCode": "TS01", "productName": "Trà sữa trân châu", "productType": "DRINK",
          "variantId": "pv2…", "sku": "TS01-L", "sizeCode": "L",
          "options": [
            { "optionGroupCode": "SUGAR", "optionValueId": "v50…", "code": "50", "name": "50%", "quantity": 1, "unitPriceVnd": 0, "isDefaultApplied": true },
            { "optionGroupCode": "ICE", "optionValueId": "vnor…", "code": "NORMAL", "name": "Vừa đá", "quantity": 1, "unitPriceVnd": 0, "isDefaultApplied": true },
            { "optionGroupCode": "TOPPING", "optionValueId": "vbp…", "code": "BLACK_PEARL", "name": "Trân châu đen", "quantity": 1, "unitPriceVnd": 5000, "isDefaultApplied": false },
            { "optionGroupCode": "TOPPING", "optionValueId": "vpud…", "code": "EGG_PUDDING", "name": "Pudding trứng", "quantity": 1, "unitPriceVnd": 7000, "isDefaultApplied": false }
          ],
          "comboItems": [],
          "basePriceVnd": 45000,
          "unitPriceVnd": 57000
        },
        "quantity": 2,
        "lineTotalVnd": 114000,
        "priceChanged": false
      }
    ]
  }
}
```

- Dòng có vấn đề: `status: "INVALID"`, `errors: [{ "code", "message", "optionValueId"? }]`, `lineTotalVnd: null` nếu không tính được giá. `isValid` = false nếu có dòng không hợp lệ; `subtotalVnd` chỉ cộng các dòng hợp lệ.
- `priceChanged` = true khi có `clientUnitPriceVnd` mà khác `unitPriceVnd`; dòng vẫn `OK` nhưng `errors` có `CA_PRICE_CHANGED` để FE hiện giá mới.
- Mã lỗi theo dòng: `CA_QUANTITY_INVALID`, `CA_VARIANT_NOT_FOUND`, `CA_PRODUCT_UNAVAILABLE`, `CA_VARIANT_UNAVAILABLE`, `CA_OPTION_NOT_ALLOWED`, `CA_OPTION_UNAVAILABLE`, `CA_OPTION_REQUIRED`, `CA_OPTION_LIMIT_EXCEEDED`, `CA_PRICE_NOT_FOUND`, `CA_PRICE_CHANGED`.
- Lỗi cấp request: `404 CA_BRANCH_NOT_FOUND`, `422 VALIDATION_ERROR`.

Object `snapshot` chính là **hợp đồng snapshot dòng đơn** (quyết định D-B7). Module order lưu nguyên object này cùng `quantity` và `lineTotalVnd`, kèm ID các công thức đã dùng (lấy qua port nội bộ, §8).

## 4. Món

### R3 `POST /catalog/products`

```json
{
  "code": "TS07",
  "name": "Trà sữa hạnh nhân",
  "description": "",
  "type": "DRINK",
  "categoryId": "c1…",
  "tags": ["NEW"],
  "isFeatured": false,
  "featuredRank": null,
  "sortOrder": 7,
  "variants": [ { "sizeCode": "M", "displayName": "Size M" }, { "sizeCode": "L" } ],
  "optionGroups": [
    { "optionGroupId": "g1…", "isRequired": true, "minSelect": 1, "maxSelect": 1, "maxQuantityPerValue": 1, "sortOrder": 1,
      "values": [ { "optionValueId": "v0…" }, { "optionValueId": "v50…", "isDefault": true } ] },
    { "optionGroupId": "g3…", "isRequired": false, "minSelect": 0, "maxSelect": null, "maxQuantityPerValue": 1, "sortOrder": 3,
      "values": [ { "optionValueId": "vbp…" } ] }
  ],
  "comboItems": [],
  "initialPrices": {
    "effectiveFrom": "2026-12-01T00:00:00+07:00",
    "variants": [ { "sizeCode": "M", "priceVnd": 42000 }, { "sizeCode": "L", "priceVnd": 48000 } ],
    "optionOverrides": [ { "optionValueId": "vbp…", "priceVnd": 6000 } ]
  },
  "initialRecipes": [
    { "sizeCode": "M", "changeReason": "Công thức ban đầu",
      "items": [ { "inventoryItemId": "i1…", "quantity": "150", "scaleBy": "NONE", "note": "Nền trà" } ],
      "steps": [ "Đong cốt trà theo định mức." ] }
  ]
}
```

- `displayName` mặc định "Size M" / "Size L" / "Combo" / tên món nếu là FOOD.
- `initialPrices` tạo một bảng giá `DRAFT` tên "Giá khởi tạo {code}"; `initialRecipes` tạo mỗi phần tử một công thức `DRAFT`. Cả hai không bắt buộc và chạy cùng giao dịch với việc tạo món.
- Ảnh upload riêng qua R13 sau khi tạo món.
- Response `201`: chi tiết R2, thêm `"createdPriceListId"` và `"createdRecipeIds"`.
- Lỗi: `409 CA_PRODUCT_CODE_TAKEN`, `422 CA_INVALID_SIZE_SET` (BR-02), `422 CA_OPTION_CONFIG_INVALID` (BR-04/05, `details` chỉ ra nhóm bị sai), `422 CA_COMBO_INVALID`, `404 RESOURCE_NOT_FOUND` (không tìm thấy danh mục/tùy chọn/nguyên liệu).

### R2 `GET /catalog/products/{productId}` (chi tiết quản trị)

So với cấu trúc món ở P1, thêm: `status`, `lockVersion`, `imageKey`, `createdAt`, `updatedAt`; mỗi size thêm `isActive`, `currentPriceVnd`, `pendingPriceVnd` (giá ở bảng nháp/chờ duyệt mới nhất, nếu có), `approvedRecipe { id, code, versionNo }`; mỗi giá trị tùy chọn thêm `currentPriceVnd`, `hasOverride`, `approvedRecipe`; và `readiness` (R6).

### R4 `PATCH /catalog/products/{productId}`

Body: một hoặc nhiều field `name`, `description`, `categoryId`, `tags`, `isFeatured`, `featuredRank`, `sortOrder`, và bắt buộc `lockVersion`. Không đổi được `code`, `type`; ảnh đổi qua R13/R14. Lỗi: `409 CA_VERSION_CONFLICT`.

### R6 `GET /catalog/products/{productId}/readiness`

```json
{
  "data": {
    "isReady": false,
    "problems": [
      { "code": "VARIANT_PRICE_MISSING", "variantId": "pv2…", "sku": "TS07-L" },
      { "code": "VARIANT_RECIPE_MISSING", "variantId": "pv2…", "sku": "TS07-L" }
    ]
  }
}
```

Mã vấn đề: `CATEGORY_INACTIVE`, `NO_ACTIVE_VARIANT`, `VARIANT_PRICE_MISSING`, `VARIANT_RECIPE_MISSING`, `OPTION_DEFAULT_MISSING`, `OPTION_PRICE_MISSING`, `OPTION_RECIPE_MISSING`, `COMBO_EMPTY`, `COMBO_COMPONENT_INVALID`.

### R7 / R8 mở bán và ngừng bán

Mở bán: body `{ "lockVersion": 3 }`. Ngừng bán: `{ "lockVersion": 3, "reason": "Ngừng kinh doanh món" }`. Mở bán khi chưa đủ điều kiện trả `409 CA_PRODUCT_NOT_READY`, `details` chứa danh sách vấn đề như R6. Chuyển trạng thái không hợp lệ trả `409 CA_INVALID_STATE`.

### R9 / R10 size

R9 body `{ "sizeCode": "L", "displayName": "Size L", "sortOrder": 2 }`; trả `422 CA_INVALID_SIZE_SET` nếu món không phải DRINK hoặc trùng size. R10: ngừng dùng size cuối cùng của món `ACTIVE` trả `409 CA_INVALID_STATE`.

Với món đang `ACTIVE`: size mới thêm ở R9 được tạo ở trạng thái **ngừng dùng** (`isActive: false`) vì chưa có giá và công thức. Bật size (R10 `isActive: true`) phải đạt readiness của cả món, nếu không trả `409 CA_PRODUCT_NOT_READY` kèm `details.problems`. Nhờ vậy duyệt giá cho size mới không làm size đó bán được khi chưa có công thức.

### R11 `PUT /catalog/products/{productId}/options`

Body `{ "lockVersion": 3, "optionGroups": [ …cùng cấu trúc với R3… ] }`. Thay toàn bộ cấu hình. Với món `ACTIVE`, kết quả vẫn phải đạt readiness, nếu không trả `409 CA_PRODUCT_NOT_READY`.

### R12 `PUT /catalog/products/{productId}/combo-items`

Body `{ "lockVersion": 3, "items": [ { "componentVariantId": "pv1…", "quantity": 2 } ] }`. Chỉ dùng cho COMBO; thành phần phải là size của món DRINK/FOOD (`422 CA_COMBO_INVALID`).

### R13 `PUT /catalog/products/{productId}/image`

Body là **nội dung nhị phân của ảnh**, header `Content-Type: image/jpeg | image/png | image/webp` (không dùng multipart để BE không cần thêm thư viện; FE gọi `fetch(url, { method: "PUT", body: file, headers: { "Content-Type": file.type, … } })`). Tối đa `R2_MAX_IMAGE_BYTES`. Server upload qua `ImageStorage`, cập nhật `imageKey`/`imageUrl`, rồi xóa ảnh cũ (BR-19). Response `200`: `{ "imageUrl": "https://…", "lockVersion": 4 }`.

Lỗi: `422 CA_IMAGE_INVALID` (sai định dạng, nội dung không phải ảnh, quá dung lượng), `413 PAYLOAD_TOO_LARGE` (body vượt xa giới hạn), `503 CA_IMAGE_STORAGE_DISABLED` (R2 đang tắt), `502 MEDIA_UPLOAD_FAILED` (lỗi phía R2).

### R14 `DELETE /catalog/products/{productId}/image`

Xóa ảnh trên R2 và đặt `imageKey`/`imageUrl` về null. Response `204`.

## 5. Bảng giá

### L3 `POST /catalog/price-lists`

```json
{
  "name": "Tăng giá trà sữa tháng 12",
  "effectiveFrom": "2026-12-15T00:00:00+07:00",
  "note": "",
  "copyFromCurrent": false,
  "items": [
    { "variantId": "pv1…", "priceVnd": 41000 },
    { "optionValueId": "vbp…", "priceVnd": 6000 },
    { "optionValueId": "vbp…", "productId": "p3…", "priceVnd": 7000 }
  ]
}
```

- `copyFromCurrent: true` điền sẵn vào bản nháp mọi dòng giá đang hiệu lực; `copyFromPriceListId` sao chép các dòng của một bảng khác (ví dụ bảng bị từ chối, BR-12). `items` gửi kèm sẽ ghi đè hoặc bổ sung theo đối tượng.
- MVP từ chối `branchId` và `channel`: `422 CA_PRICE_SCOPE_NOT_SUPPORTED`.
- Lỗi dòng giá: `422 CA_PRICE_TARGET_INVALID` (có cả hai hoặc không có variant/option, có product mà không có option, dòng cho giá trị đường/đá, trùng đối tượng).
- Response `201`: `{ id, code, name, effectiveFrom, status, note, createdById, lockVersion, items: [{ id, variantId, sku, optionValueId, optionCode, productId, priceVnd, currentPriceVnd }] }`.

### L6–L9 chuyển trạng thái

| Thao tác | Body | Lỗi |
|---|---|---|
| submit | `{ "lockVersion": 1 }` | `409 CA_INVALID_STATE`, `422 CA_PRICE_LIST_EMPTY` |
| withdraw | `{ "lockVersion": 2 }` | `409 CA_INVALID_STATE` |
| approve | `{ "note": "" }` | `409 CA_INVALID_STATE`, `403 CA_SELF_APPROVAL_FORBIDDEN` |
| reject | `{ "note": "Giá L chưa hợp lý" }` (bắt buộc) | `409 CA_INVALID_STATE`, `403 CA_SELF_APPROVAL_FORBIDDEN`, `422 VALIDATION_ERROR` |
| apply (L11) | `{ "lockVersion": 0, "note": "" }` | `409 CA_INVALID_STATE` (không còn là nháp), `409 CA_VERSION_CONFLICT`, `422 CA_PRICE_LIST_EMPTY`, `422 CA_PRICE_TARGET_INVALID`, `403 CA_SELF_APPROVAL_FORBIDDEN` (khi bật tách người duyệt) |

**Áp dụng (L11/E11)** dành cho mô hình một chủ kiêm ADMIN duy nhất: chạy đúng các kiểm tra của gửi duyệt và duyệt trong một giao dịch, ghi `submittedAt`, `reviewedBy/At`, `reviewNote` và một dòng audit như duyệt thường (thêm `details.direct = true`). Duyệt (L8/E8) và áp dụng đều kiểm tra lại các dòng ngay lúc duyệt.

Duyệt xong trả về bảng giá với `effectiveFrom` cuối cùng (BR-12).

### L10 `GET /catalog/prices?productId=&at=`

`at` mặc định là thời điểm hiện tại. Trả `{ productId, at, variants: [{ variantId, sku, priceVnd, priceListId }], options: [{ optionValueId, code, priceVnd, source: "OVERRIDE" | "DEFAULT", priceListId }] }`.

## 6. Công thức

### E3 `POST /catalog/recipes`

Tạo mới:

```json
{
  "targetType": "VARIANT",
  "variantId": "pv1…",
  "yieldQuantity": "1",
  "changeReason": "Giảm đường mặc định",
  "items": [
    { "inventoryItemId": "i-tea…", "quantity": "150", "scaleBy": "NONE", "note": "" },
    { "inventoryItemId": "i-syrup…", "quantity": "25", "scaleBy": "SUGAR_LEVEL", "note": "" }
  ],
  "steps": [ "Đong cốt trà theo định mức.", "Thêm đường và đá theo tùy chọn, lắc đều 10 giây." ]
}
```

Tạo từ phiên bản có sẵn: `{ "fromRecipeId": "r…", "changeReason": "…" }`, sao chép dòng và bước sang bản nháp mới với `versionNo` kế tiếp.

- `targetType = OPTION_VALUE` dùng `optionValueId` (công thức topping, 1 phần). `INVENTORY_ITEM` dùng `outputItemId` và `yieldQuantity` thật, ví dụ `"10000"` ml cốt trà.
- Lỗi: `422 CA_RECIPE_TARGET_INVALID`, `422 CA_RECIPE_INVALID` (không có dòng, số lượng ≤ 0, nguyên liệu trùng hoặc đã ngừng dùng, `scaleBy` không hợp lệ), `404 RESOURCE_NOT_FOUND`.
- Response `201`: `{ id, code, targetType, variantId, optionValueId, outputItemId, versionNo, yieldQuantity, status, changeReason, lockVersion, items: [{ id, inventoryItemId, itemCode, itemName, unitCode, quantity, scaleBy, note }], steps: [{ stepNo, instruction }] }`.

E4–E9 theo cùng quy tắc với bảng giá (`lockVersion`, `CA_INVALID_STATE`, `CA_SELF_APPROVAL_FORBIDDEN`). Duyệt và áp dụng (E11, body `{ "lockVersion": 0, "note": "" }`) đều trả `{ recipe, supersededRecipeId }`.

### E10 `POST /catalog/requirements`

Request: cùng cấu trúc `lines` như P3 (`branchId` không bắt buộc). Response:

```json
{
  "data": {
    "lines": [
      { "index": 0, "sku": "TS01-M", "quantity": 2, "recipeIds": ["r-ts01m…", "r-bp…"],
        "steps": ["Đong cốt trà theo định mức.", "…"],
        "items": [ { "inventoryItemId": "i-tea…", "code": "BTP-001", "name": "Cốt hồng trà", "unitCode": "ml", "quantity": "300.000" } ],
        "errors": [] }
    ],
    "totals": [ { "inventoryItemId": "i-tea…", "code": "BTP-001", "unitCode": "ml", "quantity": "300.000" } ]
  }
}
```

Lỗi theo dòng `CA_RECIPE_NOT_FOUND` khi size hoặc topping chưa có công thức đã duyệt.

## 7. Khóa bán theo chi nhánh

### B2 `POST /catalog/branches/{branchId}/menu-locks`

```json
{ "productId": "p1…", "variantId": null, "optionValueId": null, "reason": "OUT_OF_STOCK", "note": "Hết trân châu" }
```

Có đúng một trong `productId` (có thể kèm `variantId`) hoặc `optionValueId`. Lỗi: `409 CA_LOCK_ALREADY_ACTIVE`, `422 CA_LOCK_TARGET_INVALID`, `404 RESOURCE_NOT_FOUND`, `403 AUTH_FORBIDDEN` khi BRANCH_MANAGER thao tác chi nhánh ngoài phạm vi được giao (dùng `assertBranchPermission` có sẵn).

### B3 `POST /catalog/menu-locks/{lockId}/release`

Body `{ "note": "" }`. `409 CA_INVALID_STATE` nếu đã mở khóa.

### Một phần tử của B1

`{ id, branchId, target: { type: "PRODUCT" | "VARIANT" | "OPTION_VALUE", productId, productName, variantId, sku, optionValueId, optionName }, reason, note, lockedById, lockedAt, releasedById, releasedAt, releaseNote, isActive }`. CA không đọc bảng `users` của module auth; FE tra tên nhân viên qua API người dùng nếu cần.

## 8. Port nội bộ cho module khác

Module khác gọi CA trong cùng tiến trình qua `modules/catalog/index.ts`, không gọi HTTP:

```ts
export interface CatalogPricingPort {
  /** Kiểm tra và tính giá giống hệt P3. Module order gọi bên trong giao dịch của nó. */
  priceLines(input: { branchId: string; lines: QuoteLineInput[]; at: Date }): Promise<PricedLine[]>;
  /** BR-14; trả kèm ID công thức đã dùng để đơn hàng lưu lại. */
  computeRequirements(input: { lines: QuoteLineInput[] }): Promise<RequirementResult>;
}
```

## 9. Mã lỗi

| HTTP | Mã | Khi nào |
|---|---|---|
| 404 | `CA_BRANCH_NOT_FOUND` | Chi nhánh không tồn tại hoặc ngừng hoạt động (route công khai) |
| 404 | `RESOURCE_NOT_FOUND` | Tài nguyên khác không tồn tại hoặc ngoài phạm vi |
| 409 | `CA_CATEGORY_CODE_TAKEN` / `CA_PRODUCT_CODE_TAKEN` / `CA_OPTION_CODE_TAKEN` | Trùng mã |
| 409 | `CA_VERSION_CONFLICT` | `lockVersion` đã cũ |
| 409 | `CA_INVALID_STATE` | Không được chuyển từ trạng thái hiện tại |
| 409 | `CA_PRODUCT_NOT_READY` | Mở bán hoặc đổi cấu hình không đạt readiness (`details.problems`) |
| 409 | `CA_IN_USE` | Xóa món/size đang được tham chiếu |
| 409 | `CA_LOCK_ALREADY_ACTIVE` | Trùng khóa đang hiệu lực |
| 409 | `CA_OPTION_IN_USE` | Tắt nhóm đang là nhóm bắt buộc, hoặc giá trị đang là mặc định của nhóm bắt buộc, của món `ACTIVE` (`details.products` liệt kê mã món) |
| 409 | `CA_CONFLICT` / `CA_CONCURRENT_UPDATE` | Hai request ghi cùng lúc va chạm (ràng buộc duy nhất / giao dịch serializable); thử lại |
| 403 | `CA_SELF_APPROVAL_FORBIDDEN` | Người duyệt trùng người tạo (BR-15, bật bằng `CATALOG_REQUIRE_SEPARATE_APPROVER=true`) |
| 422 | `CA_INVALID_SIZE_SET` | BR-02 |
| 422 | `CA_OPTION_CONFIG_INVALID` | BR-04/05 |
| 422 | `CA_COMBO_INVALID` | Thành phần combo không hợp lệ |
| 422 | `CA_PRICE_SCOPE_NOT_SUPPORTED` | Gửi `branchId`/`channel` cho bảng giá trong MVP |
| 422 | `CA_PRICE_TARGET_INVALID` / `CA_PRICE_LIST_EMPTY` | Quy tắc dòng giá |
| 422 | `CA_RECIPE_TARGET_INVALID` / `CA_RECIPE_INVALID` | Quy tắc công thức |
| 422 | `CA_LOCK_TARGET_INVALID` | Quy tắc đối tượng khóa |
| 422 | `CA_IMAGE_INVALID` | Ảnh sai định dạng hoặc quá dung lượng |
| 422 | `VALIDATION_ERROR` | Sai schema (`details` liệt kê đường dẫn field) |
| 503 | `CA_IMAGE_STORAGE_DISABLED` | R2 chưa bật |
| — | mã lỗi theo dòng ở P3/E10 | Trả trong `lines[].errors`, không phải lỗi HTTP |
