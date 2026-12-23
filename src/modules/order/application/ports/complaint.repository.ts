/** Complaints about an order (B05, doc/modules/order/08-complaints.md). Implemented with Prisma. */

export const complaintCategories = [
  "PRODUCT_QUALITY",
  "WRONG_ITEM",
  "MISSING_ITEM",
  "DELIVERY",
  "SERVICE",
  "PAYMENT",
  "OTHER",
] as const;
export type ComplaintCategory = (typeof complaintCategories)[number];
export type ComplaintStatus = "OPEN" | "RESOLVED" | "REJECTED";

export interface ComplaintRecord {
  id: string;
  customerId: string;
  order: { id: string; code: string; status: string };
  branch: { id: string; code: string; name: string };
  customer: { name: string | null; phone: string };
  category: ComplaintCategory;
  content: string;
  status: ComplaintStatus;
  response: string | null;
  respondedBy: { id: string; fullName: string } | null;
  respondedAt: Date | null;
  lockVersion: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface ComplaintFilter {
  customerId?: string;
  branchIds?: string[] | null;
  status?: ComplaintStatus | undefined;
  orderId?: string | undefined;
  page: number;
  pageSize: number;
}

export interface ComplaintRepository {
  list(filter: ComplaintFilter): Promise<{ items: ComplaintRecord[]; total: number }>;
  find(id: string): Promise<ComplaintRecord | null>;
  /** Null when the order already has an OPEN complaint (checked in the same transaction). */
  create(input: {
    customerId: string;
    orderId: string;
    branchId: string;
    category: ComplaintCategory;
    content: string;
  }): Promise<ComplaintRecord | null>;
  /** Conditional on the lock version and OPEN status; false when it changed meanwhile. */
  respond(
    id: string,
    lockVersion: number,
    input: { status: "RESOLVED" | "REJECTED"; response: string; respondedBy: string; at: Date },
  ): Promise<boolean>;
}
