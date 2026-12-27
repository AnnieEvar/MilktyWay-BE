import { orderRequirements } from "../../order/application/kitchen-guide.js";
import { scaled } from "../../inventory/domain/stock.js";
import { z } from "zod";
import type { AuthContext } from "../../../shared/application/auth-context.js";
import { forbidden, notFound } from "../../../shared/application/errors.js";
import {
  hasPermission,
  assertBranchPermission,
  type Principal,
  type Permission,
} from "../../auth-users/index.js";
import type { OrderRecord } from "../../order/index.js";
import { scopeBranchIds } from "../../order/application/order.deps.js";
import { itemsOf } from "../../order/application/order.service.js";
import { assertOrderable, memberOf, priceOrder } from "../../order/application/order-pricing.js";
import { orderCode, businessDate, requestHash } from "../../order/domain/identity.js";
import type { CustomerReturnStockItems } from "../../inventory/index.js";
import { assertCashTender, paError } from "../domain/payment.js";
import * as s from "../domain/sales-return.js";
import type { PaymentWork, PaymentUnitOfWork, PaymentShift } from "./ports/payment.repository.js";
import type { PaymentAccess } from "./payment.service.js";

type Staff = Extract<Principal, { kind: "STAFF" }>;
type Complete = z.infer<typeof s.complete>;
const storedLines = z.array(s.returnLine.extend({ amountVnd: z.int().nonnegative() }));
const conflict = () =>
  paError("PA_RETURN_CHANGED", "Reload the return and check the available quantity and amount.");

async function balances(repo: PaymentWork, order: OrderRecord, excludeId?: string) {
  const documents = await repo.returns.active(order.id, excludeId);
  const used = documents.flatMap((doc) =>
    storedLines.parse(doc.lines).map((line) => ({ ...line, status: doc.status })),
  );
  const payments = await Promise.all(
    order.payments
      .filter((p) => p.status === "SUCCEEDED")
      .map(async (p) => ({
        ...p,
        available:
          p.amountVnd -
          (await repo.payments.refunds(p.id)).reduce((sum, r) => sum + r.amountVnd, 0),
      })),
  );
  const remainingPaid = Math.max(
    0,
    payments.reduce((sum, p) => sum + p.available, 0) -
      documents
        .filter((d) => d.status === "APPROVED")
        .reduce((sum, d) => sum + d.returnValueVnd, 0),
  );
  const items = order.items.map((item) => {
    const previous = used.filter((l) => l.orderItemId === item.id);
    const quantity = (status: string) =>
      previous.filter((l) => l.status === status).reduce((sum, l) => sum + l.quantity, 0);
    const returnedQuantity = quantity("COMPLETED");
    const reservedQuantity = quantity("APPROVED");
    const remainingQuantity = item.quantity - returnedQuantity - reservedQuantity;
    const lineBalance =
      item.lineTotalVnd - item.discountVnd - previous.reduce((sum, l) => sum + l.amountVnd, 0);
    return {
      orderItemId: item.id,
      productName: item.productName,
      sku: item.sku,
      purchasedQuantity: item.quantity,
      returnedQuantity,
      reservedQuantity,
      remainingQuantity,
      lineBalance,
      maxRefundVnd: remainingQuantity ? Math.min(remainingPaid, lineBalance) : 0,
    };
  });
  return { items, payments, remainingPaid };
}

