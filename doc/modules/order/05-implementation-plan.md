# Order (OR) — Kế hoạch triển khai

Thuộc [đặc tả Order](README.md). Mục tiêu: **POS bán được và đơn online đặt được trên API thật sớm nhất**, sau đó mới tới hủy, yêu cầu hủy, tự hủy quá hạn.

Làm trên nhánh `quocan`, cập nhật theo `main` bằng fast-forward trước khi bắt đầu.

## 1. Thứ tự làm

Chia theo **lát dọc** (route → service → repository → DB → test). Mỗi lát xong là FE nối được ngay. Cấu trúc thư mục giống CA: `src/modules/order/{domain,application,infrastructure,http}`.

| Bước | Nội dung | Kết quả bàn giao | Ước lượng |
|---|---|---|---|
| 1 | Schema + migration (02 §4, SQL bổ sung §5) + quyền `orders.online`, `orders.cancel` + biến môi trường (`ORDER_CONFIRM_TIMEOUT_MINUTES`, `ORDER_SWEEP_INTERVAL_SECONDS`, `ORDER_SHIPPING_FEE_VND`, `ORDER_FREE_SHIPPING_FROM_VND`) + seed (04 §1) | DB có quầy, khách, điểm, đơn mẫu | 1 ngày |
| 2 | **Domain thuần + unit test**: tính tổng (BR-05–09), phân bổ ưu đãi (BR-07), hạng (BR-06), máy trạng thái (01 §4) và quyền hủy (BR-12), trạng thái suy ra, mã đơn (BR-19), hash request cho idempotency | Logic đúng, chưa có HTTP | 1 ngày |
| 3 | **Q1 + S1 + S3** (báo giá, bán tại quầy, chi tiết) + AT-OR-01–06, 14–17 | **Mốc FE:** POS QLY bán được trên API thật | 1 ngày |
| 4 | **C1 + C2 + C3** (đặt online COD, đơn của tôi) + AT-OR-07–13, 30, 31, 34, 35 | **Mốc FE:** Customer đặt và xem đơn thật | 1 ngày |
| 5 | **S2, S4–S6, S8, S9** (danh sách, nhận/từ chối, tiến trình, KDS, đếm) + thu COD + tích điểm + AT-OR-18, 20–23, 32, 33 | KDS và màn đơn online chờ nhận | 1 ngày |
| 6 | **S7, C4, S10–S12** (hủy, hủy khoản thu, yêu cầu hủy) + AT-OR-24–29 | Đủ nhánh hủy | 0,5 ngày |
| 7 | **Tác vụ quét** đơn quá hạn (khởi động cùng server, dừng khi server tắt; test gọi trực tiếp hàm quét với đồng hồ giả) + AT-OR-19 | Đơn online không treo | 0,5 ngày |
| 8 | **Scalar/OpenAPI** cho OR (`src/modules/order/http/order.openapi.ts`, đăng ký vào `src/docs/openapi.ts`, tag "OR - Orders") + `06-kiem-thu.md` + `order.http` | Tài liệu API thử được trên trình duyệt | 0,5 ngày |

Tổng khoảng **6,5 ngày công**. Có 2 người thì sau bước 2 chia song song:

- **Người A** (bán hàng): bước 3 → 5 → 7.
- **Người B** (khách hàng): bước 4 → 6 → 8.

**Trạng thái (04/12/2026): xong cả 8 bước.**
- Bước 1–2:
  - Migration `202612040001_add_orders`, quyền `orders.online` và `orders.cancel`, 4 biến `ORDER_*`.
  - Domain thuần `src/modules/order/domain/{order,totals,lifecycle,identity}.ts` với 20 unit test (`tests/unit/order-domain.test.ts`).
  - Seed `scripts/seed/order.seed.ts`, chạy hai lần trong test để kiểm tính idempotent.
  - 5 test tích hợp cho seed và ràng buộc SQL (`tests/integration/order-schema.integration.test.ts`).
- Bước 3–5 (Q1, S1–S6, S8, S9, C1–C3, thu COD, tích điểm):
  - `src/modules/order/{application,infrastructure,http}` + gắn vào `app.ts`, `container.ts`; CORS cho phép header `Idempotency-Key`.
  - `tests/integration/order.integration.test.ts` dùng chi nhánh riêng ORA–ORD để không đụng khóa món của seed. Phủ AT-OR-01–05, 07–18, 20–23, 30–35; AT-OR-06 nằm ở unit test.
