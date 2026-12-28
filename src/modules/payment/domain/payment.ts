import { AppError } from "../../../shared/application/errors.js";

export const paymentMethods = ["CASH", "CARD", "BANK_TRANSFER", "MOMO", "COD"] as const;
export type PaymentMethod = (typeof paymentMethods)[number];
export type PaymentOutcome = "SUCCEEDED" | "FAILED" | "CANCELLED";
export const paError = (
  code: string,
  message: string,
  status = 409,
  details?: Record<string, unknown>,
) => new AppError(status, code, message, details);

export function assertCashTender(amountVnd: number, tenderedVnd: number | undefined) {
  if (tenderedVnd === undefined || !Number.isSafeInteger(tenderedVnd) || tenderedVnd < amountVnd)
    throw paError("PA_INSUFFICIENT_CASH", "Tiền khách đưa chưa đủ.", 422);
  return { tenderedVnd, changeVnd: tenderedVnd - amountVnd };
}
