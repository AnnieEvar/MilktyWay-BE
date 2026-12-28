/** R9 CSV exports (BR-R12). Builds rows from the report services and streams orders. */
import type { AuthContext } from "../../../shared/application/auth-context.js";
import { orderListCriteria, type OrderListQuery } from "../../order/application/order.service.js";
import { CSV_BOM, CSV_MAX_ROWS, csvFileName, csvLine, type CsvValue } from "../domain/csv.js";
import { ddmmyyyy, resolveRange, rpError } from "../domain/period.js";
import type { ExpenseService, ExpenseListQuery } from "./expense.service.js";
import type { OrderExportRow } from "./ports/report.repository.js";
import { requireStaff, scopeBranchIds, todayOf, type ReportDeps } from "./report.deps.js";
import type {
  ProductQuery,
  ProfitLossQuery,
  RangeQuery,
  ReportService,
  SalesQuery,
} from "./report.service.js";

export type ExportQuery =
  | ({ report: "sales" } & SalesQuery)
  | ({ report: "products" } & ProductQuery)
  | ({ report: "promotions" } & RangeQuery)
  | ({ report: "customers" } & RangeQuery & { limit: number })
  | ({ report: "profit-loss" } & ProfitLossQuery)
  | ({ report: "expenses" } & ExpenseListQuery)
  | ({ report: "orders" } & Omit<OrderListQuery, "sort" | "page" | "pageSize">);

export interface CsvExport {
  fileName: string;
  generatedAt: Date;
  chunks: AsyncIterable<string>;
}

const CHANNEL: Record<string, string> = {
  COUNTER: "Tại quầy",
  TAKEAWAY: "Mang đi",
  ONLINE: "Online",
};
const ORDER_STATUS: Record<string, string> = {
  AWAITING_PAYMENT: "Chờ thanh toán",
  PENDING_CONFIRMATION: "Chờ xác nhận",
  CONFIRMED: "Đã xác nhận",
  PREPARING: "Đang pha chế",
  READY: "Chờ giao/nhận",
  DELIVERING: "Đang giao",
  COMPLETED: "Hoàn tất",
  CANCELLED: "Đã hủy",
};
const PAYMENT: Record<string, string> = {
  UNPAID: "Chưa thanh toán",
  PAID: "Đã thanh toán",
  VOIDED: "Đã hủy thu",
  PARTIALLY_REFUNDED: "Hoàn một phần",
  REFUNDED: "Đã hoàn",
};
const CATEGORY: Record<string, string> = {
  RENT: "Mặt bằng",
  PAYROLL: "Lương",
  UTILITIES: "Điện nước",
  MAINTENANCE: "Bảo trì máy",
  WASTE: "Hủy cận date",
  SUPPLIES: "Vật tư quầy",
};
const EXPENSE_STATUS: Record<string, string> = {
  PENDING: "Chờ duyệt",
  APPROVED: "Đã duyệt chi",
  REJECTED: "Từ chối",
  VOIDED: "Đã hủy",
};
const vn = (at: Date) => new Date(at.getTime() + 7 * 3_600_000).toISOString();
const vnDate = (at: Date) => ddmmyyyy(vn(at).slice(0, 10));
const vnTime = (at: Date) => vn(at).slice(11, 16);

async function* lines(header: readonly string[], rows: readonly (readonly CsvValue[])[]) {
  yield CSV_BOM + csvLine(header);
  for (const row of rows) yield csvLine(row);
}

const orderRow = (r: OrderExportRow): CsvValue[] => [
  r.code,
  ddmmyyyy(r.businessDate),
  vnTime(r.createdAt),
  r.branchCode,
  CHANNEL[r.channel] ?? r.channel,
  ORDER_STATUS[r.status] ?? r.status,
  PAYMENT[r.paymentStatus] ?? r.paymentStatus,
  r.customerName,
  r.itemCount,
  r.subtotalVnd,
  r.memberDiscountVnd,
  r.promotionDiscountVnd,
  r.manualDiscountVnd,
  r.shippingFeeVnd,
  r.totalVnd,
  r.promotionCodes.join(" "),
  r.shift ? `${r.branchCode}-${r.shift.terminalCode} ${vnTime(r.shift.openedAt)}` : "",
];

