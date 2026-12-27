import { z } from "zod";

export const settingsGroups = ["general", "sales", "notifications"] as const;
export type SettingsGroup = (typeof settingsGroups)[number];
export const generalSettings = z
  .object({
    logoFileId: z.uuid().nullable().optional(),
    companyName: z.string().trim().min(1).max(200).default("MilktyWay"),
    taxVat: z.string().trim().max(30).default(""),
    supportEmail: z.union([z.email(), z.literal("")]).default(""),
    businessPhone: z.string().trim().max(100).default(""),
    hqAddress: z.string().trim().max(500).default(""),
    baseCurrency: z.literal("vnd").default("vnd"),
    dateFormat: z.enum(["dmy", "ymd"]).default("dmy"),
    timezone: z.literal("gmt7").default("gmt7"),
    roundingRule: z
      .enum(["0", "500", "1000"])
      .default("0")
      .describe(
        "POS display preference. The order and payment ledger continues to use exact integer VND.",
      ),
    paperSize: z.enum(["k80", "k57"]).default("k80"),
    printMode: z.enum(["auto", "ask", "ereceipt"]).default("ask"),
    billFooter: z.string().trim().max(500).default("Cảm ơn Quý khách!"),
  })
  .strict();
export const manualDiscountPolicy = z
  .object({
    enabled: z.boolean().default(false),
    maxPercent: z.number().int().min(0).max(100).default(0),
    maxAmountVnd: z.number().int().min(0).max(1_000_000_000).default(0),
  })
  .strict()
  .refine(
    (value) => !value.enabled || (value.maxPercent > 0 && value.maxAmountVnd > 0),
    "Set both discount limits before enabling manual discounts.",
  );
export const salesSettings = z
  .object({
    confirmationTimeoutMinutes: z.number().int().min(1).max(120).default(5),
    onlineAcceptance: z.enum(["manual", "auto"]).default("manual"),
    defaultSugarIcePercent: z
      .union([z.literal(50), z.literal(70), z.literal(100)])
      .default(100)
      .describe(
        "Frontend default selection; explicit order options and catalog recipe defaults take precedence.",
      ),
    requireCashDeclaration: z
      .boolean()
      .default(true)
      .describe(
        "Require opening cash declaration. Closing cash counts remain mandatory for reconciliation.",
      ),
    loyaltySpendPerPointVnd: z.union([z.literal(10000), z.literal(20000)]).default(10000),
    loyaltyRetention: z.enum(["12m", "endyear"]).default("12m"),
    manualDiscount: manualDiscountPolicy.default({
      enabled: false,
      maxPercent: 0,
      maxAmountVnd: 0,
    }),
  })
  .strict();
export const notificationSettings = z
  .object({
    expiringLots: z.boolean().default(true),
    lowStock: z.boolean().default(true),
    cookedBatch: z.boolean().default(true),
    belowBreakEven: z.boolean().default(true),
    pendingOnlineOrders: z.boolean().default(true),
  })
  .strict();
export type SalesSettings = z.infer<typeof salesSettings>;
export type NotificationSettings = z.infer<typeof notificationSettings>;
export const settingsSchemas = {
  general: generalSettings,
  sales: salesSettings,
  notifications: notificationSettings,
};
export type SettingsValue = z.infer<(typeof settingsSchemas)[SettingsGroup]>;
export interface SettingsRecord {
  group: SettingsGroup;
  value: SettingsValue;
  lockVersion: number | null;
  updatedAt: Date | null;
}

export interface StaffProfile {
  id: string;
  employeeCode: string;
  email: string;
  fullName: string;
  phone: string | null;
  address: string;
  role: string;
  status: string;
  createdAt: Date;
  profileVersion: number;
  avatarFileId: string | null;
}
export interface SessionView {
  id: string;
  createdAt: Date;
  expiresAt: Date;
  idleExpiresAt: Date;
  revokedAt: Date | null;
}
export interface WorkShift {
  id: string;
  userId: string;
  branchId: string;
  startsAt: Date;
  endsAt: Date;
  note: string;
  status: string;
  lockVersion: number;
  createdBy: string;
  createdAt: Date;
}
export interface ShiftChange {
  id: string;
  clientRequestId: string;
  shiftId: string;
  requesterId: string;
  replacementId: string;
  reason: string;
  status: string;
  shiftVersion: number;
  lockVersion: number;
  decisionReason: string;
  decidedBy: string | null;
  acceptedAt: Date | null;
  decidedAt: Date | null;
  createdAt: Date;
  shift: WorkShift;
}
export type Category = "inventory" | "sales" | "shifts" | "system";
export interface NotificationDraft {
  eventKey: string;
  category: Category;
  title: string;
  message: string;
  path: string;
  tone: "warning" | "success" | "info" | "danger" | "primary";
  branchId: string | null;
  warehouseId: string | null;
}
export interface Notification extends Omit<NotificationDraft, "eventKey"> {
  id: string;
  readAt: Date | null;
  archivedAt: Date | null;
  createdAt: Date;
}
export interface NoticeScope {
  financial: boolean;
  branchIds: string[] | null;
  warehouseIds: string[] | null;
  categories: Category[];
}
export interface PageInput {
  page: number;
  pageSize: number;
}
export interface Page<T> {
  data: T[];
  meta: PageInput & { total: number };
}
export interface RosterQuery extends PageInput {
  branchId?: string | undefined;
  userId?: string | undefined;
  from: Date;
  to: Date;
}
export interface ChangeQuery extends PageInput {
  branchId?: string | undefined;
  status?: string | undefined;
}
export interface NoticeQuery extends PageInput {
  category?: Category | undefined;
  unreadOnly: boolean;
}
export interface ShiftInput {
  userId: string;
  branchId: string;
  startsAt: Date;
  endsAt: Date;
  note: string;
}
