/** Complaints about an order, B05 (doc/modules/order/08-complaints.md). */
import { AppError, forbidden, notFound } from "../../../shared/application/errors.js";
import type { AuthContext } from "../../../shared/application/auth-context.js";
import { orError } from "../domain/order.js";
import { assertOrderInScope, requireStaff, scopeBranchIds, type OrderDeps } from "./order.deps.js";
import type {
  ComplaintCategory,
  ComplaintRecord,
  ComplaintStatus,
} from "./ports/complaint.repository.js";

/** BR-C02: a complaint follows a finished order. */
const COMPLAINABLE = new Set(["COMPLETED", "CANCELLED"]);

/** Customer view: no staff identity, only the branch's answer. */
export function customerComplaintView(complaint: ComplaintRecord) {
  return {
    id: complaint.id,
    order: { id: complaint.order.id, code: complaint.order.code },
    branch: complaint.branch,
    category: complaint.category,
    content: complaint.content,
    status: complaint.status,
    response: complaint.response,
    respondedAt: complaint.respondedAt,
    createdAt: complaint.createdAt,
  };
}

export function staffComplaintView(complaint: ComplaintRecord) {
  return {
    ...customerComplaintView(complaint),
    order: complaint.order,
    customer: complaint.customer,
    respondedBy: complaint.respondedBy,
    lockVersion: complaint.lockVersion,
    updatedAt: complaint.updatedAt,
  };
}

export function createComplaintService(deps: OrderDeps) {
  const { repository, complaints, clock } = deps;

  /** BR-C01: a full customer session (not an order lookup). */
  async function customer(context: AuthContext) {
    const principal = await deps.identity.me(context);
    if (principal.kind !== "CUSTOMER") throw forbidden();
    return principal.customer;
  }

  return {
    // --- K1 -------------------------------------------------------------------
    async createComplaint(
      context: AuthContext,
      input: { orderId: string; category: ComplaintCategory; content: string },
    ) {
      const me = await customer(context);
      const order = await repository.findOrder(input.orderId);
      // Another customer's order reads as missing, like GET /customers/me/orders/:id.
      if (!order || (order.customerId !== me.id && order.recipientPhone !== me.phone))
        throw notFound();
      if (!COMPLAINABLE.has(order.status))
        throw orError(
          409,
          "OR_COMPLAINT_NOT_ALLOWED",
          "Chỉ gửi khiếu nại cho đơn đã hoàn tất hoặc đã hủy.",
        );
      const created = await complaints.create({
        customerId: me.id,
        orderId: order.id,
        branchId: order.branchId,
        category: input.category,
        content: input.content,
      });
      if (!created)
        throw orError(409, "OR_COMPLAINT_OPEN", "Đơn này đang có một khiếu nại chờ xử lý.");
      return customerComplaintView(created);
    },

    // --- K2, K3 ---------------------------------------------------------------
    async myComplaints(context: AuthContext, query: { page: number; pageSize: number }) {
      const me = await customer(context);
      const result = await complaints.list({ ...query, customerId: me.id });
      return { items: result.items.map(customerComplaintView), total: result.total };
    },
    async myComplaint(context: AuthContext, id: string) {
      const me = await customer(context);
      const complaint = await complaints.find(id);
      if (!complaint || complaint.customerId !== me.id) throw notFound();
      return customerComplaintView(complaint);
    },

    // --- K4–K6 staff ----------------------------------------------------------
    async listComplaints(
      context: AuthContext,
      query: {
        branchId?: string | undefined;
        status?: ComplaintStatus | undefined;
        orderId?: string | undefined;
        page: number;
        pageSize: number;
      },
    ) {
      const principal = await requireStaff(deps, context, "complaints.handle");
      const { branchId, ...rest } = query;
      const result = await complaints.list({
        ...rest,
        branchIds: scopeBranchIds(principal, branchId),
      });
      return { items: result.items.map(staffComplaintView), total: result.total };
    },
    async getComplaint(context: AuthContext, id: string) {
      const principal = await requireStaff(deps, context, "complaints.handle");
      const complaint = await complaints.find(id);
      if (!complaint) throw notFound();
      assertOrderInScope(principal, complaint.branch.id);
      return staffComplaintView(complaint);
    },
    async respondComplaint(
      context: AuthContext,
      id: string,
      input: { status: "RESOLVED" | "REJECTED"; response: string; lockVersion: number },
    ) {
      const principal = await requireStaff(deps, context, "complaints.handle");
      const complaint = await complaints.find(id);
      if (!complaint) throw notFound();
      assertOrderInScope(principal, complaint.branch.id);
      if (complaint.status !== "OPEN")
        throw orError(409, "OR_COMPLAINT_CLOSED", "Khiếu nại đã được xử lý.");
      const done = await complaints.respond(id, input.lockVersion, {
        status: input.status,
        response: input.response,
        respondedBy: principal.user.id,
        at: clock(),
      });
      if (!done)
        throw new AppError(409, "OR_VERSION_CONFLICT", "Khiếu nại vừa được cập nhật.", {
          current: (await complaints.find(id))?.lockVersion,
        });
      const updated = await complaints.find(id);
      if (!updated) throw notFound();
      return staffComplaintView(updated);
    },
  };
}
