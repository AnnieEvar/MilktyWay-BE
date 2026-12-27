/** Invoices of paid orders, OR-3 (doc/modules/order/07-stock-and-invoices.md §4). */
import { AppError, notFound } from "../../../shared/application/errors.js";
import type { AuthContext } from "../../../shared/application/auth-context.js";
import { isUuid } from "../domain/identity.js";
import { assertOrderInScope, requireStaff, scopeBranchIds, type OrderDeps } from "./order.deps.js";
import type { Buyer, InvoiceFilter, InvoiceRecord } from "./ports/invoice.repository.js";
import { staffOrderView } from "./views.js";

const INVOICEABLE = new Set(["PAID", "PARTIALLY_REFUNDED", "REFUNDED"]);

/** `Invoice` (07 §4). */
export function invoiceView(invoice: InvoiceRecord) {
  return {
    id: invoice.id,
    code: invoice.code,
    orderId: invoice.orderId,
    orderCode: invoice.orderCode,
    branch: invoice.branch,
    issuedAt: invoice.issuedAt,
    issuedBy: invoice.issuedBy,
    buyer: invoice.buyer,
    customer: invoice.customer,
    subtotalVnd: invoice.subtotalVnd,
    discountVnd: invoice.discountVnd,
    shippingFeeVnd: invoice.shippingFeeVnd,
    totalVnd: invoice.totalVnd,
    refundedVnd: invoice.refundedVnd,
    netTotalVnd: invoice.totalVnd - invoice.refundedVnd,
    paymentStatus: invoice.paymentStatus,
  };
}

export function createInvoiceService(deps: OrderDeps) {
  const { repository, invoices, clock } = deps;

  async function inScope(context: AuthContext, invoice: InvoiceRecord | null) {
    const principal = await requireStaff(deps, context, "orders.read");
    if (!invoice) throw notFound();
    assertOrderInScope(principal, invoice.branch.id);
    return invoice;
  }

  return {
    // --- I1 ------------------------------------------------------------------
    async issueInvoice(context: AuthContext, orderIdOrCode: string, buyer: Buyer) {
      const principal = await requireStaff(deps, context, "invoices.issue");
      const orderId = isUuid(orderIdOrCode)
        ? orderIdOrCode
        : await repository.findOrderIdByCode(orderIdOrCode);
      const order = orderId ? await repository.findOrder(orderId) : null;
      if (!order) throw notFound();
      assertOrderInScope(principal, order.branchId);
      const existing = await invoices.findByOrder(order.id);
      if (existing) return { invoice: invoiceView(existing), created: false };
      if (order.status === "CANCELLED" || !INVOICEABLE.has(order.paymentStatus))
        throw new AppError(
          409,
          "OR_NOT_INVOICEABLE",
          "Chỉ xuất hóa đơn cho đơn đã thanh toán và chưa hủy.",
        );
      const created = await invoices.create({
        orderId: order.id,
        branchId: order.branchId,
        branchCode: order.branch.code,
        issuedAt: clock(),
        issuedById: principal.user.id,
        buyer,
        subtotalVnd: order.subtotalVnd,
        discountVnd: order.memberDiscountVnd + order.promotionDiscountVnd + order.manualDiscountVnd,
        shippingFeeVnd: order.shippingFeeVnd,
        totalVnd: order.totalVnd,
      });
      const invoice = created ?? (await invoices.findByOrder(order.id));
      if (!invoice) throw notFound();
      return { invoice: invoiceView(invoice), created: created !== null };
    },

    // --- I2 ------------------------------------------------------------------
    async listInvoices(
      context: AuthContext,
      query: Omit<InvoiceFilter, "branchIds"> & { branchId?: string | undefined },
    ) {
      const principal = await requireStaff(deps, context, "orders.read");
      const { branchId, ...rest } = query;
      const result = await invoices.list({
        ...rest,
        branchIds: scopeBranchIds(principal, branchId),
      });
      return { items: result.items.map(invoiceView), total: result.total };
    },

    // --- I3 ------------------------------------------------------------------
    async getInvoice(context: AuthContext, idOrCode: string) {
      const invoice = await inScope(context, await invoices.find(idOrCode));
      const order = await repository.findOrder(invoice.orderId);
      if (!order) throw notFound();
      return { ...invoiceView(invoice), order: staffOrderView(order) };
    },

    // --- I4 ------------------------------------------------------------------
    async orderInvoice(context: AuthContext, orderId: string) {
      return invoiceView(await inScope(context, await invoices.findByOrder(orderId)));
    },
  };
}
