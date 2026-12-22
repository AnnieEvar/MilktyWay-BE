import type { SalesSettings } from "./operations.js";

export interface SalesPolicyReader {
  sales(): Promise<SalesSettings | null>;
}
/** Vietnam local calendar; old ledger entries retain their original expiry. */
export function loyaltyExpiresAt(now: Date, retention: SalesSettings["loyaltyRetention"]): Date {
  const local = new Date(now.getTime() + 7 * 3600000);
  const year = local.getUTCFullYear() + 1;
  if (retention === "endyear") return new Date(Date.UTC(year, 0, 1) - 7 * 3600000);
  const month = local.getUTCMonth();
  const day = Math.min(local.getUTCDate(), new Date(Date.UTC(year, month + 1, 0)).getUTCDate());
  return new Date(
    Date.UTC(
      year,
      month,
      day,
      local.getUTCHours(),
      local.getUTCMinutes(),
      local.getUTCSeconds(),
      local.getUTCMilliseconds(),
    ) -
      7 * 3600000,
  );
}