export function createExportService(
  deps: ReportDeps,
  reports: ReportService,
  expenses: ExpenseService,
) {
  const { repository, clock } = deps;

  return {
    async exportCsv(context: AuthContext, query: ExportQuery): Promise<CsvExport> {
      const principal = await requireStaff(deps, context, "reports.read");
      const generatedAt = clock();
      const today = todayOf(deps);
      let from: string;
      let to: string;
      let rowCount: number;
      let chunks: AsyncIterable<string>;

      if (query.report === "orders") {
        const criteria = orderListCriteria(query, scopeBranchIds(principal, query.branchId));
        rowCount = await repository.countOrders(criteria);
        if (rowCount > CSV_MAX_ROWS)
          throw rpError(422, "RP_EXPORT_TOO_LARGE", "Quá 50.000 dòng. Vui lòng thu hẹp bộ lọc.");
        from = query.from ?? "all";
        to = query.to ?? today;
        chunks = (async function* () {
          yield (
            CSV_BOM +
            csvLine([
              "Mã đơn",
              "Ngày",
              "Giờ",
              "Chi nhánh",
              "Kênh",
              "Trạng thái",
              "Thanh toán",
              "Khách",
              "Số món",
              "Tạm tính",
              "Giảm hội viên",
              "Giảm KM",
              "Giảm thủ công",
              "Phí giao",
              "Tổng",
              "Mã KM",
              "Ca",
            ])
          );
          for await (const batch of repository.exportOrders(criteria, 1000))
            yield batch.map((r) => csvLine(orderRow(r))).join("");
        })();
      } else {
        const { header, rows, range } = await this.table(context, query);
        if (rows.length > CSV_MAX_ROWS)
          throw rpError(422, "RP_EXPORT_TOO_LARGE", "Quá 50.000 dòng. Vui lòng thu hẹp bộ lọc.");
        ({ from, to } = range);
        rowCount = rows.length;
        chunks = lines(header, rows);
      }

      await repository.audit({
        actorId: principal.user.id,
        targetId: principal.user.id,
        action: "REPORT_EXPORTED",
        reason: query.report,
        details: { report: query.report, filters: query, rows: rowCount },
      });
      return { fileName: csvFileName(query.report, from, to, generatedAt), generatedAt, chunks };
    },

    /** Header and rows of the non-order reports, from the same services as the JSON API. */
    async table(context: AuthContext, query: Exclude<ExportQuery, { report: "orders" }>) {
      const today = todayOf(deps);
      switch (query.report) {
        case "sales": {
          const { data, filters } = await reports.sales(context, { ...query, splitBy: undefined });
          const row = (label: string, t: (typeof data)["totals"]): CsvValue[] => [
            label,
            t.orderCount,
            t.drinkCount,
            t.grossSalesVnd,
            t.memberDiscountVnd,
            t.promotionDiscountVnd,
            t.manualDiscountVnd,
            t.refundedVnd,
            t.netSalesVnd,
            t.shippingFeeVnd,
            t.collectedVnd,
            t.averageOrderVnd,
            t.estimatedCogsVnd,
            t.grossProfitVnd,
            t.cancelledCount,
          ];
          return {
            range: filters,
            header: [
              "Nhóm",
              "Số đơn",
              "Số ly",
              "Doanh thu gộp",
              "Giảm hội viên",
              "Giảm KM",
              "Giảm thủ công",
              "Tiền hoàn",
              "Doanh thu thuần",
              "Phí giao",
              "Tiền thu",
              "AOV",
              "Giá vốn ước tính",
              "Lợi nhuận gộp ước tính",
              "Đơn hủy",
            ],
            rows: [
              ...data.rows.map((r) =>
                row(String(r.label), r as unknown as (typeof data)["totals"]),
              ),
              row("Tổng cộng", data.totals),
            ],
          };
        }
        case "products": {
          const { data, filters } = await reports.products(context, {
            ...query,
            limit: CSV_MAX_ROWS,
          });
          return {
            range: filters,
            header: [
              "Hạng",
              "Món",
              "Nhóm",
              "Số lượng",
              "Số đơn",
              "Doanh thu gộp",
              "Giảm giá",
              "Hoàn tiền",
              "Doanh thu thuần",
              "Tỷ trọng %",
            ],
            rows: data.rows.map((r) => [
              r.rank,
              r.label,
              r.category?.name ?? "",
              r.quantity,
              r.orderCount,
              r.grossSalesVnd,
              r.discountVnd,
              r.refundedVnd,
              r.netSalesVnd,
              r.sharePercent,
            ]),
          };
        }
        case "promotions": {
          const { data, filters } = await reports.promotions(context, query);
          return {
            range: filters,
            header: [
              "Mã",
              "Chương trình",
              "Phạm vi",
              "Thời gian",
              "Lượt dùng",
              "Doanh thu đơn",
              "Chi phí KM",
              "Hoàn tiền",
              "Giá vốn ước tính",
              "Thuế ước tính",
              "Lợi nhuận sau thuế",
            ],
            rows: data.rows.map((r) => [
              r.promotion.code,
              r.promotion.name,
              r.promotion.scopeLabel,
              `${ddmmyyyy(r.promotion.startsOn)}–${ddmmyyyy(r.promotion.endsOn)}`,
              r.uses,
              r.ordersGrossSalesVnd,
              r.discountVnd,
              r.refundedVnd,
              r.estimatedCogsVnd,
              r.estimatedTaxVnd,
              r.afterTaxProfitVnd,
            ]),
          };
        }
        case "customers": {
          const { data, filters } = await reports.customers(context, query);
          return {
            range: filters,
            header: [
              "Khách",
              "SĐT",
              "Hạng",
              "Điểm",
              "Số đơn",
              "Doanh thu thuần",
              "Mua gần nhất",
              "Chi nhánh mua nhiều",
            ],
            rows: data.topCustomers.map((c) => [
              c.name,
              c.phone,
              c.tier,
              c.points,
              c.orderCount,
              c.netSalesVnd,
              vnDate(c.lastOrderAt),
              c.favoriteBranch?.code ?? "",
            ]),
          };
        }
        case "profit-loss": {
          const { data } = await reports.profitLoss(context, query);
          type Figures = (typeof data)["totals"];
          const row = (label: string, f: Figures): CsvValue[] => [
            label,
            f.orderCount,
            f.grossSalesVnd,
            f.estimatedCogsVnd,
            f.expenses.rentVnd,
            f.expenses.payrollVnd,
            f.expenses.utilitiesVnd,
            f.expenses.otherVnd,
            f.promotionCostVnd,
            f.totalCostVnd,
            f.preTaxProfitVnd,
            f.estimatedTaxVnd,
            f.afterTaxProfitVnd,
            f.netMarginPercent,
          ];
          return {
            range: { from: data.fromMonth as string, to: data.toMonth as string },
            header: [
              query.groupBy === "month" ? "Tháng" : "Chi nhánh",
              "Số đơn",
              "Doanh thu gộp",
              "Giá vốn ước tính",
              "Mặt bằng",
              "Nhân sự",
              "Điện nước",
              "Khác",
              "Chi phí KM",
              "Tổng chi phí",
              "LN trước thuế",
              "Thuế ước tính",
              "LN sau thuế",
              "Biên %",
            ],
            rows: [
              ...data.rows.map((r) =>
                row(
                  "branch" in r ? r.branch.code : String((r as { month: string }).month),
                  r as Figures,
                ),
              ),
              row("Tổng cộng", data.totals),
            ],
          };
        }
        case "expenses": {
          const { items } = await expenses.listExpenses(context, {
            ...query,
            page: 1,
            pageSize: CSV_MAX_ROWS,
          });
          const range =
            query.from || query.to ? resolveRange(query, today) : { from: "all", to: today };
          return {
            range,
            header: [
              "Mã phiếu",
              "Ngày chi",
              "Chi nhánh",
              "Danh mục",
              "Mô tả",
              "Số tiền",
              "Trạng thái",
              "Người lập",
              "Người duyệt",
              "Đính kèm",
            ],
            rows: items.map((e) => [
              e.code,
              ddmmyyyy(e.expenseDate),
              e.branch.code,
              CATEGORY[e.category] ?? e.category,
              e.description,
              e.amountVnd,
              EXPENSE_STATUS[e.status] ?? e.status,
              e.createdBy?.name ?? "",
              e.reviewedBy?.name ?? "",
              e.attachmentName ?? "",
            ]),
          };
        }
      }
    },
  };
}

export type ExportService = ReturnType<typeof createExportService>;
