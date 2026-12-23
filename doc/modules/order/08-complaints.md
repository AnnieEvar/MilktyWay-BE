# OR — Khiếu nại sau đơn (B05)

**Phiên bản:** 1.0 · 24/12/2026
**Nguồn:** handoff Customer FE ngày 22/12/2026, mục B05. Màn `/account/complaints` của Customer FE đang ghi "Backend chưa có API gửi khiếu nại".
**Không thuộc phạm vi:** bồi hoàn tự động. Nếu cần hoàn tiền, chi nhánh dùng API hoàn tiền của PA rồi ghi kết quả vào câu trả lời.

## 1. Quy tắc

| Mã | Quy tắc |
|---|---|
| BR-C01 | Khách gửi bằng **phiên đầy đủ** (không phải phiên tra cứu B01). Đơn phải là của khách (`customerId` hoặc SĐT người nhận trùng SĐT đã xác thực); đơn của người khác trả `404`. |
| BR-C02 | Chỉ đơn `COMPLETED` hoặc `CANCELLED` (`409 OR_COMPLAINT_NOT_ALLOWED`). Đơn đang chạy thì dùng yêu cầu hủy, không dùng khiếu nại. |
| BR-C03 | Mỗi đơn chỉ có **một khiếu nại `OPEN`** cùng lúc (`409 OR_COMPLAINT_OPEN`). Xử lý xong thì gửi khiếu nại mới được. |
| BR-C04 | Loại: `PRODUCT_QUALITY`, `WRONG_ITEM`, `MISSING_ITEM`, `DELIVERY`, `SERVICE`, `PAYMENT`, `OTHER`. Nội dung từ 10 đến 2000 ký tự. |
| BR-C05 | Chi nhánh xử lý: `complaints.handle` (ADMIN, BRANCH_MANAGER), trong phạm vi chi nhánh (chi nhánh khác trả `404`). `OPEN` chuyển sang `RESOLVED` hoặc `REJECTED` kèm câu trả lời, **không đổi lại được** (`409 OR_COMPLAINT_CLOSED`). Gửi `lockVersion` (`409 OR_VERSION_CONFLICT`). |
| BR-C06 | Khách thấy trạng thái, câu trả lời và thời điểm trả lời, không thấy tên nhân viên. Không ai xem được khiếu nại của khách khác. |

## 2. API

| Mã | Method | Đường dẫn | Quyền |
|---|---|---|---|
| K1 | POST | `/customers/me/complaints` | Khách, body `{ orderId, category, content }`; 201 |
| K2 | GET | `/customers/me/complaints?page=&pageSize=` | Khách |
| K3 | GET | `/customers/me/complaints/:complaintId` | Khách |
| K4 | GET | `/complaints?branchId=&status=&orderId=&page=&pageSize=` | `complaints.handle` |
| K5 | GET | `/complaints/:complaintId` | `complaints.handle` |
| K6 | POST | `/complaints/:complaintId/respond` | `complaints.handle`, body `{ status, response, lockVersion }` |

Tag OpenAPI là "OR - Complaints". Dữ liệu nằm ở bảng `order_complaints` (migration `202612240001_customer_handoff`).

## 3. Kiểm thử

`tests/integration/customer-handoff.integration.test.ts`:

- AT-CH-07: gửi một lần, chặn khiếu nại trùng, đơn đang chạy, đơn của người khác, nội dung ngắn.
- AT-CH-08: phạm vi chi nhánh, xung đột phiên bản, trả lời một lần, khách đọc được câu trả lời, gửi lại sau khi đóng.