function valueLines(
  balance: Awaited<ReturnType<typeof balances>>,
  lines: z.infer<typeof s.returnLine>[],
) {
  let available = balance.remainingPaid;
  return lines.map((line) => {
    const item = balance.items.find((i) => i.orderItemId === line.orderItemId);
    if (!item || item.remainingQuantity < line.quantity) throw conflict();
    const amountVnd = Math.min(
      available,
      Math.round((item.lineBalance * line.quantity) / item.remainingQuantity),
    );
    available -= amountVnd;
    return { ...line, amountVnd };
  });
}
async function validateRestock(
  repo: PaymentWork,
  order: OrderRecord,
  lines: z.infer<typeof storedLines>,
  stockItems: CustomerReturnStockItems,
) {
  const selected = lines.filter((line) => line.disposition === "RESTOCK");
  if (!selected.length && !stockItems.length) return;
  const invalid = () =>
    paError(
      "PA_RETURN_STOCK_INVALID",
      "Check the inspected lots and quantities for the selected lines.",
      422,
    );
  if (!selected.length || !stockItems.length) throw invalid();
  const items = selected.map((line) => {
    const item = order.items.find((item) => item.id === line.orderItemId);
    if (!item) throw invalid();
    return { ...item, quantity: line.quantity };
  });
  const requirements = await orderRequirements(
    repo.orders,
    { ...order, items },
    order.completedAt ?? order.createdAt,
  );
  const remaining = new Map(
    requirements.totals.map((item) => [item.inventoryItemId, scaled(item.quantity, 3)]),
  );
  const lots = await repo.stockLotItems(stockItems.map((item) => item.lotId));
  for (const item of stockItems) {
    const lot = lots.find((lot) => lot.id === item.lotId);
    if (!lot) throw invalid();
    const left = (remaining.get(lot.inventoryItemId) ?? 0n) - scaled(item.quantity, 3);
    if (left < 0n) throw invalid();
    remaining.set(lot.inventoryItemId, left);
  }
}

async function replacementQuote(
  repo: PaymentWork,
  order: OrderRecord,
  lines: z.infer<typeof s.replacementLines>,
  at: Date,
) {
  const customer =
    order.customerId && order.customerPhone
      ? await repo.orders.findCustomerByPhone(order.customerPhone)
      : null;
  const member =
    customer?.id === order.customerId ? await memberOf(repo.orders, customer, at) : null;
  const quote = await priceOrder(repo.orders, {
    branchId: order.branchId,
    channel: "COUNTER",
    lines,
    member,
    at,
    shipping: { feeVnd: 0, freeFromVnd: 0 },
  });
  assertOrderable(quote, quote.totals.totalVnd);
  return quote;
}

async function createReplacement(
  repo: PaymentWork,
  order: OrderRecord,
  staff: Staff,
  shift: PaymentShift,
  doc: { id: string; replacementLines: unknown; replacementValueVnd: number },
  payment: NonNullable<Complete["replacementPayment"]>,
  now: Date,
) {
  const lines = s.replacementLines.parse(doc.replacementLines);
  const quote = await replacementQuote(repo, order, lines, now);
  const total = doc.replacementValueVnd;
  assertOrderable(quote, total);
  const date = businessDate(now);
  const seq = await repo.orders.nextSequence(order.branchId, date);
  const cash =
    payment.method === "CASH"
      ? assertCashTender(total, payment.tenderedVnd)
      : { tenderedVnd: null, changeVnd: null };
  return repo.orders.createOrder({
    code: orderCode(order.branch.code, date, seq),
    queueNumber: seq,
    businessDate: date,
    branchId: order.branchId,
    channel: "COUNTER",
    status: "CONFIRMED",
    paymentMethod: payment.method,
    paymentStatus: "PAID",
    customerId: order.customerId,
    customerName: order.customerName,
    customerPhone: order.customerPhone,
    memberTier: quote.member?.tier ?? null,
    recipientName: null,
    recipientPhone: null,
    deliveryAddress: null,
    note: doc.id,
    subtotalVnd: quote.totals.subtotalVnd,
    memberDiscountVnd: quote.totals.memberDiscountVnd,
    promotionDiscountVnd: 0,
    shippingFeeVnd: 0,
    totalVnd: total,
    terminalId: shift.terminalId,
    shiftId: shift.id,
    createdById: staff.user.id,
    idempotencyKey: "exchange:" + doc.id,
    requestHash: doc.id,
    confirmDueAt: null,
    confirmedAt: now,
    createdAt: now,
    items: itemsOf(quote, lines),
    event: {
      actorType: "STAFF",
      actorId: staff.user.id,
      reason: "CUSTOMER_EXCHANGE",
      note: doc.id,
    },
    payment: total
      ? {
          method: payment.method,
          amountVnd: total,
          ...cash,
          shiftId: shift.id,
          createdById: staff.user.id,
          at: now,
        }
      : null,
    promotions: [],
  });
}

