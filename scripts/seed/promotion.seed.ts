/**
 * Demo/test seed for the promotion module (doc/modules/promotion/04-seed-and-acceptance.md §1).
 * Runs after the catalog seed (branches, categories). Idempotent: a promotion is created only when
 * its code is absent, so edits made by the ADMIN are never overwritten. Never run against production.
 */
import type { PrismaClient } from "../../src/generated/prisma/client.js";
import { SEED_STAFF_ID } from "./order.seed.js";

type Channel = "COUNTER" | "TAKEAWAY" | "ONLINE";
const ALL: Channel[] = ["COUNTER", "TAKEAWAY", "ONLINE"];
const date = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

interface SeedPromotion {
  code: string;
  name: string;
  status: "DRAFT" | "ACTIVE" | "ENDED";
  discountType: "PERCENT" | "FIXED" | "BUY_X_GET_Y";
  discountValue: number;
  buyQuantity?: number;
  giftQuantity?: number;
  category?: string;
  minQuantity?: number;
  channels: Channel[];
  branches?: string[];
  startsOn: string;
  endsOn: string;
  hourFrom: string;
  hourTo: string;
  budgetVnd: number;
  usageLimit: number;
  usageScope: "CHAIN" | "BRANCH" | "DAILY";
  oncePerMember?: boolean;
  stackWithMemberTier: boolean;
  stacking: "EXCLUSIVE" | "STACKABLE";
  priority: number;
}

const PROMOTIONS: SeedPromotion[] = [
  {
    code: "TRASUA20",
    name: "Giảm 20% trà sữa",
    status: "ACTIVE",
    discountType: "PERCENT",
    discountValue: 20,
    category: "milk-tea",
    channels: ALL,
    startsOn: "2026-12-01",
    endsOn: "2027-12-31",
    hourFrom: "00:00",
    hourTo: "23:59",
    budgetVnd: 5_000_000,
    usageLimit: 1000,
    usageScope: "CHAIN",
    stackWithMemberTier: true,
    stacking: "STACKABLE",
    priority: 3,
  },
  {
    code: "MUA2TANG1",
    name: "Mua 2 tặng 1",
    status: "ACTIVE",
    discountType: "BUY_X_GET_Y",
    discountValue: 0,
    buyQuantity: 2,
    giftQuantity: 1,
    channels: ["COUNTER", "TAKEAWAY"],
    branches: ["CN01", "CN02"],
    startsOn: "2026-12-01",
    endsOn: "2027-12-31",
    hourFrom: "00:00",
    hourTo: "23:59",
    budgetVnd: 3_000_000,
    usageLimit: 100,
    usageScope: "BRANCH",
    stackWithMemberTier: false,
    stacking: "EXCLUSIVE",
    priority: 5,
  },
  {
    code: "ONLINE10K",
    name: "Giảm 10.000đ đơn online",
    status: "ACTIVE",
    discountType: "FIXED",
    discountValue: 10_000,
    minQuantity: 2,
    channels: ["ONLINE"],
    startsOn: "2026-12-01",
    endsOn: "2027-12-31",
    hourFrom: "00:00",
    hourTo: "23:59",
    budgetVnd: 2_000_000,
    usageLimit: 50,
    usageScope: "DAILY",
    oncePerMember: true,
    stackWithMemberTier: true,
    stacking: "STACKABLE",
    priority: 2,
  },
  {
    code: "NOEL2026",
    name: "Noel 2026",
    status: "DRAFT",
    discountType: "PERCENT",
    discountValue: 15,
    channels: ALL,
    startsOn: "2026-12-20",
    endsOn: "2026-12-25",
    hourFrom: "08:00",
    hourTo: "22:00",
    budgetVnd: 1_000_000,
    usageLimit: 200,
    usageScope: "CHAIN",
    stackWithMemberTier: false,
    stacking: "EXCLUSIVE",
    priority: 1,
  },
  {
    code: "HE2026",
    name: "Hè 2026",
    status: "ENDED",
    discountType: "FIXED",
    discountValue: 5_000,
    channels: ALL,
    startsOn: "2026-06-01",
    endsOn: "2026-08-31",
    hourFrom: "00:00",
    hourTo: "23:59",
    budgetVnd: 1_000_000,
    usageLimit: 200,
    usageScope: "CHAIN",
    stackWithMemberTier: false,
    stacking: "STACKABLE",
    priority: 1,
  },
];

export async function seedPromotions(prisma: PrismaClient) {
  const branches = new Map(
    (await prisma.branch.findMany({ select: { id: true, code: true } })).map((b) => [b.code, b.id]),
  );
  const categories = new Map(
    (await prisma.category.findMany({ select: { id: true, code: true } })).map((c) => [
      c.code,
      c.id,
    ]),
  );
  const at = new Date("2026-12-01T00:00:00.000Z");
  for (const seed of PROMOTIONS) {
    if (await prisma.promotion.findUnique({ where: { code: seed.code }, select: { id: true } }))
      continue;
    const categoryId = seed.category ? categories.get(seed.category) : null;
    if (categoryId === undefined) throw new Error(`Seed category ${seed.category} is missing.`);
    const branchIds = (seed.branches ?? []).map((code) => {
      const id = branches.get(code);
      if (!id) throw new Error(`Seed branch ${code} is missing.`);
      return id;
    });
    await prisma.promotion.create({
      data: {
        code: seed.code,
        name: seed.name,
        status: seed.status,
        discountType: seed.discountType,
        discountValue: seed.discountValue,
        buyQuantity: seed.buyQuantity ?? null,
        giftQuantity: seed.giftQuantity ?? null,
        categoryId,
        minQuantity: seed.minQuantity ?? 1,
        channels: seed.channels,
        branchMode: branchIds.length ? "INCLUDE" : "ALL",
        startsOn: date(seed.startsOn),
        endsOn: date(seed.endsOn),
        hourFrom: seed.hourFrom,
        hourTo: seed.hourTo,
        budgetVnd: seed.budgetVnd,
        usageLimit: seed.usageLimit,
        usageScope: seed.usageScope,
        oncePerMember: seed.oncePerMember ?? false,
        stackWithMemberTier: seed.stackWithMemberTier,
        stacking: seed.stacking,
        priority: seed.priority,
        createdById: SEED_STAFF_ID,
        activatedAt: seed.status === "DRAFT" ? null : at,
        endedAt: seed.status === "ENDED" ? date("2026-08-31") : null,
        branches: { create: branchIds.map((branchId) => ({ branchId })) },
      },
    });
  }
}
