/** Data access of invoices (OR-3, doc/modules/order/07-stock-and-invoices.md §4). */

export interface Buyer {
  name: string | null;
  taxCode: string | null;
  address: string | null;
  email: string | null;
}

export interface InvoiceRecord {
  id: string;
  code: string;
  orderId: string;
  orderCode: string;
  branch: { id: string; code: string; name: string; address: string; phone: string | null };
  issuedAt: Date;
  issuedBy: { id: string; fullName: string };
  buyer: Buyer;
  subtotalVnd: number;
  discountVnd: number;
  shippingFeeVnd: number;
  totalVnd: number;
  /** Live from PA: refunds of the order's payments. */
  refundedVnd: number;
  paymentStatus: string;
  customer: { name: string | null; phone: string | null; tier: string | null };
}

export interface InvoiceFilter {
  branchIds: string[] | null;
  from?: string | undefined;
  to?: string | undefined;
  q?: string | undefined;
  page: number;
  pageSize: number;
}

export interface NewInvoice {
  orderId: string;
  branchId: string;
  branchCode: string;
  issuedAt: Date;
  issuedById: string;
  buyer: Buyer;
  subtotalVnd: number;
  discountVnd: number;
  shippingFeeVnd: number;
  totalVnd: number;
}

export interface InvoiceRepository {
  findByOrder(orderId: string): Promise<InvoiceRecord | null>;
  find(idOrCode: string): Promise<InvoiceRecord | null>;
  list(filter: InvoiceFilter): Promise<{ items: InvoiceRecord[]; total: number }>;
  /** Allocates the next number of the branch and inserts; null when the order already has one. */
  create(input: NewInvoice): Promise<InvoiceRecord | null>;
}