export function createReturnService(
  deps: {
    unitOfWork: PaymentUnitOfWork;
    identity: { me(context: AuthContext): Promise<Principal> };
    clock: () => Date;
  },
  refund: (
    repos: PaymentWork,
    access: PaymentAccess,
    paymentId: string,
    key: string,
    input: { amountVnd: number; reason: string; shiftId?: string | undefined },
    doc: { id: string; items: CustomerReturnStockItems },
  ) => Promise<{ refund: { id: string } }>,
  shiftFor: (
    repo: PaymentWork,
    staff: Staff,
    order: OrderRecord,
    id: string | undefined,
  ) => Promise<PaymentShift>,
) {
  async function actor(context: AuthContext, permission: Permission) {
    const principal = await deps.identity.me(context);
    if (principal.kind !== "STAFF" || !hasPermission(principal, permission)) throw forbidden();
    return principal;
  }
  async function source(repo: PaymentWork, staff: Staff, id: string) {
    const order = await repo.orders.findOrder(id);
    if (
      !order ||
      (staff.user.role !== "ADMIN" &&
        !staff.user.assignments.some((a) => a.branchId === order.branchId))
    )
      throw notFound();
    return order;
  }
  function eligible(order: OrderRecord) {
    if (
      order.status !== "COMPLETED" ||
      !["PAID", "PARTIALLY_REFUNDED"].includes(order.paymentStatus)
    )
      throw paError("PA_RETURN_NOT_ALLOWED", "Select a completed, paid order.");
  }
  async function load(repo: PaymentWork, staff: Staff, id: string) {
    const doc = await repo.returns.find(id);
    if (!doc) throw notFound();
    return { doc, order: await source(repo, staff, doc.orderId) };
  }
  return {
    async returnableItems(context: AuthContext, id: string) {
      const staff = await actor(context, "orders.read");
      return deps.unitOfWork.run(async (repo) => {
        const order = await source(repo, staff, id);
        if (order.status !== "COMPLETED")
          throw paError("PA_RETURN_NOT_ALLOWED", "Select a completed order.");
        return (await balances(repo, order)).items;
      });
    },
    async createReturn(
      context: AuthContext,
      input: z.infer<typeof s.createReturn>,
      idempotencyKey: string,
    ) {
      const staff = await actor(context, "payments.collect");
      const hash = requestHash(`staff:${staff.user.id}`, input);
      return deps.unitOfWork.run(async (repo) => {
        const existing = await repo.returns.byKey(idempotencyKey);
        if (existing) {
          if (existing.requestHash !== hash)
            throw paError(
              "PA_RETURN_IDEMPOTENCY_CONFLICT",
              "Use a new key for a different return request.",
            );
          await source(repo, staff, existing.orderId);
          return { document: existing, created: false };
        }
        const order = await source(repo, staff, input.orderId);
        eligible(order);
        const lines = valueLines(await balances(repo, order), input.lines);
        const replacement = input.replacementLines;
        const replacementValueVnd = replacement
          ? (await replacementQuote(repo, order, replacement, deps.clock())).totals.totalVnd
          : 0;
        const document = await repo.returns.create({
          idempotencyKey,
          requestHash: hash,
          orderId: order.id,
          mode: input.mode,
          reason: input.reason,
          createdById: staff.user.id,
          lines,
          replacementLines: (replacement ?? []).map((line) => ({
            variantId: line.variantId,
            quantity: line.quantity,
            note: line.note,
            options: line.options.map((o) => ({
              optionValueId: o.optionValueId,
              ...(o.quantity ? { quantity: o.quantity } : {}),
            })),
          })),
          returnValueVnd: lines.reduce((sum, l) => sum + l.amountVnd, 0),
          replacementValueVnd,
        });
        await repo.returns.audit({
          actorId: staff.user.id,
          targetId: document.id,
          branchId: order.branchId,
          action: "SALES_RETURN_CREATED",
          reason: input.reason,
          details: {
            orderId: order.id,
            status: document.status,
            lockVersion: document.lockVersion,
            returnValueVnd: document.returnValueVnd,
          },
        });
        return { document, created: true };
      });
    },
    async listReturns(context: AuthContext, q: z.infer<typeof s.returnList>) {
      const staff = await actor(context, "orders.read");
      const branches = scopeBranchIds(staff, q.branchId);
      return deps.unitOfWork.run((repo) =>
        repo.returns.list(
          { ...q, branchIds: branches, id: q.code?.slice(3) ?? q.id },
          q.page,
          q.pageSize,
        ),
      );
    },
    async getReturn(context: AuthContext, id: string) {
      const staff = await actor(context, "orders.read");
      return deps.unitOfWork.run(async (repo) => {
        const { doc } = await load(repo, staff, id);
        return {
          ...doc,
          stockMovements: await repo.returnMovements(id),
          history: await repo.returns.history(id),
        };
      });
    },
    async decideReturn(context: AuthContext, id: string, input: z.infer<typeof s.decision>) {
      const staff = await actor(context, "payments.refund");
      return deps.unitOfWork.run(async (repo) => {
        const { doc, order } = await load(repo, staff, id);
        if (
          (doc.status !== "PENDING" &&
            !(doc.status === "APPROVED" && input.decision === "REJECT")) ||
          doc.lockVersion !== input.lockVersion
        )
          throw conflict();
        const approve = input.decision === "APPROVE";
        if (approve) {
          eligible(order);
          const lines = storedLines.parse(doc.lines);
          const current = valueLines(await balances(repo, order), lines);
          if (current.some((line, i) => line.amountVnd !== lines[i]?.amountVnd)) throw conflict();
        }
        const updated = await repo.returns.update(id, input.lockVersion, {
          status: approve ? "APPROVED" : "REJECTED",
          decidedById: staff.user.id,
          decidedAt: deps.clock(),
          decisionReason: input.reason,
        });
        await repo.returns.audit({
          actorId: staff.user.id,
          targetId: id,
          branchId: order.branchId,
          action: approve ? "SALES_RETURN_APPROVED" : "SALES_RETURN_REJECTED",
          reason: input.reason,
          details: {
            orderId: order.id,
            fromStatus: doc.status,
            status: updated.status,
            lockVersion: updated.lockVersion,
          },
        });
        return updated;
      });
    },
    async completeReturn(context: AuthContext, id: string, input: Complete) {
      const staff = await actor(context, "payments.refund");
      return deps.unitOfWork.run(async (repo) => {
        const { doc, order } = await load(repo, staff, id);
        if (doc.status === "COMPLETED") return doc;
        if (doc.status !== "APPROVED" || doc.lockVersion !== input.lockVersion) throw conflict();
        eligible(order);
        const lines = storedLines.parse(doc.lines);
        const balance = await balances(repo, order, id);
        if (doc.returnValueVnd > balance.remainingPaid) throw conflict();
        await validateRestock(repo, order, lines, input.stockItems);
        let replacementOrderId = null;
        const now = deps.clock();
        if (doc.mode === "EXCHANGE") {
          assertBranchPermission(staff, "payments.collect", order.branchId);
          if (!input.replacementPayment)
            throw paError(
              "PA_EXCHANGE_PAYMENT_REQUIRED",
              "Confirm payment for the replacement order.",
              422,
            );
          const shift = await shiftFor(repo, staff, order, input.shiftId);
          replacementOrderId = await createReplacement(
            repo,
            order,
            staff,
            shift,
            doc,
            input.replacementPayment,
            now,
          );
        }
        let remaining = doc.returnValueVnd;
        const refundIds: string[] = [];
        for (const payment of balance.payments) {
          const amountVnd = Math.min(payment.available, remaining);
          if (amountVnd <= 0) continue;
          const result = await refund(
            repo,
            { context },
            payment.id,
            "return:" + id + ":" + payment.id,
            { amountVnd, reason: doc.reason, shiftId: input.shiftId },
            { id, items: input.stockItems },
          );
          refundIds.push(result.refund.id);
          remaining -= amountVnd;
        }
        if (remaining) throw conflict();
        if (!refundIds.length)
          await repo.postReturnStock({
            returnId: id,
            orderId: order.id,
            branchId: order.branchId,
            actorId: staff.user.id,
            reason: doc.reason,
            items: input.stockItems,
            now,
          });
        const updated = await repo.returns.update(id, input.lockVersion, {
          status: "COMPLETED",
          completedById: staff.user.id,
          completedAt: now,
          refundIds,
          replacementOrderId,
        });
        await repo.returns.audit({
          actorId: staff.user.id,
          targetId: id,
          branchId: order.branchId,
          action: "SALES_RETURN_COMPLETED",
          reason: doc.reason,
          details: {
            orderId: order.id,
            status: updated.status,
            lockVersion: updated.lockVersion,
            refundIds,
            replacementOrderId,
          },
        });
        return updated;
      });
    },
  };
}
