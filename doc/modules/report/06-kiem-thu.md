# Report (RP) — Hướng dẫn kiểm thử

Thuộc [đặc tả Report](README.md). Cách chạy giống [OR 06](../order/06-kiem-thu.md).

## 1. Test tự động

Chạy ở thư mục gốc repo. Trên Windows, mở terminal ở `D:\OAD\MilktyTea-BE` (ổ đĩa viết hoa).

| Lệnh | Kiểm tra gì |
|---|---|
| `npm test` | Hàm thuần của RP: khoảng ngày, kỳ trước, tuần ISO, quý; `SalesTotals`; lãi/lỗ, thuế theo ô; cờ chi nhánh; hội viên, tỷ lệ quay lại; CSV; trạng thái phiếu chi. OpenAPI hợp lệ |
| `npm run test:integration` | API thật trên PostgreSQL tạm: migration `202612190001_add_reports`, seed báo cáo 3 ngày (chạy 2 lần), toàn bộ AT của RP |

Test API của RP dùng chi nhánh riêng `RPA`, `RPB`, `RPC`, hội viên riêng và bộ đơn cố định ngày 14–15/12/2026 (04 §2). Seed báo cáo trong test chạy ở mốc cố định 10/11/2026 để không đè lên bộ đơn đó.

| AT | File test | Tên test |
|---|---|---|
| AT-RP-01 → 14 | `tests/integration/report.integration.test.ts` | "RP sales reports" |
| AT-RP-15 → 24 | `report.integration.test.ts` | "RP expenses and profit/loss" |
| AT-RP-25 → 27 | `report.integration.test.ts` | "RP access and exports" |
| AT-RP-28 → 30 và phép tính của AT-RP-01, 11, 12, 22, 23 | `tests/unit/report-domain.test.ts` | |
| Seed báo cáo | `report.integration.test.ts` | "RP demo seed" |

**Lưu ý môi trường:**
- Bộ integration thỉnh thoảng có worker crash native trên Windows (mã `3221226505`), mỗi lần ở một file khác nhau. Chạy lại là qua.
- Mọi kết nối DB đặt `TimeZone=UTC` (trong `createPrismaClient`). Trước đây Postgres nhúng lấy múi giờ của Windows và làm lệch giờ lưu −7 tiếng; Supabase vốn đã chạy UTC.

## 2. Thử thủ công trên DB dev

1. Áp migration và seed. Seed báo cáo tạo: tài khoản hệ thống `SEED-REPORT` (bị khóa, không đăng nhập được), 40 hội viên demo `0912000001`…, KM `KM-THANG`, khoảng 6 tháng đơn hoàn tất cho CN01–CN03, phiếu chi theo 04 §1.2.
   ```bash
   npm run db:deploy
   npm run db:seed
   ```
   Lần đầu seed khoảng 14.000 đơn, mất vài phút trên Supabase. Chạy lại thì bỏ qua các ngày đã có.
2. Cần một ADMIN và QLCN CN01 (xem [OR 06 §2](../order/06-kiem-thu.md)).
3. `npm run dev`, mở [report.http](report.http) trong VS Code (extension **REST Client**), sửa `@password` (đừng commit), bấm **Send Request** theo thứ tự; hoặc dùng Scalar ở `http://localhost:3000/docs`, nhóm **RP - Reports**.

| Bước | Mong đợi |
|---|---|
| 3 | Dashboard tháng này có doanh thu, lượt khách, so sánh chi nhánh; `attention` có CN04–CN12 (`NO_EXPENSES`) |
| 4 | Doanh thu theo tuần có cả `netSalesVnd` và `grossProfitVnd` |
| 6 | Top 5 món theo size, có `trend` |
| 7 | `KM-THANG` có `afterTaxProfitVnd` |
| 9 | Lãi/lỗ tháng trước: CN03 có `LOSS`; CN04–CN12 có `NO_EXPENSES` |
| 11 → 13 | QLCN lập phiếu → `PENDING`; ADMIN duyệt → `APPROVED`; lãi/lỗ tháng này thay đổi |
| 14 | Tải được file CSV, mở bằng Excel đúng tiếng Việt |

Truy vấn kiểm tra trong Supabase SQL editor:

```sql
select code, branch_id, category, amount_vnd, status, expense_date from expenses order by created_at desc limit 20;
select action, reason, details, created_at from audit_logs
where action like 'EXPENSE_%' or action = 'REPORT_EXPORTED' order by created_at desc limit 20;
```

## 3. Kiểm tra cùng FE

Theo bảng đối chiếu ở [04 §3](04-seed-and-acceptance.md): từng thẻ, biểu đồ và bảng của Dashboard, Báo cáo bán hàng, Lãi/lỗ, Báo cáo khách, Phiếu chi, nút "Xuất dữ liệu" ở danh sách đơn. Ghi chú "Giá vốn, thuế: ước tính" lấy từ `estimates`.
