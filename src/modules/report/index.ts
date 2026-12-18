import { createExpenseService, type ExpenseService } from "./application/expense.service.js";
import { createExportService, type ExportService } from "./application/export.service.js";
import type { ReportDeps } from "./application/report.deps.js";
import { createReportService, type ReportService } from "./application/report.service.js";

export { createReportRouter } from "./http/report.routes.js";
export { reportOpenApi } from "./http/report.openapi.js";
export type { ReportSettings } from "./application/report.deps.js";

export interface ReportServices {
  reports: ReportService;
  expenses: ExpenseService;
  exports: ExportService;
}

export function createReportServices(deps: ReportDeps): ReportServices {
  const reports = createReportService(deps);
  const expenses = createExpenseService(deps);
  return { reports, expenses, exports: createExportService(deps, reports, expenses) };
}
