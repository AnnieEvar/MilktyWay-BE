# CA — Người thao tác công thức (M03), mức ưu tiên (M05), thay nguyên liệu hàng loạt (RCP-01–03)

**Phiên bản:** 1.0 · 25/12/2026
**Nguồn:** `API_CAN_BE_BO_SUNG.md` của FE nội bộ, mục 3.4, M03 (phần Catalog) và M05. Màn liên quan: [RecipesPage.tsx](https://github.com/ELDucAnh/Milkty-Way-FrontEnd/blob/main/src/pages/production/RecipesPage.tsx), gồm đổi nhanh P1/P2/P3, "Thay nguyên liệu trong món này" và tab "Lịch sử thay thế".
**Không thuộc phạm vi:** quy đổi đơn vị tự động khi thay nguyên liệu; liệt kê mẻ đang sản xuất bị ảnh hưởng; giá vốn theo size và thời điểm định giá (M05 phần còn lại).

## 1. M03: tên người thao tác

- Mỗi công thức (danh sách và chi tiết) trả thêm `actors: { createdBy, submittedBy, reviewedBy }`, mỗi người là `{ id, fullName }`. FE không cần tải toàn bộ `/users` nữa.
- Id không khớp tài khoản nào (ví dụ id của dữ liệu seed) thì trả `fullName: null`, không gán tên giả.
- Thêm cột `submitted_by`: lưu người gửi duyệt, cũng là người bấm "áp dụng thẳng". Rút lại thì xóa giá trị này.

## 2. M05: mức ưu tiên

- `priority`: 1 = chủ lực (P1), 2 = thường (P2, mặc định), 3 = thấp (P3).
- `PATCH /catalog/recipes/:id` chỉ gửi `{ lockVersion, priority }` thì đổi được trên **mọi phiên bản còn hiệu lực** (nháp, chờ duyệt, đã duyệt, bị từ chối). Đây là thuộc tính vận hành, nên không tạo phiên bản mới và không phải duyệt lại.
- Gửi `priority` cùng các trường nội dung khác thì đi theo quy tắc sửa nháp như cũ.
- Tạo phiên bản mới từ phiên bản cũ thì giữ nguyên `priority`.

## 2b. M05: giá vốn ước tính

`GET /catalog/recipes/:id` trả thêm `cost`:

```json
{ "basis": "AVERAGE_PASS_LOT", "pricedAt": "2026-12-27T08:00:00.000Z",
  "totalVnd": 9480, "perYieldUnitVnd": 9480,
  "missingItems": [],
  "lines": [ { "inventoryItemId": "uuid", "itemCode": "TRA-DEN", "quantity": "0.150",
               "unitCostVnd": 42000, "costVnd": 6300 } ] }
```

- Giá lấy tại thời điểm gọi (`pricedAt`): bình quân gia quyền `unit_cost` của các lô `PASS` còn hàng của từng nguyên liệu. Lô `QUARANTINE` và lô đã hết không tính.
- Tính theo định lượng chuẩn (đường, đá 100%). Công thức `VARIANT` là một size, nên `totalVnd` là giá vốn của size đó. `perYieldUnitVnd = totalVnd / yieldQuantity`, dùng cho công thức cốt.
- Không bao giờ trả tổng thiếu: chỉ cần một nguyên liệu chưa có giá thì `totalVnd` và `perYieldUnitVnd` là `null`, nguyên liệu đó nằm trong `missingItems`, dòng của nó có `unitCostVnd` và `costVnd` là `null`.
- `GET /catalog/recipes` trả `estimatedCostVnd` (bằng `cost.totalVnd`) cho từng dòng. Lọc theo `productId` để xem giá vốn từng size của một món.

## 3. RCP: thay nguyên liệu hàng loạt

| Mã | Quy tắc |
|---|---|
| BR-S01 | **Xem trước không thay đổi gì.** Chỉ thay trên phiên bản `APPROVED`. Mỗi công thức được báo lỗi riêng: `NOT_APPROVED`, `NOT_IN_RECIPE`, `ALREADY_USES_TARGET`, `UNIT_MISMATCH` (đơn vị chuẩn khác nhau mà không nhập lượng mới), `INVALID_RESULT` (công thức sau khi thay không qua bước kiểm tra). |
| BR-S02 | `quantity` (tùy chọn) là lượng mới cho từng dòng được thay, theo đơn vị chuẩn của nguyên liệu mới. Không gửi thì giữ lượng của từng dòng. |
| BR-S03 | **Giá vốn của các dòng được thay** tính theo giá trung bình của các lô `PASS` còn tồn. Nguyên liệu chưa có giá thì trả `null`, **không quy về 0**. |
| BR-S04 | Bản xem trước có `previewId`, hiệu lực **30 phút**, và `applicable` = không công thức nào lỗi. |
| BR-S05 | **Áp dụng** theo `previewId`: mọi công thức trong bản xem trước được tạo phiên bản kế tiếp với nguyên liệu đã thay, và **gửi duyệt ngay** (`PENDING_APPROVAL`). Phiên bản đang dùng vẫn bán bình thường cho tới khi phiên bản mới được duyệt. Áp dụng theo kiểu tất cả hoặc không. |
| BR-S06 | Từ chối áp dụng khi: bản xem trước có lỗi (`422 CA_SUBSTITUTION_NOT_APPLICABLE`), hết hạn (`409 CA_SUBSTITUTION_EXPIRED`), đã áp dụng (`409 CA_SUBSTITUTION_APPLIED`), hoặc công thức đổi sau khi xem trước (`409 CA_SUBSTITUTION_STALE`, cần xem trước lại). |
| BR-S07 | `disposition` ghi cách xử lý mẻ đã làm: `SELL_THROUGH` (bán hết mẻ cũ) hoặc `DISCARD_REMAKE` (bỏ và làm lại). BE **không sửa lịch sử mẻ**, chỉ lưu lựa chọn này. |
| BR-S08 | Có ghi nhật ký `CATALOG_RECIPE_SUBSTITUTED`. Lịch sử (RCP-03) gồm các lần đã áp dụng mà công thức là bản nguồn hoặc là phiên bản mới, mới nhất trước. |

| Mã | Method | Đường dẫn | Quyền |
|---|---|---|---|
| RCP-01 | POST | `/catalog/recipes/substitutions/preview` | `catalog.manage`. Body `{ fromInventoryItemId, toInventoryItemId, quantity?, recipeIds[] (1–50) }` |
| RCP-02 | POST | `/catalog/recipes/substitutions` | `catalog.manage`. Body `{ previewId, reason, disposition }` |
| RCP-03 | GET | `/catalog/recipes/:recipeId/substitutions` | `catalog.read` |

Đối chiếu với kiểu `RecipeReplacementHistory` của FE:

| Trường FE | Trường BE |
|---|---|
| `date` | `appliedAt` |
| `actor` | `appliedBy.fullName` |
| `fromIngredientId` | `fromItem.id` |
| `toIngredientId` | `toItem.id` |
| `disposition` | `sell-through` ↔ `SELL_THROUGH`, `discard-remake` ↔ `DISCARD_REMAKE` |
| `note` | `reason` |

## 4. Dữ liệu

Migration `202612250002_recipe_priority_substitutions`:

- thêm cột `recipes.priority` (CHECK 1–3) và `recipes.submitted_by`;
- thêm bảng `recipe_substitutions`: kế hoạch dạng JSONB, mảng công thức nguồn và mảng công thức mới (đều có index GIN), CHECK trạng thái;
- REVOKE quyền của các role API.

## 5. Kiểm thử

`tests/integration/pos-drafts.integration.test.ts`:

- AT-DR-07: đổi ưu tiên không tạo phiên bản mới, trả tên người thao tác.
- AT-DR-08: xem trước báo lỗi theo từng công thức, không áp dụng được khi có lỗi.
- AT-DR-09: tạo phiên bản chờ duyệt, giữ lịch sử ở cả hai phiên bản.
- AT-DR-10: từ chối bản xem trước đã cũ.
