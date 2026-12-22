# OR-3 — Trừ kho khi hoàn tất đơn và hóa đơn

**Phiên bản:** 1.0 · 23/12/2026
**Phạm vi:** FR-20 (trừ nguyên liệu khi đơn hoàn tất), giá vốn thật cho báo cáo, hóa đơn cho màn `/invoices` và bản in Bill của FE quản lý.
**Không thuộc phạm vi:** kiểm tra tồn khi nhận đơn (FR-29), trả/đổi hàng, VAT, hóa đơn điện tử gửi cơ quan thuế.

## 1. Bối cảnh

Trước OR-3, kho chỉ giảm khi thủ kho xuất tay (`consumeStock` của IN). Đơn bán xong không trừ nguyên liệu, nên tồn kho và giá vốn không phản ánh việc bán.

## 2. Trừ kho khi hoàn tất

| Mã | Quy tắc |
|---|---|
| BR-S01 | **Thời điểm.** Khi `POST /orders/:id/progress` với `COMPLETE` đưa đơn sang `COMPLETED`, trong **cùng giao dịch** với việc đổi trạng thái. |
| BR-S02 | **Định lượng.** Theo công thức `APPROVED` đang hiệu lực của từng size và topping, nhân số ly, có hệ số đường/đá (cùng cách tính với KDS). Đơn vị là đơn vị chuẩn của nguyên liệu. |
| BR-S03 | **Lô.** Các kho đang hoạt động của chi nhánh đơn. Lô `PASS`, không khóa, chưa hết hạn vào ngày hoàn tất (giờ VN). Mỗi lô cho tối đa `quantity − reservedQuantity`. |
| BR-S04 | **FEFO.** Lô hết hạn sớm nhất trước, lô không có hạn sau cùng, cùng hạn thì lô tạo trước. |
| BR-S05 | **Thiếu hàng không chặn đơn.** Phần thiếu tạo một báo thiếu (`inventory_shortages`) trạng thái `OPEN`, ưu tiên `URGENT`, lý do ghi mã đơn. Đơn vẫn hoàn tất. |
| BR-S06 | **Ghi nhận.** Mỗi lô bị trừ có một movement `USE` với `referenceId` là id đơn. Hoàn tất lặp lại không trừ lần hai. |
| BR-S07 | **Giá vốn thật.** `orders.cost_of_goods_vnd = round(Σ số lượng × unit_cost của lô)`, chỉ ghi khi **mọi** món có công thức và **không** có phần thiếu. Ngược lại để `null`. |

Mã nguồn: `src/modules/inventory/infrastructure/order-consumption.ts` (hàm `consumeStockForOrder`, thuộc module IN), được gọi qua `OrderRepository.consumeStock` từ `progressOrder`.

## 3. Giá vốn trong báo cáo (RP)

- `estimatedCogsVnd` = giá vốn thật của các đơn có `cost_of_goods_vnd` + `COGS%` × doanh thu gộp của các đơn còn lại. Thêm trường `actualCogsVnd` là phần thật.
- `estimates.cogsSource` đổi từ `ESTIMATED_PERCENT` thành `ACTUAL_OR_ESTIMATED`.
- Áp dụng cho R1 (bán hàng), dashboard và P&L. Báo cáo món (R3) và chiến dịch vẫn ước tính theo `COGS%`.

## 4. Hóa đơn

| Mã | Quy tắc |
|---|---|
| BR-I01 | **Một hóa đơn mỗi đơn.** Gọi phát hành lần hai trả lại hóa đơn cũ (200), bỏ qua body. |
| BR-I02 | **Điều kiện.** Đơn không `CANCELLED`, `paymentStatus` ∈ `PAID`, `PARTIALLY_REFUNDED`, `REFUNDED` (`409 OR_NOT_INVOICEABLE`). |
| BR-I03 | **Số hóa đơn.** `HD-{mã chi nhánh}-{000001}`, đánh số riêng từng chi nhánh, tăng dần, không tái sử dụng. |
| BR-I04 | **Số tiền** chụp từ đơn lúc phát hành: `subtotal`, `discount` (hội viên + khuyến mãi), `shippingFee`, `total`. `refundedVnd` và `netTotalVnd` đọc trực tiếp từ hoàn tiền của PA. |
| BR-I05 | **Người mua** (tùy chọn): tên, mã số thuế (10 hoặc 13 số), địa chỉ, email. Không tính VAT. |
| BR-I06 | **Quyền.** Phát hành: `invoices.issue` (ADMIN, BRANCH_MANAGER, POS_STAFF) trong phạm vi chi nhánh. Đọc: `orders.read` trong phạm vi chi nhánh. Đơn hoặc hóa đơn của chi nhánh khác trả `404` như `GET /orders/:id` (BR-21). |

| Mã | Method | Đường dẫn | Ghi chú |
|---|---|---|---|
| I1 | POST | `/orders/:orderId/invoice` | Body `{ buyer?: { name, taxCode, address, email } }`; 201 tạo mới, 200 đã có |
| I2 | GET | `/invoices?branchId=&from=&to=&q=&page=&pageSize=` | `from`/`to` là ngày phát hành (VN). `q` tìm mã hóa đơn, mã đơn, tên người mua, SĐT |
| I3 | GET | `/invoices/:invoiceId` | Nhận id hoặc mã `HD-…` (không phân biệt hoa thường). Kèm `order` đầy đủ (món, tùy chọn, khoản thu, lịch sử) để in K80/K57 |
| I4 | GET | `/orders/:orderId/invoice` | 404 khi đơn chưa có hóa đơn |

Phiếu pha (KOT) dùng dữ liệu `recipe` của `GET /kitchen/queue` đã có.

## 5. Dữ liệu

Migration `202612230001_order_stock_and_invoices`:

- `orders.cost_of_goods_vnd INTEGER NULL`, CHECK chỉ có giá trị khi `status = 'COMPLETED'`.
- Bảng `invoices` (unique `code`, unique `order_id`, CHECK `total = subtotal − discount + shipping`, CHECK mã số thuế) và `invoice_sequences` (mỗi chi nhánh một dòng).
- REVOKE quyền của `anon`, `authenticated`, `service_role` trên hai bảng mới.

## 6. Kiểm thử

- `tests/integration/order-stock.integration.test.ts` (AT-ST-01, 02): FEFO qua hai lô, bỏ lô hết hạn và lô khóa, ghi giá vốn thật; hết hàng thì tạo báo thiếu, đơn vẫn hoàn tất, giá vốn để `null`.
- `tests/integration/order-invoice.integration.test.ts` (AT-IV-01…03): đánh số theo chi nhánh, phát hành một lần, chặn đơn chưa trả hoặc đã hủy, sai mã số thuế, phạm vi chi nhánh, hoàn tiền hiển thị trực tiếp.
- `tests/integration/report.integration.test.ts` AT-RP-29: hoàn tiền trừ khỏi doanh thu thuần và P&L.
