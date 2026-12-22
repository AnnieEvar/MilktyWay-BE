import { describe, expect, it } from "vitest";
import { canSeeNotice } from "../../src/modules/auth-users/staff-operations/application/operations.service.js";
import { loyaltyExpiresAt } from "../../src/modules/auth-users/staff-operations/domain/sales-policy.js";
import type { NotificationDraft } from "../../src/modules/auth-users/staff-operations/domain/operations.js";
import type { Staff } from "../../src/modules/auth-users/domain/identity.js";

const actor = (
  role: Staff["role"],
  branchId: string | null,
  warehouseId: string | null = null,
): Staff => ({
  id: "user",
  employeeCode: "TEST",
  fullName: "Test",
  email: "test@example.test",
  phone: null,
  passwordHash: "unused",
  role,
  status: "ACTIVE",
  assignments: [
    {
      id: "assignment",
      branchId,
      warehouseId,
      terminalId: null,
      startedAt: new Date(0),
      endedAt: null,
    },
  ],
});
const notice: NotificationDraft = {
  eventKey: "stock:1",
  category: "inventory",
  title: "Low stock",
  message: "Stock",
  path: "/inventory/ingredients",
  tone: "warning",
  branchId: "A",
  warehouseId: "WA",
};

describe("notification audience", () => {
  it("restricts warehouse alerts to the assigned warehouse or its branch manager", () => {
    expect(canSeeNotice(actor("INVENTORY_STAFF", "A", "WA"), notice)).toBe(true);
    expect(canSeeNotice(actor("INVENTORY_STAFF", "A", "OTHER"), notice)).toBe(false);
    expect(canSeeNotice(actor("BRANCH_MANAGER", "A"), notice)).toBe(true);
    expect(canSeeNotice(actor("BRANCH_MANAGER", "B"), notice)).toBe(false);
    expect(canSeeNotice(actor("BRANCH_MANAGER", "A"), { ...notice, branchId: null })).toBe(false);
    expect(canSeeNotice(actor("ADMIN", null), notice)).toBe(true);
  });
  it("never sends inventory details to POS staff or sales details to warehouse staff", () => {
    expect(canSeeNotice(actor("POS_STAFF", "A"), notice)).toBe(false);
    expect(
      canSeeNotice(actor("INVENTORY_STAFF", "A", "WA"), {
        ...notice,
        category: "sales",
        warehouseId: null,
      }),
    ).toBe(false);
    expect(
      canSeeNotice(actor("POS_STAFF", "A"), { ...notice, category: "shifts", warehouseId: null }),
    ).toBe(true);
  });
});
describe("loyalty expiry", () => {
  it("expires at the next Vietnam new year, even when UTC is still the previous year", () => {
    expect(loyaltyExpiresAt(new Date("2026-12-31T18:00:00Z"), "endyear").toISOString()).toBe(
      "2027-12-31T17:00:00.000Z",
    );
    expect(loyaltyExpiresAt(new Date("2026-12-31T16:59:59Z"), "endyear").toISOString()).toBe(
      "2026-12-31T17:00:00.000Z",
    );
  });
  it("uses twelve calendar months and clamps a leap day", () => {
    expect(loyaltyExpiresAt(new Date("2024-02-29T08:30:00Z"), "12m").toISOString()).toBe(
      "2025-02-28T08:30:00.000Z",
    );
    expect(loyaltyExpiresAt(new Date("2026-04-30T18:30:00Z"), "12m").toISOString()).toBe(
      "2027-04-30T18:30:00.000Z",
    );
  });
});
