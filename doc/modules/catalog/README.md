# Module Catalog (CA) — Đặc tả

Trạng thái: **bản v1.3, đã triển khai đủ 50 endpoint** · 30/11/2026 · Phụ trách: nhóm BE
Thay thế phần CA trong các tài liệu cũ v0.1 ở [doc/](../../) (`00`–`04`), các tài liệu đó đã lỗi thời.

Đặc tả tuân theo chuẩn chung ở [doc/backend-standards](../../backend-standards/README.md): modular monolith; khóa UUID tách riêng mã nghiệp vụ; JSON camelCase; enum UPPER_SNAKE; phản hồi `{ data, meta }`; lỗi `{ error: { code, message, requestId } }`; thời gian ISO 8601 UTC; tiền là số nguyên VND; 4 vai trò nhân viên `ADMIN`, `BRANCH_MANAGER`, `POS_STAFF`, `INVENTORY_STAFF`.

Ngoại lệ có chủ đích: tài liệu viết bằng **tiếng Việt** (chuẩn chung đề xuất tiếng Anh). Tên định danh, enum, đường dẫn API, mã lỗi vẫn giữ tiếng Anh.

## 1. Danh sách tài liệu

| # | Tài liệu | Nội dung |
|---|---|---|
| 1 | [01-requirements.md](01-requirements.md) | Phạm vi, thuật ngữ, yêu cầu chức năng, quy tắc nghiệp vụ, use case, phân quyền |
| 2 | [02-data-model.md](02-data-model.md) | ERD, bảng, enum, ràng buộc, Prisma schema nháp, SQL bổ sung |
| 3 | [03-api-contract.md](03-api-contract.md) | Endpoint, request/response, mã lỗi |
| 4 | [04-seed-and-acceptance.md](04-seed-and-acceptance.md) | Dữ liệu seed, test nghiệm thu, việc FE phải sửa |
| 5 | [05-implementation-plan.md](05-implementation-plan.md) | Kế hoạch triển khai nhanh, trạng thái từng bước |
| 6 | [06-kiem-thu.md](06-kiem-thu.md) | Cách chạy test tự động, thử thủ công ([catalog.http](catalog.http)), kiểm tra cùng FE |
| 8 | [08-recipe-operations.md](08-recipe-operations.md) | Tên người thao tác (M03), mức ưu tiên (M05), thay nguyên liệu hàng loạt (RCP-01–03) |

## 2. Nguồn đầu vào

- Báo cáo bàn giao FE (đọc code, 28/11/2026): QLY `Milkty-Way-FrontEnd` (nhánh `THuong`, commit `0e7eb41`) và Customer `MilktyWay-Customer-FE` (`main`, commit `1bebfa1`), mỗi repo có `01-tong-quan.md` và `02-module-CA.md`. Lưu bản sao ở `doc/fe-handoff/qly/` và `doc/fe-handoff/customer/`.
- Code BE: `main` (`a039b5c`, module auth-users) và nhánh `feat/r2-image-storage` (`764c50e`, module branch + lưu ảnh R2, chưa merge).

Phát hiện chính:

1. Cả hai FE chưa gọi API nào, nên BE định nghĩa hợp đồng API và FE sửa theo.
2. FE đang có **3 catalog không khớp nhau** (POS của QLY, màn quản trị của QLY, Customer). Đặc tả này gộp lại thành **một** catalog.
3. POS của QLY và Customer dùng chung 12 mã món (`TS01`…`MM02`) và cùng giá; Customer có thêm 2 combo. Đây là dữ liệu seed.

## 3. Các quyết định đã chốt

