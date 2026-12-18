import type { Request, Response } from "express";
import { unauthorized } from "../../../shared/application/errors.js";
import type { AuthContext } from "../../../shared/application/auth-context.js";
import type { ReportServices } from "../index.js";
import * as schemas from "./report.schema.js";

const context = (res: Response): AuthContext => {
  if (!res.locals.auth) throw unauthorized();
  return res.locals.auth;
};
const id = (req: Request) => schemas.idSchema.parse(req.params.expenseId);
const reply = (res: Response, result: { data: unknown; filters: unknown }) =>
  res.json({ data: result.data, meta: { generatedAt: new Date(), filters: result.filters } });

export function createReportController({ reports, expenses, exports }: ReportServices) {
  return {
    async dashboard(req: Request, res: Response) {
      reply(
        res,
        await reports.dashboard(context(res), schemas.dashboardQuerySchema.parse(req.query)),
      );
    },
    async sales(req: Request, res: Response) {
      reply(res, await reports.sales(context(res), schemas.salesQuerySchema.parse(req.query)));
    },
    async products(req: Request, res: Response) {
      reply(
        res,
        await reports.products(context(res), schemas.productsQuerySchema.parse(req.query)),
      );
    },
    async promotions(req: Request, res: Response) {
      reply(
        res,
        await reports.promotions(context(res), schemas.promotionsQuerySchema.parse(req.query)),
      );
    },
    async customers(req: Request, res: Response) {
      reply(
        res,
        await reports.customers(context(res), schemas.customersQuerySchema.parse(req.query)),
      );
    },
    async profitLoss(req: Request, res: Response) {
      reply(
        res,
        await reports.profitLoss(context(res), schemas.profitLossQuerySchema.parse(req.query)),
      );
    },
    async export(req: Request, res: Response) {
      const query = schemas.exportQuerySchema.parse(req.query);
      const file = await exports.exportCsv(context(res), query);
      res.status(200);
      res.set({
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${file.fileName}"`,
        "X-Report-Generated-At": file.generatedAt.toISOString(),
        "Access-Control-Expose-Headers": "Content-Disposition, X-Report-Generated-At",
      });
      for await (const chunk of file.chunks) res.write(chunk);
      res.end();
    },

    // --- Expenses -----------------------------------------------------------
    async listExpenses(req: Request, res: Response) {
      const query = schemas.expenseListQuerySchema.parse(req.query);
      const result = await expenses.listExpenses(context(res), query);
      res.json({
        data: result.items,
        meta: {
          page: query.page,
          pageSize: query.pageSize,
          total: result.total,
          summary: result.summary,
        },
      });
    },
    async createExpense(req: Request, res: Response) {
      const input = schemas.expenseCreateSchema.parse(req.body);
      res.status(201).json({ data: await expenses.createExpense(context(res), input) });
    },
    async updateExpense(req: Request, res: Response) {
      const input = schemas.expenseUpdateSchema.parse(req.body);
      res.json({ data: await expenses.updateExpense(context(res), id(req), input) });
    },
    async deleteExpense(req: Request, res: Response) {
      const { lockVersion } = schemas.expenseDeleteQuerySchema.parse(req.query);
      await expenses.deleteExpense(context(res), id(req), lockVersion);
      res.status(204).end();
    },
    async approveExpense(req: Request, res: Response) {
      const input = schemas.approveSchema.parse(req.body ?? {});
      res.json({ data: await expenses.approveExpense(context(res), id(req), input) });
    },
    async rejectExpense(req: Request, res: Response) {
      const input = schemas.rejectSchema.parse(req.body);
      res.json({ data: await expenses.rejectExpense(context(res), id(req), input) });
    },
    async voidExpense(req: Request, res: Response) {
      const input = schemas.voidSchema.parse(req.body);
      res.json({ data: await expenses.voidExpense(context(res), id(req), input) });
    },
  };
}