- Bước 6–7 (S7, C4, S10–S12, tác vụ quét):
  - Một hàm `cancel` dùng chung cho từ chối, hủy, duyệt yêu cầu và tự hủy: áp BR-13 (hủy khoản thu khi ca còn mở, `OR_REFUND_REQUIRED` khi ca đã đóng), đóng yêu cầu hủy đang chờ, audit `ORDER_CANCELLED` / `ORDER_PAYMENT_VOIDED` khi người hủy là nhân viên.
  - Tác vụ quét `orderService.expireConfirmations()` chạy bằng `setInterval` trong `server.ts` (mỗi `ORDER_SWEEP_INTERVAL_SECONDS`, tối đa 100 đơn/lượt, mỗi đơn một transaction). Hủy do hệ thống chỉ ghi sự kiện `SYSTEM`, không ghi `audit_logs` vì bảng này bắt buộc `actor_id`.
  - Test phủ AT-OR-19, 24–29. Tổng cộng 35/35 AT đã có test.
- Bước 8: `src/modules/order/http/order.openapi.ts` (17 endpoint, tag "OR - Orders", có header `Idempotency-Key`), đăng ký trong `src/docs/openapi.ts`, unit test trong `tests/unit/openapi.test.ts`; [06-kiem-thu.md](06-kiem-thu.md) và [order.http](order.http).
- Chưa làm (ngoài OR-1): trả trước MoMo/chuyển khoản, khiếu nại, SSE, `OrderReadPort` / `OrderCompletedHandler` cho PA, RP, IN.

Ghi chú: `createPrismaCatalogRepository` đã nhận được client của transaction, nên việc "cho CA báo giá trong transaction của OR" chỉ là gọi `loadCatalogData` + `buildCatalogContext` + `priceLines` với client đó, không phải sửa CA.

## 2. Cách làm

- **Bám đúng mẫu CA:**
  - factory `createOrderService(deps)` với `clock` tiêm vào;
  - unit of work Serializable, thử lại khi xung đột (dùng lại cách của CA);
  - cập nhật có điều kiện theo `status` + `lock_version`;
  - router dùng `protect` / `write` / `publicLimit`;
  - controller parse bằng zod.
- **Gọi CA trong cùng transaction** qua `CatalogPricingPort.priceLines`, truyền repository của transaction đang chạy. Như vậy giá, khóa món và đơn được đọc và ghi nhất quán.
- **Idempotency:**
  - `request_hash` = SHA-256 của body đã chuẩn hóa (sắp khóa, bỏ khoảng trắng thừa) cộng danh tính người gọi (`userId`, `customerId` hoặc `guest`);
  - tra `idempotency_key` **trước** khi báo giá; trùng khóa thì trả ngay đơn cũ hoặc `409`;
  - hai request cùng khóa chạy song song thì UNIQUE chặn request thứ hai → bắt `P2002` và đọc lại đơn.
- **Mã đơn:** `INSERT … ON CONFLICT … RETURNING` trên `order_sequences`, cùng transaction tạo đơn. Ngày lấy theo `Asia/Ho_Chi_Minh`, không theo UTC.
- **Tác vụ quét:**
  - `setInterval` trong `server.ts`, mỗi lượt xử lý tối đa 100 đơn;
  - mỗi đơn chuyển trạng thái bằng update có điều kiện, để nhiều tiến trình cùng chạy vẫn an toàn;
  - không dùng thư viện cron.
- **Không làm sớm:** SSE, phí giao theo khu vực, khiếu nại, trả trước. Tất cả đã ghi ở 03 §8, §9.

## 3. Có thể cắt nếu thiếu thời gian

Theo thứ tự cắt trước:
1. S9 (FE đếm từ S2);
2. tham số `sort` của S2;
3. C2 `meta.counts`;
4. AT-OR-34 (test song song).

**Không cắt:** Q1, S1, C1, S4–S6, S8, hủy và tác vụ quét. Đây là phần giảng viên hỏi (góp ý OOP: đơn quá hạn, chống trùng, giá snapshot).

## 4. Định nghĩa hoàn thành

- `npm run check` xanh (format, lint, typecheck, prisma validate, unit, integration, build).
- 35 AT trong 04 §2 có test và pass.
- POS QLY bán một đơn tiền mặt và Customer đặt một đơn COD trên DB seed; đơn đó đi hết vòng nhận → pha → giao → hoàn tất trên KDS.
- Scalar hiển thị đủ 17 endpoint của OR.
- Mọi thay đổi hợp đồng được cập nhật vào 03 trước khi merge.
