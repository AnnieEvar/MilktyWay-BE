import { z } from "zod";
import { dataResponse, jsonSchema, operation, schemaRef } from "../../../shared/http/openapi.js";
import * as schemas from "./report.schema.js";

// --- Response shapes (mirror application/*.service.ts) -------------------------------

const uuid = z.uuid();
const date = z.iso.datetime();
const vnd = z.number().int();
const pct = z.number().nullable();
const ref = z.object({ id: uuid, code: z.string(), name: z.string() });

const salesTotals = z.object({
  orderCount: z.number().int(),
  itemCount: z.number().int(),
  drinkCount: z.number().int(),
  drinksPerDay: z.number(),
  drinksPerOrder: z.number(),
  grossSalesVnd: vnd,
  memberDiscountVnd: vnd,
  promotionDiscountVnd: vnd,
  manualDiscountVnd: vnd.describe("M01: manual POS discounts."),
  discountVnd: vnd,
  discountRatePercent: z.number(),
  netSalesVnd: vnd.describe(
    "Gross − member, promotion and manual discounts − refunds; shipping excluded.",
  ),
  refundedVnd: vnd.describe(
    "Refunds (module PA) on the completed orders of the group, by the order's business date.",
  ),
  shippingFeeVnd: vnd,
  collectedVnd: vnd,
  averageOrderVnd: vnd,
  estimatedCogsVnd: vnd.describe(
    "Cost of goods: real cost of orders with stock issued at completion + gross of the others × cogsPercent.",
  ),
  actualCogsVnd: vnd.describe("The real-cost part of estimatedCogsVnd."),
  grossProfitVnd: vnd.describe("ESTIMATE: net − estimated COGS."),
  cancelledCount: z.number().int(),
  cancelledValueVnd: vnd,
  cancelRatePercent: z.number(),
});
const estimates = z.object({
  cogsSource: z
    .literal("ACTUAL_OR_ESTIMATED")
    .describe("Real cost of orders whose stock was issued at completion; cogsPercent of the rest."),
  cogsPercent: z.number(),
  taxPercent: z.number(),
});
const change = z.object({
  netSalesVnd: pct,
  orderCount: pct,
  averageOrderVnd: pct,
  drinkCount: pct,
  grossProfitVnd: pct,
  cancelRatePercent: pct,
});
const plFigures = z.object({
  orderCount: z.number().int(),
  grossSalesVnd: vnd,
  estimatedCogsVnd: vnd,
  expenses: z.object({
    rentVnd: vnd,
    payrollVnd: vnd,
    utilitiesVnd: vnd,
    otherVnd: vnd.describe("MAINTENANCE + WASTE + SUPPLIES."),
    totalVnd: vnd,
  }),
  promotionCostVnd: vnd.describe("Member + promotion discounts."),
  refundedVnd: vnd.describe("Refunds on completed orders (counted in totalCostVnd)."),
  totalCostVnd: vnd,
  preTaxProfitVnd: vnd,
  estimatedTaxVnd: vnd.describe("ESTIMATE per (branch, month) cell, then summed."),
  afterTaxProfitVnd: vnd,
  netMarginPercent: pct,
  breakEvenSalesVnd: vnd.nullable(),
  breakEvenPercent: pct,
});
const flags = z.array(z.enum(["LOSS", "LOW_MARGIN", "NO_EXPENSES", "BELOW_BREAK_EVEN"]));
const person = z.object({ id: uuid, name: z.string().nullable() }).nullable();
const expense = z.object({
  id: uuid,
  code: z.string().describe("PC-{branch}-{0001}"),
  branch: ref,
  category: z.enum(["RENT", "PAYROLL", "UTILITIES", "MAINTENANCE", "WASTE", "SUPPLIES"]),
  amountVnd: vnd,
  expenseDate: z.string(),
  description: z.string(),
  attachmentName: z.string().nullable(),
  attachmentFileId: uuid.nullable().describe("M06: download with GET /files/{id}."),
  attachment: z
    .object({
      fileId: uuid,
      name: z.string(),
      contentType: z.string(),
      sizeBytes: z.number().int(),
    })
    .nullable(),
  status: z.enum(["PENDING", "APPROVED", "REJECTED", "VOIDED"]),
  createdBy: person,
  reviewedBy: person,
  reviewedAt: date.nullable(),
  reviewNote: z.string().nullable(),
  voidedBy: person,
  voidedAt: date.nullable(),
  voidReason: z.string().nullable(),
  lockVersion: z.number().int(),
  createdAt: date,
  updatedAt: date,
});

