import { describe, expect, it } from "vitest";
import {
  convertQuantity,
  decimal,
  lotAvailable,
  scaled,
  validateLotDates,
} from "../../src/modules/inventory/domain/stock.js";
import {
  receipt,
  createConversion,
  consume,
} from "../../src/modules/inventory/http/stock.schema.js";
import { purchaseFields, transferCreate } from "../../src/modules/inventory/domain/workflows.js";

describe("inventory decimal and availability rules", () => {
  it.each(["0.001", "0.125", "999999999.999", "-0.001", "-123.456"])(
    "round-trips exact quantities including %s",
    (value) => {
      expect(decimal(scaled(value, 3))).toBe(value);
    },
  );
  it("converts to base units exactly and rejects silent precision loss or overflow", () => {
    expect(convertQuantity("0.125", "1000.000000")).toBe("125.000");
    expect(convertQuantity("0", "0.000001")).toBe("0.000");
    expect(() => convertQuantity("0.001", "0.1")).toThrow();
    expect(() => convertQuantity("999999999.999", "2")).toThrow();
  });
  it("excludes reservations, expired, locked and quarantined stock", () => {
    const lot = {
      quantity: "12.125",
      reservedQuantity: "2.001",
      quality: "PASS" as const,
      isLocked: false,
      expiryDate: "2026-12-22",
    };
    expect(lotAvailable(lot, "2026-12-21")).toBe("10.124");
    expect(lotAvailable(lot, "2026-12-22")).toBe("0.000");
    expect(lotAvailable({ ...lot, quality: "QUARANTINE" }, "2026-12-21")).toBe("0.000");
    expect(lotAvailable({ ...lot, isLocked: true }, "2026-12-21")).toBe("0.000");
    expect(lotAvailable({ ...lot, expiryDate: null }, "2030-01-01")).toBe("10.124");
  });
  it("requires actual lot dates independently of the reference shelf life", () => {
    const line = {
      inventoryItemId: "00000000-0000-4000-8000-000000000001",
      lotCode: "LOT",
      quantity: "1",
      unitCost: "1",
      manufactureDate: "2026-12-20",
      expiryDate: "2026-12-22",
      quality: "PASS" as const,
      note: "",
    };
    expect(() => validateLotDates(line, true, "2026-12-21")).not.toThrow();
    expect(() =>
      validateLotDates({ ...line, manufactureDate: null }, true, "2026-12-21"),
    ).toThrow();
    expect(() =>
      validateLotDates({ ...line, expiryDate: "2026-12-21" }, true, "2026-12-21"),
    ).toThrow();
    expect(() =>
      validateLotDates({ ...line, quality: "QUARANTINE" }, true, "2026-12-21"),
    ).toThrow();
    expect(() =>
      validateLotDates({ ...line, quality: "QUARANTINE", note: "Damaged" }, true, "2026-12-21"),
    ).not.toThrow();
  });
  it("rejects non-finite numbers, excess precision and actor spoofing at HTTP boundaries", () => {
    expect(
      createConversion.safeParse({
        name: "kg",
        baseUnitId: "00000000-0000-4000-8000-000000000001",
        factor: "NaN",
      }).success,
    ).toBe(false);
    expect(
      consume.safeParse({
        lotId: "00000000-0000-4000-8000-000000000001",
        quantity: "1.0001",
        lockVersion: 0,
        kind: "USE",
        reason: "Use",
      }).success,
    ).toBe(false);
    expect(
      receipt.safeParse({
        actorId: "spoof",
        code: "PN",
        warehouseId: "00000000-0000-4000-8000-000000000001",
        document: "INV",
        lines: [],
      }).success,
    ).toBe(false);
  });
  it("rejects duplicate purchase lines and duplicate allocation lots before stock writes", () => {
    const id = "00000000-0000-4000-8000-000000000001";
    expect(
      purchaseFields.safeParse({
        code: "PO",
        supplierId: id,
        warehouseId: id,
        orderDate: "2026-12-21",
        expectedDelivery: "2026-12-22",
        lines: [
          { inventoryItemId: id, orderedQuantity: "1", unitPrice: "1" },
          { inventoryItemId: id, orderedQuantity: "2", unitPrice: "1" },
        ],
      }).success,
    ).toBe(false);
    expect(
      transferCreate.safeParse({
        code: "CP",
        sourceId: id,
        destinationId: "00000000-0000-4000-8000-000000000002",
        date: "2026-12-21",
        shift: "AM",
        lines: [
          { lotId: id, proposedQuantity: "1" },
          { lotId: id, proposedQuantity: "2" },
        ],
      }).success,
    ).toBe(false);
  });
});
