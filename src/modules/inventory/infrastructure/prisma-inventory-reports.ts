import { Prisma, type PrismaClient } from "../../../generated/prisma/client.js";
import { decimal, scaled, type StockScope } from "../domain/stock.js";
import {
  reportBounds,
  supplierGrade,
  type P1Repository,
  type PeriodRow,
  type ReportQuery,
} from "../domain/p1.js";

type Database = PrismaClient | Prisma.TransactionClient;
type Reports = Pick<
  P1Repository,
  "inventoryPeriodReport" | "receiptsReport" | "supplierScorecards"
>;
const paginate = <T>(rows: T[], input: ReportQuery) => ({
  items: rows.slice((input.page - 1) * input.pageSize, input.page * input.pageSize),
  total: rows.length,
});
const warehouseWhere = (scope: StockScope, input: ReportQuery): Prisma.WarehouseWhereInput => ({
  ...(scope.warehouseIds === null ? {} : { id: { in: scope.warehouseIds } }),
  ...(input.warehouseId ? { AND: [{ id: input.warehouseId }] } : {}),
});
const percent = (part: number, total: number) =>
  total ? Math.round((part / total) * 10_000) / 100 : null;
const localDay = (value: Date) =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Ho_Chi_Minh",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(value);

export function createPrismaInventoryReports(db: Database): Reports {
  return {
    async inventoryPeriodReport(scope, input) {
      const { start, end } = reportBounds(input);
      const lots = await db.inventoryLot.findMany({
        where: {
          warehouse: warehouseWhere(scope, input),
          ...(input.lotId ? { id: input.lotId } : {}),
          ...(input.inventoryItemId ? { inventoryItemId: input.inventoryItemId } : {}),
        },
        select: {
          id: true,
          code: true,
          warehouse: { select: { name: true } },
          warehouseId: true,
          inventoryItemId: true,
          quantity: true,
          unitCost: true,
          createdAt: true,
          inventoryItem: {
            select: { code: true, name: true, baseUnit: { select: { code: true } } },
          },
          movements: {
            where: { createdAt: { gte: start } },
            select: { quantity: true, kind: true, createdAt: true },
          },
        },
      });
      type Totals = {
        row: Omit<
          PeriodRow,
          | "opening"
          | "received"
          | "produced"
          | "transferIn"
          | "transferOut"
          | "used"
          | "wasted"
          | "returned"
          | "adjustment"
          | "closing"
          | "closingValueVnd"
        >;
        values: Record<
          | "opening"
          | "received"
          | "produced"
          | "transferIn"
          | "transferOut"
          | "used"
          | "wasted"
          | "returned"
          | "adjustment"
          | "closing"
          | "value",
          bigint
        >;
      };
      const groups = new Map<string, Totals>();
      for (const lot of lots) {
        const byLot = input.groupBy === "LOT" || Boolean(input.lotId);
        const key = byLot ? lot.id : `${lot.warehouseId}/${lot.inventoryItemId}`;
        const fact = groups.get(key) ?? {
          row: {
            warehouseId: lot.warehouseId,
            warehouseName: lot.warehouse.name,
            lotId: byLot ? lot.id : null,
            lotCode: byLot ? lot.code : null,
            inventoryItemId: lot.inventoryItemId,
            code: lot.inventoryItem.code,
            name: lot.inventoryItem.name,
            baseUnit: lot.inventoryItem.baseUnit.code,
          },
          values: {
            opening: 0n,
            received: 0n,
            produced: 0n,
            transferIn: 0n,
            transferOut: 0n,
            used: 0n,
            wasted: 0n,
            returned: 0n,
            adjustment: 0n,
            closing: 0n,
            value: 0n,
          },
        };
        const sinceStart = lot.movements.reduce(
          (sum, movement) => sum + scaled(movement.quantity.toFixed(3), 3),
          0n,
        );
        const afterEnd = lot.movements
          .filter((movement) => movement.createdAt >= end)
          .reduce((sum, movement) => sum + scaled(movement.quantity.toFixed(3), 3), 0n);
        // Use the ledger backwards from current balances. This retains legitimate
        // opening stock and excludes all postings after the chosen period.
        const opening = scaled(lot.quantity.toFixed(3), 3) - sinceStart;
        const closing = scaled(lot.quantity.toFixed(3), 3) - afterEnd;
        fact.values.opening += opening;
        fact.values.closing += closing;
        fact.values.value += closing * scaled(lot.unitCost.toFixed(6), 6);
        const kinds = {
          RECEIPT: "received",
          PRODUCTION_OUTPUT: "produced",
          TRANSFER_IN: "transferIn",
          TRANSFER_OUT: "transferOut",
          USE: "used",
          PRODUCTION: "used",
          WASTE: "wasted",
          SUPPLIER_RETURN: "returned",
          CUSTOMER_RETURN: "adjustment",
          COUNT: "adjustment",
        } as const;
        for (const movement of lot.movements) {
          if (movement.createdAt >= end) continue;
          const field = kinds[movement.kind as keyof typeof kinds];
          if (!field) continue;
          const quantity = scaled(movement.quantity.toFixed(3), 3);
          fact.values[field] +=
            field === "adjustment" ? quantity : quantity < 0n ? -quantity : quantity;
        }
        if (lot.createdAt < end || lot.movements.length) groups.set(key, fact);
      }
      const rows: PeriodRow[] = [...groups.values()].map(({ row, values }) => ({
        ...row,
        opening: decimal(values.opening),
        received: decimal(values.received),
        produced: decimal(values.produced),
        transferIn: decimal(values.transferIn),
        transferOut: decimal(values.transferOut),
        used: decimal(values.used),
        wasted: decimal(values.wasted),
        returned: decimal(values.returned),
        adjustment: decimal(values.adjustment),
        closing: decimal(values.closing),
        closingValueVnd: decimal((values.value + 5_000_000n) / 10_000_000n, 2),
      }));
      rows.sort(
        (a, b) =>
          a.warehouseId.localeCompare(b.warehouseId) ||
          a.code.localeCompare(b.code) ||
          a.inventoryItemId.localeCompare(b.inventoryItemId) ||
          (a.lotId ?? "").localeCompare(b.lotId ?? ""),
      );
      return paginate(rows, input);
    },
    async receiptsReport(scope, input) {
      const { start, end } = reportBounds(input);
      const rows = await db.inventoryReceipt.findMany({
        where: {
          warehouse: warehouseWhere(scope, input),
          receivedAt: { gte: start, lt: end },
          ...(input.purchaseOrderId ? { purchaseOrderId: input.purchaseOrderId } : {}),
          ...(input.supplierId ? { purchaseOrder: { supplierId: input.supplierId } } : {}),
          ...(input.inventoryItemId
            ? { lines: { some: { lot: { inventoryItemId: input.inventoryItemId } } } }
            : {}),
        },
        include: {
          purchaseOrder: { select: { supplierId: true } },
          lines: {
            where: input.inventoryItemId ? { lot: { inventoryItemId: input.inventoryItemId } } : {},
            include: {
              lot: { select: { unitCost: true } },
              purchaseLine: { select: { unitPrice: true } },
            },
          },
        },
        orderBy: [{ receivedAt: "desc" }, { id: "asc" }],
      });
      return paginate(
        rows.map((row) => {
          const inspected = row.lines.filter((line) => line.quantity.gt(0));
          const value = inspected.reduce(
            (sum, line) =>
              sum +
              scaled(line.quantity.toFixed(3), 3) *
                scaled(
                  line.lot?.unitCost.toFixed(6) ?? line.purchaseLine?.unitPrice.toFixed(6) ?? "0",
                  6,
                ),
            0n,
          );
          return {
            receiptId: row.id,
            code: row.code,
            receivedAt: row.receivedAt,
            warehouseId: row.warehouseId,
            purchaseOrderId: row.purchaseOrderId,
            supplierId: row.purchaseOrder?.supplierId ?? null,
            receivedLines: inspected.length,
            passedLines: inspected.filter((line) => line.qualityAtReceipt === "PASS").length,
            quarantinedLines: inspected.filter((line) => line.qualityAtReceipt === "QUARANTINE")
              .length,
            unassessedLines: inspected.filter((line) => line.qualityAtReceipt === null).length,
            receivedValueVnd: decimal((value + 5_000_000n) / 10_000_000n, 2),
          };
        }),
        input,
      );
    },
    async supplierScorecards(scope, input) {
      const { start, end } = reportBounds(input);
      const ordersWhere: Prisma.InventoryPurchaseOrderWhereInput = {
        warehouse: warehouseWhere(scope, input),
        ...(input.purchaseOrderId ? { id: input.purchaseOrderId } : {}),
      };
      const suppliers = await db.inventorySupplier.findMany({
        where: {
          ...(input.supplierId ? { id: input.supplierId } : {}),
          ...(scope.warehouseIds === null ? {} : { orders: { some: ordersWhere } }),
        },
        include: {
          orders: {
            where: ordersWhere,
            include: {
              receipts: {
                where: { receivedAt: { gte: start, lt: end } },
                include: {
                  lines: { where: { quantity: { gt: 0 } }, select: { qualityAtReceipt: true } },
                },
              },
            },
          },
        },
        orderBy: [{ code: "asc" }, { id: "asc" }],
      });
      const rows = suppliers.map((supplier) => {
        let onTime = 0;
        let deliveries = 0;
        let inspected = 0;
        let passed = 0;
        let unknown = 0;
        let leadDays = 0;
        for (const order of supplier.orders)
          for (const receipt of order.receipts) {
            if (!receipt.lines.length) continue;
            deliveries += 1;
            const receivedDay = localDay(receipt.receivedAt);
            if (receivedDay <= order.expectedDelivery.toISOString().slice(0, 10)) onTime += 1;
            leadDays += Math.max(
              0,
              (Date.parse(receivedDay) - Date.parse(order.orderDate.toISOString().slice(0, 10))) /
                86_400_000,
            );
            for (const line of receipt.lines) {
              if (line.qualityAtReceipt === null) unknown += 1;
              else {
                inspected += 1;
                if (line.qualityAtReceipt === "PASS") passed += 1;
              }
            }
          }
        const onTimeRate = percent(onTime, deliveries);
        const qualityPassRate = percent(passed, inspected);
        const grade = supplierGrade(onTimeRate, qualityPassRate, unknown);
        return {
          supplierId: supplier.id,
          code: supplier.code,
          name: supplier.name,
          category: supplier.category,
          foodSafetyStandard: supplier.foodSafetyStandard,
          deliveryCount: deliveries,
          inspectedLines: inspected,
          unassessedLines: unknown,
          onTimeRate,
          qualityPassRate,
          averageLeadTimeDays: deliveries ? Math.round((leadDays / deliveries) * 100) / 100 : null,
          ...grade,
        };
      });
      return paginate(rows, input);
    },
  };
}
