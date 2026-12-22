import { describe, expect, it } from "vitest";
import {
  lineCreditAllocations,
  purchaseBalance,
  reportBounds,
  shortageCreate,
  supplierReturnCreate,
  supplierGrade,
} from "../../src/modules/inventory/domain/p1.js";
import type { Purchase } from "../../src/modules/inventory/domain/workflows.js";

const id = "00000000-0000-4000-8000-000000000001";
describe("P1 return accounting and period rules", () => {
  it("assigns grades only when both delivery and historical inspection evidence are present", () => {
    expect(supplierGrade(100, 100, 0)).toEqual({ score: 100, tier: "A+" });
    expect(supplierGrade(100, 50, 0)).toEqual({ score: 65, tier: "C" });
    expect(supplierGrade(null, 100, 0)).toEqual({ score: null, tier: null });
    expect(supplierGrade(100, 100, 1)).toEqual({ score: null, tier: null });
  });
  it("allocates all discounted merchandise plus tax exactly and retains freight", () => {
    const order: Purchase = {
      id,
      code: "PO",
      supplierId: id,
      warehouseId: id,
      orderDate: "2026-12-22",
      expectedDelivery: "2026-12-23",
      paymentTerm: "",
      discount: "0.05",
      shipping: "0.07",
      tax: "0.03",
      paid: "0",
      note: "",
      lockVersion: 0,
      status: "RECEIVED",
      createdBy: id,
      createdAt: new Date(),
      subtotal: "1.35",
      total: "1.40",
      creditVnd: "0",
      refundedVnd: "0",
      lines: [
        {
          id: "A",
          inventoryItemId: id,
          orderedQuantity: "3",
          receivedQuantity: "3",
          unitPrice: "0.335",
        },
        {
          id: "B",
          inventoryItemId: id,
          orderedQuantity: "1",
          receivedQuantity: "1",
          unitPrice: "0.335",
        },
      ],
    };
    const allocations = lineCreditAllocations(order);
    expect(allocations.get("A")).toBe(100n);
    expect(allocations.get("B")).toBe(33n);
    expect([...allocations.values()].reduce((sum, value) => sum + value, 0n)).toBe(133n);
    expect(
      lineCreditAllocations({
        ...order,
        lines: order.lines.map((line) => ({ ...line, unitPrice: "0" })),
      }).get("A"),
    ).toBe(0n);
  });
  it("separates supplier debt from money owed back after credits and partial refunds", () => {
    expect(
      purchaseBalance({ total: "105.00", paid: "105", creditVnd: "40", refundedVnd: "15" }),
    ).toEqual({
      netTotalVnd: "65.00",
      netPaidVnd: "90.00",
      debtVnd: "0.00",
      refundDueVnd: "25.00",
    });
    expect(
      purchaseBalance({ total: "105", paid: "10", creditVnd: "40", refundedVnd: "0" }),
    ).toMatchObject({ debtVnd: "55.00", refundDueVnd: "0.00" });
  });
  it("uses inclusive Vietnam dates and excludes the following midnight", () => {
    const bounds = reportBounds({
      dateFrom: "2026-12-22",
      dateTo: "2026-12-22",
      page: 1,
      pageSize: 20,
    });
    expect(bounds.start.toISOString()).toBe("2026-12-21T17:00:00.000Z");
    expect(bounds.end.toISOString()).toBe("2026-12-22T17:00:00.000Z");
    expect(() =>
      reportBounds({ dateFrom: "2026-12-23", dateTo: "2026-12-22", page: 1, pageSize: 20 }),
    ).toThrow();
    expect(() =>
      reportBounds({ dateFrom: "2025-01-01", dateTo: "2026-12-22", page: 1, pageSize: 20 }),
    ).toThrow();
  });
  it("requires one shortage location and target, and prevents ambiguous return lines", () => {
    const input = {
      clientRequestId: id,
      branchId: id,
      productId: id,
      reason: "Unavailable at POS",
    };
    expect(shortageCreate.safeParse(input).success).toBe(true);
    expect(shortageCreate.safeParse({ ...input, warehouseId: id }).success).toBe(false);
    expect(shortageCreate.safeParse({ ...input, inventoryItemId: id }).success).toBe(false);
    expect(shortageCreate.safeParse({ ...input, quantityNeeded: "1" }).success).toBe(false);
    expect(
      supplierReturnCreate.safeParse({
        code: "RT",
        purchaseOrderId: id,
        settlement: "CREDIT",
        reason: "Damaged",
        lines: [
          { receiptLineId: id, quantity: "1" },
          { receiptLineId: id, quantity: "1" },
        ],
      }).success,
    ).toBe(false);
  });
});
