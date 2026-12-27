import { z } from "zod";
import { orderListQuerySchema } from "../../order/http/order.schema.js";
import { expenseCategories } from "../domain/profit-loss.js";

export const idSchema = z.uuid();

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const isoMonth = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
const channel = z.enum(["COUNTER", "TAKEAWAY", "ONLINE"]);
const range = { from: isoDate.optional(), to: isoDate.optional(), branchId: z.uuid().optional() };
const page = {
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
};
const lockVersion = z.number().int().min(0);
const category = z.enum(expenseCategories);
const expenseStatus = z.enum(["PENDING", "APPROVED", "REJECTED", "VOIDED"]);

// --- Reports ----------------------------------------------------------------
export const dashboardQuerySchema = z
  .object({ ...range, range: z.enum(["today", "week", "month"]).default("today") })
  .strict();
export const salesQuerySchema = z
  .object({
    ...range,
    channel: channel.optional(),
    groupBy: z
      .enum(["hour", "day", "week", "month", "quarter", "branch", "channel", "shift"])
      .default("day"),
    splitBy: z.enum(["branch"]).optional(),
  })
  .strict();
export const productsQuerySchema = z
  .object({
    ...range,
    channel: channel.optional(),
    groupBy: z.enum(["variant", "product", "category"]).default("variant"),
    categoryId: z.uuid().optional(),
    sort: z.enum(["-quantity", "-netSales"]).default("-quantity"),
    limit: z.coerce.number().int().min(1).max(200).default(5),
  })
  .strict();
export const promotionsQuerySchema = z.object(range).strict();
export const customersQuerySchema = z
  .object({ ...range, limit: z.coerce.number().int().min(1).max(100).default(20) })
  .strict();
export const profitLossQuerySchema = z
  .object({
    fromMonth: isoMonth.optional(),
    toMonth: isoMonth.optional(),
    branchId: z.uuid().optional(),
    groupBy: z.enum(["branch", "month"]).default("branch"),
  })
  .strict();

// --- Expenses ---------------------------------------------------------------
export const expenseListQuerySchema = z
  .object({
    branchId: z.uuid().optional(),
    category: category.optional(),
    status: expenseStatus.optional(),
    from: isoDate.optional(),
    to: isoDate.optional(),
    q: z.string().trim().min(1).max(100).optional(),
    ...page,
  })
  .strict();
const expenseFields = {
  category,
  amountVnd: z.number().int().min(1000).max(10_000_000_000),
  expenseDate: isoDate,
  description: z.string().trim().min(3).max(500),
  attachmentName: z.string().trim().min(1).max(200).nullable().optional(),
  attachmentFileId: z.uuid().nullable().optional(),
};
export const expenseCreateSchema = z.object({ branchId: z.uuid(), ...expenseFields }).strict();
export const expenseUpdateSchema = z
  .object({
    category: expenseFields.category.optional(),
    amountVnd: expenseFields.amountVnd.optional(),
    expenseDate: expenseFields.expenseDate.optional(),
    description: expenseFields.description.optional(),
    attachmentName: expenseFields.attachmentName,
    attachmentFileId: expenseFields.attachmentFileId,
    lockVersion,
  })
  .strict();
export const expenseDeleteQuerySchema = z
  .object({ lockVersion: z.coerce.number().int().min(0) })
  .strict();
export const approveSchema = z
  .object({ lockVersion, note: z.string().trim().max(500).optional() })
  .strict();
export const rejectSchema = z
  .object({ lockVersion, note: z.string().trim().min(3).max(500) })
  .strict();
export const voidSchema = z
  .object({ lockVersion, reason: z.string().trim().min(3).max(500) })
  .strict();

// --- Export -----------------------------------------------------------------
const orderFilters = orderListQuerySchema.omit({ sort: true, page: true, pageSize: true });
export const exportQuerySchema = z.discriminatedUnion("report", [
  salesQuerySchema.extend({ report: z.literal("sales") }),
  productsQuerySchema.extend({
    report: z.literal("products"),
    limit: z.coerce.number().int().min(1).max(50_000).default(50_000),
  }),
  promotionsQuerySchema.extend({ report: z.literal("promotions") }),
  customersQuerySchema.extend({
    report: z.literal("customers"),
    limit: z.coerce.number().int().min(1).max(5000).default(5000),
  }),
  profitLossQuerySchema.extend({ report: z.literal("profit-loss") }),
  expenseListQuerySchema.omit({ page: true, pageSize: true }).extend({
    report: z.literal("expenses"),
    page: z.literal(1).default(1),
    pageSize: z.literal(50_000).default(50_000),
  }),
  orderFilters.extend({ report: z.literal("orders") }),
]);
