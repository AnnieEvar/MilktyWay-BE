# OR — Giữ đơn tại quầy (POS-01–06), chốt đơn giữ (M01) và tổng theo bộ lọc (M04)

**Phiên bản:** 1.0 · 25/12/2026
**Nguồn:** `API_CAN_BE_BO_SUNG.md` của FE nội bộ (`main` 24/12), mục 2.1, M01 và M04. Màn liên quan: [PosCart.tsx](https://github.com/ELDucAnh/Milkty-Way-FrontEnd/blob/main/src/components/sales/PosCart.tsx) (nút Giữ đơn, Alt+H, ô tìm đơn giữ), [SalesListPage.tsx](https://github.com/ELDucAnh/Milkty-Way-FrontEnd/blob/main/src/pages/sales/SalesListPage.tsx) (thẻ doanh thu, lợi nhuận).
**Quyết định 1 của tài liệu FE:** chọn **lưu tập trung**: giỏ giữ dùng được ở quầy khác, và hai quầy không thể cùng lấy một giỏ.
**Cập nhật 27/12/2026:** giảm giá thủ công M01 đã có hợp đồng bổ sung tại [bàn giao vận hành FE](10-fe-operations-handoff.md). Nội dung dưới đây giữ phạm vi đợt giỏ giữ ngày 25/12. VAT và tự hủy giỏ khi đóng ca vẫn ngoài phạm vi.

## 1. Vòng đời

`HELD → CLAIMED → CONVERTED`. Giỏ đang `HELD` hoặc `CLAIMED` chuyển được sang `DISCARDED`. Giỏ `CLAIMED` quay về `HELD` khi người đang lấy lưu lại (POS-04) hoặc khi hết 15 phút giữ quyền.

| Mã     | Quy tắc                                                                                                                                                                                                                                                |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| BR-D01 | Giữ đơn **không bán gì**: không ghi doanh thu, không trừ kho, không cộng điểm, không phát phiếu pha. Không lưu thông tin thẻ. FE chỉ xóa giỏ hiện tại sau khi BE trả 201/200.                                                                          |
| BR-D02 | Giỏ `CLAIMED` hết hạn (`claimExpiresAt`) được **đọc là `HELD`** ở mọi API. Không cần tác vụ chạy nền.                                                                                                                                                  |
| BR-D03 | Khi lưu, BE báo giá giỏ để ghi tên món, size, tùy chọn (`lines[].display`) và tạm tính (`subtotalVnd`). Món không báo giá được (bị khóa, ngừng bán) vẫn được giữ, với `display = null` và `subtotalVnd = null`. Giữ đơn không bao giờ thất bại vì giá. |
| BR-D04 | Giỏ `HELD` chỉ **người giữ** sửa được. Giỏ `CLAIMED` chỉ **người đang lấy** sửa được. Lưu lại thì giỏ về `HELD`, người sửa thành người giữ.                                                                                                            |
| BR-D05 | Lấy giỏ (POS-05) **giành quyền nguyên tử** trong 15 phút, ở một quầy **cùng chi nhánh**. Nhân viên khác đang giữ quyền thì trả `409 OR_DRAFT_CLAIMED`, kèm người và hạn giữ.                                                                           |
| BR-D06 | Khi lấy giỏ, BE báo giá lại (giá, khóa món, khuyến mãi) và trả `quote` kèm lỗi từng dòng. Nếu thất bại thì không thay đổi gì.                                                                                                                          |
| BR-D07 | Hủy giỏ: người giữ, người đang lấy, hoặc quản lý chi nhánh. Không hủy được giỏ đã chốt (`409 OR_DRAFT_CONVERTED`). Có ghi nhật ký kèm lý do.                                                                                                           |
| BR-D08 | Mọi thao tác ghi đều gửi `lockVersion`. Sai phiên bản thì trả `409 OR_VERSION_CONFLICT` (`details.current`). POS-01 nhận `Idempotency-Key` tùy chọn: gửi lại cùng khóa thì trả lại đúng giỏ cũ (200).                                                  |
| BR-D09 | Phạm vi: nhân viên chỉ thấy giỏ của chi nhánh mình. Giỏ của chi nhánh khác trả 404. Quầy phải đang hoạt động và đúng quầy được phân công. Ca đang mở của quầy được ghi lại nếu có. Đóng ca không hủy giỏ.                                              |

## 2. API

| Mã     | Method | Đường dẫn                                                        | Quyền                             | Ghi chú                                                                                                                                                      |
| ------ | ------ | ---------------------------------------------------------------- | --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| POS-01 | POST   | `/pos/drafts`                                                    | `orders.pos`                      | `{ terminalId, channel?, label?, customerPhone?, promotionCodes?, note?, lines[] }`. Dòng giống `POST /pos/orders`. Mã giỏ `GH-{chi nhánh}-0001`             |
| POS-02 | GET    | `/pos/drafts?branchId&terminalId&shiftId&status&q&page&pageSize` | `orders.pos` hoặc `orders.read`   | `status` mặc định `ACTIVE` (HELD + CLAIMED). `q` tìm mã, tên gợi nhớ, SĐT, tên món. `meta.total` dùng cho số trên nút "Đơn giữ"                              |
| POS-03 | GET    | `/pos/drafts/:id`                                                | như POS-02                        | Đủ dòng, tùy chọn, ghi chú, mã ưu đãi, phiên bản                                                                                                             |
| POS-04 | PATCH  | `/pos/drafts/:id`                                                | `orders.pos`                      | `{ lockVersion, …trường cần đổi }`. `customerPhone: null` để bỏ hội viên. `promotionCodes: []` để bỏ hết mã; không gửi `promotionCodes` thì giữ nguyên mã cũ |
| POS-05 | POST   | `/pos/drafts/:id/resume`                                         | `orders.pos`                      | `{ lockVersion, terminalId }`. Trả `{ draft, quote }`                                                                                                        |
| POS-06 | POST   | `/pos/drafts/:id/discard`                                        | `orders.pos` hoặc `orders.cancel` | `{ lockVersion, reason }`                                                                                                                                    |

## 3. M01: chốt đơn giữ

`POST /pos/orders` nhận thêm `draft: { id, lockVersion }`:

- Tạo đơn và chuyển giỏ sang `CONVERTED` (`convertedOrderId`) trong **cùng một giao dịch**.
- Chỉ người đang giữ quyền (POS-05) được chốt, hoặc người giữ khi chưa ai lấy giỏ. Trường hợp khác trả `409` và **không tạo đơn**.
- Dòng món là dòng trong body, tức giỏ FE đang hiển thị sau khi sửa. Giá vẫn do BE tính lại.
- Gửi lại cùng `Idempotency-Key` thì trả đúng đơn cũ, giỏ không bị chuyển hai lần.

## 4. M04: tổng theo bộ lọc danh sách đơn

`GET /orders` trả thêm `meta.summary` cho nhân viên có `reports.read` (quản lý, Admin). Thu ngân không nhận phần này.

- Dùng **cùng điều kiện lọc**, tính trên **mọi trang**, chỉ các đơn `COMPLETED` (`basis: "COMPLETED"`, giống Report).
- Các trường: `completedOrderCount`, `grossSalesVnd`, `discountVnd`, `refundedVnd`, `netSalesVnd` (= gộp − giảm − hoàn, không gồm phí giao), `cogsVnd`, `actualCogsVnd`, `cogsPercent`, `grossProfitVnd`.
- `cogsVnd` = giá vốn thật của các đơn đã trừ kho đủ khi hoàn tất (OR-3), cộng `cogsPercent` × doanh thu gộp của các đơn còn lại.
- `grossProfitVnd` là **lãi gộp** (doanh thu thuần − giá vốn), chưa trừ chi phí vận hành. FE nên đổi nhãn thẻ "Lợi nhuận ròng" thành "Lãi gộp", đúng như tài liệu FE đã đề xuất.

## 5. Dữ liệu

Migration `202612250001_pos_drafts`:

- bảng `pos_drafts`: dòng món dạng JSONB, cột tìm kiếm, trạng thái, quyền giữ, liên kết đơn đã chốt (unique), `client_request_id` (unique), `lock_version`;
- bảng `pos_draft_sequences`;
- CHECK để trạng thái khớp với các cột;
- REVOKE quyền của các role API.

## 6. Kiểm thử

`tests/integration/pos-drafts.integration.test.ts`:

- AT-DR-01: giữ một lần theo khóa, đếm, tìm.
- AT-DR-02: chỉ người giữ sửa được, xung đột phiên bản.
- AT-DR-03: hai quầy tranh một giỏ, hết hạn giữ quyền.
- AT-DR-04: chốt một lần, thử lại cùng khóa, quầy khác bị chặn và không tạo đơn.
- AT-DR-05: hủy theo quyền, có ghi nhật ký.
- AT-DR-06: tổng theo bộ lọc chỉ trả cho người được xem báo cáo.
