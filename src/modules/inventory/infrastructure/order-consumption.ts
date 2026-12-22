/**
 * Stock issue for a completed order (FR-20, doc/modules/order/07-stock-and-invoices.md §2).
 * Runs inside the order transaction so the order and its stock change commit together.
 *
 * Rules:
 * - Lots of the order's branch warehouses (active, any kind), quality PASS, not locked, not
 *   expired on the business date; FEFO: earliest expiry first, lots without expiry last, then
 *   oldest lot.
 * - Each lot gives at most `quantity − reservedQuantity`.
 * - A missing quantity does not block the order: it is reported as an OPEN shortage.
 * - One USE movement per lot, referenced by the order id; a retry of the same order is a no-op.
 */
import { randomUUID } from "node:crypto";
import { Prisma } from "../../../generated/prisma/client.js";
import type {
  OrderConsumptionInput,
  OrderConsumptionResult,
} from "../../order/application/ports/order.repository.js";

const toMilli = (value: Prisma.Decimal | string) => Math.round(Number(value.toString()) * 1000);
const fromMilli = (milli: number) => (milli / 1000).toFixed(3);

export async function consumeStockForOrder(
  db: Prisma.TransactionClient,
  input: OrderConsumptionInput,
): Promise<OrderConsumptionResult> {
  const result: OrderConsumptionResult = { issued: [], shortages: [], costVnd: 0 };
  const already = await db.inventoryMovement.count({
    where: { referenceId: input.orderId, kind: "USE" },
  });
  if (already > 0 || input.requirements.length === 0) return result;

  const warehouses = await db.warehouse.findMany({
    where: { branchId: input.branchId, isActive: true },
    select: { id: true },
  });
  const warehouseIds = warehouses.map((w) => w.id);
  const today = new Date(`${input.businessDate}T00:00:00.000Z`);
  let cost = 0;

  for (const need of input.requirements) {
    let missing = toMilli(need.quantity);
    if (missing <= 0) continue;
    const lots =
      warehouseIds.length === 0
        ? []
        : await db.inventoryLot.findMany({
            where: {
              inventoryItemId: need.inventoryItemId,
              warehouseId: { in: warehouseIds },
              quality: "PASS",
              isLocked: false,
              OR: [{ expiryDate: null }, { expiryDate: { gt: today } }],
            },
            orderBy: [{ expiryDate: { sort: "asc", nulls: "last" } }, { createdAt: "asc" }],
          });
    for (const lot of lots) {
      if (missing <= 0) break;
      const available = toMilli(lot.quantity) - toMilli(lot.reservedQuantity);
      if (available <= 0) continue;
      const take = Math.min(available, missing);
      const balanceAfter = fromMilli(toMilli(lot.quantity) - take);
      const updated = await db.inventoryLot.updateMany({
        where: { id: lot.id, lockVersion: lot.lockVersion },
        data: { quantity: balanceAfter, lockVersion: { increment: 1 } },
      });
      // A concurrent change of this lot: the serializable order transaction retries.
      if (updated.count !== 1)
        throw new Prisma.PrismaClientKnownRequestError("Lot changed concurrently.", {
          code: "P2034",
          clientVersion: Prisma.prismaVersion.client,
        });
      await db.inventoryMovement.create({
        data: {
          lotId: lot.id,
          kind: "USE",
          quantity: `-${fromMilli(take)}`,
          balanceAfter,
          referenceId: input.orderId,
          actorId: input.actorId,
          reason: `Xuất kho cho đơn ${input.orderCode}`,
        },
      });
      const unitCost = lot.unitCost.toString();
      cost += (take / 1000) * Number(unitCost);
      result.issued.push({
        inventoryItemId: need.inventoryItemId,
        lotId: lot.id,
        quantity: fromMilli(take),
        unitCost,
      });
      missing -= take;
    }
    if (missing > 0) {
      result.shortages.push({ inventoryItemId: need.inventoryItemId, missing: fromMilli(missing) });
      await db.inventoryShortage.create({
        data: {
          clientRequestId: randomUUID(),
          branchId: input.branchId,
          inventoryItemId: need.inventoryItemId,
          quantityNeeded: fromMilli(missing),
          reason: `Thiếu khi hoàn tất đơn ${input.orderCode}; đơn vẫn hoàn tất.`,
          priority: "URGENT",
          reportedBy: input.actorId,
        },
      });
    }
  }
  result.costVnd = Math.round(cost);
  return result;
}
