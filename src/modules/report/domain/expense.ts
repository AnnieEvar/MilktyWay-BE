/** Expense vouchers (01 §4.2 BR-R14..R17). Pure. */
import { rpError } from "./period.js";

export type ExpenseStatus = "PENDING" | "APPROVED" | "REJECTED" | "VOIDED";
export type ExpenseAction = "update" | "delete" | "approve" | "reject" | "void";

/** Expenses may not be dated before the system started or after today (BR-R15). */
export const EARLIEST_EXPENSE_DATE = "2026-01-01";

export function assertExpenseDate(date: string, today: string) {
  if (date < EARLIEST_EXPENSE_DATE || date > today)
    throw rpError(422, "RP_EXPENSE_DATE_INVALID", "Ngày chi phải từ 01/01/2026 đến hôm nay.");
}

const allowedFrom: Record<ExpenseAction, ExpenseStatus> = {
  update: "PENDING",
  delete: "PENDING",
  approve: "PENDING",
  reject: "PENDING",
  void: "APPROVED",
};

/** BR-R16: the status an action needs. */
export function assertExpenseAction(status: ExpenseStatus, action: ExpenseAction) {
  if (status !== allowedFrom[action])
    throw rpError(
      409,
      "RP_INVALID_STATE",
      action === "void"
        ? "Chỉ hủy được phiếu chi đã duyệt."
        : "Phiếu chi đã được xử lý, không thao tác được nữa.",
    );
}

/** `PC-CN01-0021`. */
export const expenseCode = (branchCode: string, sequence: number) =>
  `PC-${branchCode}-${String(sequence).padStart(4, "0")}`;