const report = (data: z.ZodType) =>
  jsonSchema(
    z.object({
      data,
      meta: z.object({ generatedAt: date, filters: z.record(z.string(), z.unknown()) }),
    }),
  );

// --- Operations -------------------------------------------------------------------

const rpOperation = operation.bind(undefined, "RP - Reports");
type Options = NonNullable<Parameters<typeof operation>[3]>;
const write = (id: string, summary: string, options: Options = {}) =>
  rpOperation(id, summary, { browser: true, ...options });
const ID = [
  { name: "expenseId", in: "path", required: true, schema: { type: "string", format: "uuid" } },
];
const SCOPE =
  "reports.read (ADMIN, BRANCH_MANAGER). Branch managers only see their assigned branches (403 for another branchId). Sales count COMPLETED orders by business date (Vietnam).";
const LOCK = "Send the lockVersion read last; 409 RP_VERSION_CONFLICT (details.current) otherwise.";
const ATTACH =
  "attachmentFileId must be a READY file of purpose EXPENSE that the caller uploaded (POST /files?purpose=EXPENSE) and that no other voucher uses; 422 FILE_ATTACHMENT_INVALID otherwise. attachmentName defaults to the file name.";
const one = dataResponse(schemaRef("Expense"));

export const reportOpenApi = {
  schemas: {
    SalesTotals: jsonSchema(salesTotals),
    ProfitLossFigures: jsonSchema(plFigures),
    Expense: jsonSchema(expense),
  },
  paths: {
    "/api/v1/reports/dashboard": {
      get: rpOperation("getDashboard", "Dashboard (R1)", {
        query: schemas.dashboardQuerySchema,
        response: report(
          z.object({
            from: z.string(),
            to: z.string(),
            previous: z.object({ from: z.string(), to: z.string() }),
            current: salesTotals,
            prior: salesTotals,
            changePercent: change,
            openCount: z.number().int(),
            byChannel: z.array(
              z.object({
                channel: z.string(),
                orderCount: z.number().int(),
                netSalesVnd: vnd,
                sharePercent: z.number(),
              }),
            ),
            customers: z.object({
              orderCount: z.number().int(),
              returningMemberOrders: z.number().int(),
              newOrGuestOrders: z.number().int(),
            }),
            branches: z.array(
              z.object({
                branch: ref,
                netSalesVnd: vnd,
                orderCount: z.number().int(),
                priorNetSalesVnd: vnd,
                growthPercent: pct,
              }),
            ),
            attention: z.array(z.object({ branch: ref, flags })),
            estimates,
          }),
        ),
        description: `${SCOPE} range=today|week|month (week from Monday, month from the 1st, compared with the same first days before), or from/to. Charts use R2.`,
      }),
    },
    "/api/v1/reports/sales": {
      get: rpOperation("getSalesReport", "Sales report (R2)", {
        query: schemas.salesQuerySchema,
        response: report(
          z.object({
            totals: salesTotals,
            previous: z.object({ from: z.string(), to: z.string(), totals: salesTotals }),
            changePercent: change,
            groupBy: z.string(),
            rows: z
              .array(z.record(z.string(), z.unknown()))
              .describe(
                "key, label and SalesTotals per group; branch/channel rows add prior and growthPercent; splitBy=branch adds branches[].",
              ),
            cancelReasons: z.array(
              z.object({ reason: z.string(), count: z.number().int(), valueVnd: vnd }),
            ),
            estimates,
          }),
        ),
        description: `${SCOPE} At most 366 days (422 RP_RANGE_TOO_LONG). Time groups return every bucket, empty ones with zeros.`,
      }),
    },
    "/api/v1/reports/products": {
      get: rpOperation("getProductReport", "Best sellers (R3)", {
        query: schemas.productsQuerySchema,
        response: report(
          z.object({
            totals: z.object({ quantity: z.number().int(), netSalesVnd: vnd }),
            rows: z.array(z.record(z.string(), z.unknown())),
          }),
        ),
        description: `${SCOPE} groupBy=variant (default, "Name (Size L)"), product or category; trend compares with the previous period. netSalesVnd = grossSalesVnd − discountVnd − refundedVnd: a refund of an order is split over its lines by line value and capped at the item value.`,
      }),
    },
    "/api/v1/reports/promotions": {
      get: rpOperation("getPromotionReport", "Promotion campaigns (R4)", {
        query: schemas.promotionsQuerySchema,
        response: report(
          z.object({
            totals: z.record(z.string(), z.number()),
            rows: z.array(z.record(z.string(), z.unknown())),
            estimates,
          }),
        ),
        description: `${SCOPE} Campaign revenue = gross of the orders using the code; refundedVnd (refunds of those orders) is deducted from the profit; COGS and tax are estimates.`,
      }),
    },
    "/api/v1/reports/customers": {
      get: rpOperation("getCustomerReport", "Members (R5)", {
        query: schemas.customersQuerySchema,
        response: report(z.record(z.string(), z.unknown())),
        description: `${SCOPE} Tiers are current tiers; retention per ISO week = members with an earlier completed order / active members.`,
      }),
    },
    "/api/v1/reports/profit-loss": {
      get: rpOperation("getProfitLoss", "Profit and loss (R6)", {
        query: schemas.profitLossQuerySchema,
        response: report(
          z.object({
            fromMonth: z.string(),
            toMonth: z.string(),
            partial: z.boolean(),
            totals: plFigures,
            rows: z
              .array(z.record(z.string(), z.unknown()))
              .describe(
                "groupBy=branch: branch + figures + flags; groupBy=month: month, partial + figures.",
              ),
            estimates,
          }),
        ),
        description: `${SCOPE} Whole months (≤ 12). Costs are APPROVED expense vouchers by expense date.`,
      }),
    },
    "/api/v1/reports/export": {
      get: rpOperation("exportReport", "Export CSV (R9)", {
        query: z.object({
          report: z.enum([
            "sales",
            "products",
            "promotions",
            "customers",
            "profit-loss",
            "expenses",
            "orders",
          ]),
        }),
        description: `${SCOPE} text/csv UTF-8 with BOM. Other query parameters are those of the chosen report (orders: the S2 filters). At most 50 000 rows (422 RP_EXPORT_TOO_LARGE). Audited as REPORT_EXPORTED.`,
      }),
    },
    "/api/v1/expenses": {
      get: rpOperation("listExpenses", "List expense vouchers (E1)", {
        query: schemas.expenseListQuerySchema,
        response: dataResponse(schemaRef("Expense"), true),
        description:
          "reports.read. meta.summary totals the whole filter: `count` and `byStatus` count every voucher; `totalVnd` and `byCategory` sum APPROVED vouchers only (PENDING, REJECTED and VOIDED are not spending); `pendingTotalVnd` sums the vouchers waiting for approval; `amountByStatus` sums each status.",
      }),
      post: write("createExpense", "Create an expense voucher (E2)", {
        body: schemas.expenseCreateSchema,
        status: 201,
        response: one,
        description: `expenses.create. Branch managers create PENDING vouchers for their branch; the ADMIN's vouchers are APPROVED at once. 422 RP_EXPENSE_DATE_INVALID before 2026-01-01 or after today. ${ATTACH}`,
      }),
    },
    "/api/v1/expenses/{expenseId}": {
      patch: write("updateExpense", "Update a pending voucher (E3)", {
        parameters: ID,
        body: schemas.expenseUpdateSchema,
        response: one,
        description: `expenses.create. PENDING only (409 RP_INVALID_STATE); managers only their own vouchers. ${ATTACH} Another file id replaces the link and frees the old file; null unlinks it; the same id changes nothing. ${LOCK}`,
      }),
      delete: write("deleteExpense", "Delete a pending voucher (E4)", {
        parameters: ID,
        query: schemas.expenseDeleteQuerySchema,
        status: 204,
        description: `expenses.create. PENDING only. ${LOCK}`,
      }),
    },
    "/api/v1/expenses/{expenseId}/approve": {
      post: write("approveExpense", "Approve (E5)", {
        parameters: ID,
        body: schemas.approveSchema,
        response: one,
        description: `expenses.approve (ADMIN). PENDING → APPROVED. ${LOCK}`,
      }),
    },
    "/api/v1/expenses/{expenseId}/reject": {
      post: write("rejectExpense", "Reject (E6)", {
        parameters: ID,
        body: schemas.rejectSchema,
        response: one,
        description: `expenses.approve. PENDING → REJECTED, note required. ${LOCK}`,
      }),
    },
    "/api/v1/expenses/{expenseId}/void": {
      post: write("voidExpense", "Void an approved voucher (E7)", {
        parameters: ID,
        body: schemas.voidSchema,
        response: one,
        description: `expenses.approve. APPROVED → VOIDED, reason required. ${LOCK}`,
      }),
    },
  },
};