| Mã | Quyết định |
|---|---|
| D-A1 | API dùng UUID; mã nghiệp vụ (`CN01`, `TS01`) là field riêng. Customer FE đổi `q1→CN01`, `q3→CN02`, `bt→CN05`. |
| D-A2 | Giá trị enum viết UPPER_SNAKE. |
| D-A3 | Khóa chính UUID, kèm `code` dễ đọc. |
| D-A4 | Phản hồi `{ data, meta? }`; lỗi `{ error: { code, message, details?, requestId } }`; `message` là tiếng Việt cho người dùng, FE xử lý theo `code`. |
| D-A5 | Tiền: số nguyên VND. Thời gian: ISO 8601 UTC; quy tắc nghiệp vụ tính theo giờ `Asia/Ho_Chi_Minh`. |
| D-A6 | Phân trang `?page=&pageSize=`, `meta: { page, pageSize, total }`, mặc định 20, tối đa 100. |
| D-B1 | Một catalog duy nhất: `Category → Product (DRINK/COMBO/FOOD) → ProductVariant (size) → cấu hình tùy chọn theo từng món`. |
| D-B2 | Mỗi size có giá riêng, nằm trong bảng giá có duyệt. MVP chỉ áp giá toàn chuỗi; cột giá theo chi nhánh/kênh có sẵn nhưng API từ chối cho tới khi bật. |
| D-B3 | Một món đồ uống có thể **chỉ M, chỉ L, hoặc cả hai**. Không có quy tắc chung "L = M + 6.000". |
| D-B4 | Topping là giá trị tùy chọn, có giá mặc định toàn chuỗi và có thể ghi đè theo món; mỗi topping tối đa 1 phần (cấu hình được). |
| D-B5 | Đường và đá là nhóm tùy chọn cấu hình theo món, có giá trị mặc định; đá có 3 mức; combo không có topping. |
| D-B6 | Combo là món có danh sách thành phần; đường/đá chọn một lần cho cả combo; còn/hết tính theo thành phần. |
| D-B7 | Dòng đơn (module OR) lưu `variantId` kèm snapshot do CA định nghĩa (§3 của API contract). |
| D-B8 | Khóa bán theo chi nhánh = khóa thủ công trên món, size hoặc topping, có lý do. Hết hàng theo tồn kho làm sau ở module IN. |
| D-B9 | Mỗi size một công thức; hệ số theo đường/đá; mỗi topping có công thức riêng; có bước pha chế; duyệt xong tự thay thế bản cũ. |
| D-B10 | Server luôn tính lại giá; báo `PRICE_CHANGED` khi khác giá client gửi lên. |
| D-C1 | Ảnh món lưu trên **Cloudflare R2** qua port `ImageStorage` (nhánh `feat/r2-image-storage`); món lưu cả `imageKey` và `imageUrl`. |

## 4. Việc cần sửa ngoài module catalog

| Việc | Thuộc | Lý do |
|---|---|---|
| Merge `feat/r2-image-storage` vào `main` trước khi làm CA | branch, shared | CA dùng bảng `branches` mới và `ImageStorage`; tránh xung đột ở `schema.prisma`, `app.ts`, `container.ts` |
| Thêm `details` (tùy chọn) vào `AppError` và error handler | shared | Lỗi readiness và quote trả chi tiết có cấu trúc |
| Thêm quyền `catalog.read` (mọi nhân viên) và `catalog.approve` (ADMIN) vào `permissions.ts` | auth-users | Quyền đọc cho POS/kho; quyền duyệt |
| Thêm quan hệ `priceLists`, `menuLocks` vào model `Branch` | branch | Khóa ngoại từ bảng CA |
| Model tối thiểu `Unit` và `InventoryItem` (thuộc module inventory, tạo sớm) | inventory | Công thức tham chiếu nguyên liệu |
| Seed 12 chi nhánh `CN01`–`CN12` nếu chưa có, và tạo 2 tài khoản ADMIN | branch / auth-users | Khóa món theo chi nhánh; tách người lập và người duyệt |

`GET /branches` công khai đã có sẵn ở module branch (`doc/branch-api.md` trên nhánh `feat/r2-image-storage`).

## 5. Câu hỏi đã chốt và câu còn mở

| Mã | Câu hỏi | Chốt |
|---|---|---|
| O-01 | Món nào có size gì | Seed cả 12 món có M và L, L = M + 6.000 (khớp POS). ADMIN đổi được từng món; Customer FE bỏ `allowLarge` |
| O-02 | Danh sách topping | 5 topping, gộp từ 2 FE (04 §1.4) |
| O-03 | POS_STAFF có được khóa món hết hàng không | Không, chỉ ADMIN và BRANCH_MANAGER (khớp QLY FE) |
| O-04 | Người duyệt phải khác người lập | **Không** (30/11/2026): doanh nghiệp chỉ có một chủ kiêm ADMIN. Cờ `CATALOG_REQUIRE_SEPARATE_APPROVER` mặc định `false`; FE dùng thao tác Áp dụng (L11/E11). Cờ và tài khoản ADMIN thứ hai trong seed vẫn giữ để kiểm thử luồng hai người |
| O-05 | Giới hạn số topping mỗi ly | Không giới hạn (khớp cả 2 FE) |
| O-06 | Nóng/lạnh, loại sữa | Không seed; mô hình hỗ trợ qua nhóm loại `OTHER` |
| O-07 | Món không pha chế (FOOD) | Có kiểu dữ liệu, không seed |
| O-08 | Khớp với `API_Contract_Tong_Quan_8_Modules_v2.md` | **Còn mở**: file chưa có trong repo. URL hiện dùng tiền tố `/catalog`, đối chiếu khi có file |
| O-09 | Lưu ảnh món | R2 (D-C1), có endpoint upload |
| O-10 | Size L dùng ly khác | Seed dùng chung một loại ly |
