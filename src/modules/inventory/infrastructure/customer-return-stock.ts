import { z } from "zod";
import type { Prisma } from "../../../generated/prisma/client.js";
import type { CustomerReturnStockInput } from "../domain/customer-return.js";
import { AppError } from "../../../shared/application/errors.js";
import { decimal, scaled } from "../domain/stock.js";

const stockItems = z
  .array(
    z
      .object({
        lotId: z.uuid(),
        quantity: z
          .string()
          .regex(/^\d{1,9}(?:\.\d{1,3})?$/)
          .refine((value) => Number(value) > 0),
      })
      .strict(),
  )
  .max(100)
  .refine((items) => new Set(items.map((item) => item.lotId)).size === items.length);

export async function postCustomerReturnStock(
  db: Prisma.TransactionClient,
  input: CustomerReturnStockInput,
) {
  const id = z.uuid().parse(input.returnId);
  const items = stockItems
    .parse(input.items)
    .sort((a, b) => a.lotId.localeCompare(b.lotId))
    .map((item) => ({ lotId: item.lotId, quantity: decimal(scaled(item.quantity, 3)) }));
  const existing = await db.customerReturnStockPosting.findUnique({ where: { id } });
  if (existing) {
    const posted = stockItems.parse(existing.items).sort((a, b) => a.lotId.localeCompare(b.lotId));
    if (
      existing.orderId !== input.orderId ||
      posted.length !== items.length ||
      posted.some(
        (item, i) => item.lotId !== items[i]?.lotId || item.quantity !== items[i]?.quantity,
      )
    )
      throw new AppError(
        409,
        "IN_RETURN_POSTING_CONFLICT",
        "The return was recorded with different stock lines.",
      );
    return;
  }
  const prior = await db.customerReturnStockPosting.findMany({
    where: { orderId: input.orderId },
    select: { id: true },
  });
  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Ho_Chi_Minh",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(input.now);
  for (const item of items) {
    const lot = await db.inventoryLot.findFirst({
      where: {
        id: item.lotId,
        quality: "PASS",
        isLocked: false,
        warehouse: {
          branchId: input.branchId,
          isActive: true,
        },
        OR: [{ expiryDate: null }, { expiryDate: { gt: new Date(today) } }],
      },
    });
    const issued = await db.inventoryMovement.findUnique({
      where: {
        referenceId_lotId_kind: { referenceId: input.orderId, lotId: item.lotId, kind: "USE" },
      },
    });
    if (!lot || !issued)
      throw new AppError(
        422,
        "IN_RETURN_POSTING_LOT_INVALID",
        "The returned stock must come from an eligible lot issued to this order.",
      );
    const returned = await db.inventoryMovement.aggregate({
      where: {
        lotId: lot.id,
        referenceId: { in: prior.map((row) => row.id) },
        kind: "CUSTOMER_RETURN",
      },
      _sum: { quantity: true },
    });
    const amount = scaled(item.quantity, 3);
    const remaining =
      -scaled(issued.quantity.toFixed(3), 3) - scaled(returned._sum.quantity?.toFixed(3) ?? "0", 3);
    if (amount > remaining)
      throw new AppError(
        422,
        "IN_RETURN_POSTING_QUANTITY",
        "The returned quantity exceeds the quantity issued to this order.",
      );
    const balanceAfter = decimal(scaled(lot.quantity.toFixed(3), 3) + amount);
    await db.inventoryLot.update({
      where: { id: lot.id },
      data: { quantity: balanceAfter, lockVersion: { increment: 1 } },
    });
    await db.inventoryMovement.create({
      data: {
        lotId: lot.id,
        referenceId: id,
        kind: "CUSTOMER_RETURN",
        quantity: item.quantity,
        balanceAfter,
        actorId: input.actorId,
        reason: input.reason,
        createdAt: input.now,
      },
    });
  }
  await db.customerReturnStockPosting.create({
    data: { id, orderId: input.orderId, items, createdAt: input.now },
  });
  await db.auditLog.create({
    data: {
      actorId: input.actorId,
      branchId: input.branchId,
      action: "CUSTOMER_RETURN_STOCK_POSTED",
      targetType: "CUSTOMER_RETURN",
      targetId: id,
      reason: input.reason,
      details: { orderId: input.orderId, items },
    },
  });
}
