import type { PrismaClient } from "../../../../generated/prisma/client.js";
import { salesSettings, type SalesSettings } from "../domain/operations.js";
import type { SalesPolicyReader } from "../domain/sales-policy.js";
export function createPrismaSalesPolicyReader(
  db: PrismaClient,
  defaults: Partial<SalesSettings> = {},
): SalesPolicyReader {
  return {
    async sales() {
      const row = await db.operationSettings.findUnique({ where: { id: "sales" } });
      return salesSettings.parse(row?.value ?? defaults);
    },
  };
}
