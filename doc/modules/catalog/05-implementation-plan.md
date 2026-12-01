# Catalog (CA) — Kế hoạch triển khai nhanh

Thuộc [đặc tả Catalog](README.md). Mục tiêu: **FE nối được menu và báo giá sớm nhất**, sau đó mới làm phần quản trị.

## 0. Điều kiện trước khi code (nửa ngày)

| Việc | Ai | Ghi chú |
|---|---|---|
| Mở PR `feat/r2-image-storage → main` và merge | DatOnTheRoad (tác giả) | Nhánh này đã chứa BR (`feat/auth-and-authorization`). CA sửa cùng `schema.prisma`, `app.ts`, `container.ts`, làm trên nền chưa merge sẽ xung đột |
| `quocan` cập nhật theo `main` mới | Người làm CA | `git fetch && git merge --ff-only origin/main` |
| DB dev chạy được: `npm run db:deploy` + `npm run test:integration` xanh | Người làm CA | Test integration đã có sẵn cơ chế tạo PostgreSQL tạm |

Nếu PR chưa merge kịp: tạo nhánh CA từ `origin/feat/r2-image-storage`, sau khi PR merge thì rebase lên `main`.

## 1. Thứ tự làm

Chia theo **lát dọc** (route → service → repository → DB → test), mỗi lát xong là FE dùng được ngay.

| Bước | Nội dung | Kết quả bàn giao | Ước lượng |
|---|---|---|---|
| 1 | Schema + migration (kèm SQL bổ sung §5 của 02) + seed (04 §1) + quyền `catalog.read`, `catalog.approve` + `details` trong `AppError` | DB có đủ dữ liệu demo | 1 ngày |
| 2 | **Domain thuần + unit test**: tính giá hiệu lực (BR-07), kiểm tra lựa chọn (BR-06), tính giá dòng (BR-08), còn/hết (BR-09), readiness (BR-10), định lượng (BR-14) | Logic đúng, chưa có HTTP | 1 ngày |
| 3 | **P1, P2, P3** (menu + báo giá công khai) + test AT-01 → AT-06, AT-15/16 qua E10 nếu kịp | **Mốc FE:** Customer và POS bỏ dữ liệu mock | 1 ngày |
| 4 | Khóa món B1–B3 + AT-13, AT-14 | Quản lý chi nhánh khóa/mở món | 0,5 ngày |
| 5 | Quản trị: C1–C3, G1–G5, R1–R12, mở bán/ngừng bán + AT-07, AT-12, AT-17, AT-18, AT-22, AT-23 | Màn quản trị món của QLY nối được | 1,5 ngày |
| 6 | Bảng giá L1–L10 và công thức E1–E9, dùng chung một helper quy trình duyệt + audit + AT-08 → AT-11, AT-19, AT-21, AT-24 | Đổi giá, đổi công thức có duyệt | 1,5 ngày |
| 7 | Ảnh R13/R14 + E10 định lượng + AT-25 | Ảnh thật, KDS có định lượng | 0,5 ngày |

Tổng khoảng **7 ngày công**. Có 2 người thì chia song song sau bước 2:

- **Người A** (phía đọc): bước 3 → 4 → 7.
- **Người B** (phía quản trị): bước 5 → 6.

Bước 1–2 làm chung hoặc một người làm trước, vì cả hai phía đều dùng.

**Trạng thái (29/11/2026): đã xong cả 7 bước.** 48/48 endpoint, 25/25 AT có test; `npm test` 51 test, `npm run test:integration` 52 test đều pass. Khác với kế hoạch: dùng một unit of work `Serializable` (thử lại khi xung đột) và update có điều kiện theo `status` + `lockVersion` thay vì `FOR UPDATE`.

## 2. Cách tăng tốc

- **Domain thuần trước, HTTP sau.** Các quy tắc giá/còn-hết/readiness viết thành hàm thuần nhận dữ liệu đã nạp sẵn, test bằng Vitest không cần DB. Endpoint chỉ còn là nạp dữ liệu + gọi hàm.
- **Một lần truy vấn cho menu.** Nạp toàn bộ catalog đang `ACTIVE` + giá hiệu lực + khóa của chi nhánh bằng vài truy vấn, ráp trong bộ nhớ (chỉ ~14 món). Không tối ưu sớm.
- **Một helper quy trình duyệt** cho cả bảng giá và công thức: chuyển trạng thái, kiểm tra người duyệt, khóa dòng `FOR UPDATE`, ghi audit.
- **Bám đúng mẫu của module auth và branch**: factory `createXService(deps)`, repository Prisma, router có `protect` + `browserBoundary`, presenter trả allowlist. Không dựng thêm khung mới.
- **Seed bằng script TypeScript sinh theo quy tắc** (công thức size L = M × 1,25, giá L = M + 6.000), không viết tay từng dòng.
- **Test integration theo bảng AT** trong 04: mỗi AT là một `it(...)`, dùng chung seed.

## 3. Có thể cắt nếu thiếu thời gian

Theo thứ tự cắt trước: `copyFromCurrent` (L3), `withdraw` (L7, E7), `fromRecipeId` (E3), L10, E10 (định lượng, khi chưa làm KDS thật), R14. Không cắt: P1–P3, khóa món, mở bán, quy trình duyệt giá (đồ án yêu cầu).

## 4. Định nghĩa hoàn thành

- `npm run check` xanh (format, lint, typecheck, prisma validate, unit, integration, build).
- Các AT trong 04 §2 đều có test và pass.
- FE Customer xem menu và báo giá được từ API thật trên DB seed.
- API được ghi lại ở 03; mọi thay đổi hợp đồng cập nhật 03 trước khi merge.
