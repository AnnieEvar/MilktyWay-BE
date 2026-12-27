import { z } from "zod";
import { salesChannels } from "../domain/promotion.js";

export const idSchema = z.uuid();

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const hour = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const channel = z.enum(salesChannels);
const page = {
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
};
const lockVersion = z.number().int().min(0);

/** BR-P01..P05 field formats; cross-field rules run in the service on the merged promotion. */
const fields = {
  code: z
    .string()
    .trim()
    .transform((value) => value.toUpperCase())
    .pipe(z.string().regex(/^[A-Z0-9-]{3,30}$/)),
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(1000),
  /** M07: shown with the promotion; pricing never reads it. */
  benefit: z.string().trim().max(200),
  naturalRuleText: z.string().trim().max(2000),
  discountType: z.enum(["PERCENT", "FIXED", "BUY_X_GET_Y"]),
  discountValue: z.number().int().min(0).max(10_000_000),
  buyQuantity: z.number().int().min(1).max(20).nullable(),
  giftQuantity: z.number().int().min(1).max(20).nullable(),
  productId: z.uuid().nullable(),
  categoryId: z.uuid().nullable(),
  minQuantity: z.number().int().min(1).max(99),
  channels: z
    .array(channel)
    .min(1)
    .max(3)
    .refine((list) => new Set(list).size === list.length, "Kênh bị trùng."),
  branchMode: z.enum(["ALL", "INCLUDE", "EXCLUDE"]),
  branchIds: z.array(z.uuid()).max(200),
  startsOn: isoDate,
  endsOn: isoDate,
  hourFrom: hour,
  hourTo: hour,
  budgetVnd: z.number().int().min(1).max(1_000_000_000),
  usageLimit: z.number().int().min(1).max(1_000_000),
  usageScope: z.enum(["CHAIN", "BRANCH", "DAILY"]),
  oncePerMember: z.boolean(),
  stackWithMemberTier: z.boolean(),
  stacking: z.enum(["EXCLUSIVE", "STACKABLE"]),
  priority: z.number().int().min(1).max(5),
};

// --- P3 ---------------------------------------------------------------------
export const createSchema = z
  .object({
    ...fields,
    description: fields.description.default(""),
    benefit: fields.benefit.default(""),
    naturalRuleText: fields.naturalRuleText.default(""),
    discountValue: fields.discountValue.default(0),
    buyQuantity: fields.buyQuantity.default(null),
    giftQuantity: fields.giftQuantity.default(null),
    productId: fields.productId.default(null),
    categoryId: fields.categoryId.default(null),
    minQuantity: fields.minQuantity.default(1),
    branchMode: fields.branchMode.default("ALL"),
    branchIds: fields.branchIds.default([]),
    usageScope: fields.usageScope.default("CHAIN"),
    oncePerMember: fields.oncePerMember.default(false),
    stackWithMemberTier: fields.stackWithMemberTier.default(false),
    stacking: fields.stacking.default("EXCLUSIVE"),
    priority: fields.priority.default(1),
    activate: z.boolean().default(false),
  })
  .strict();

// --- P4 ---------------------------------------------------------------------
export const updateSchema = z
  .object({
    ...Object.fromEntries(Object.entries(fields).map(([key, schema]) => [key, schema.optional()])),
    lockVersion,
  } as { [K in keyof typeof fields]: z.ZodOptional<(typeof fields)[K]> } & {
    lockVersion: typeof lockVersion;
  })
  .strict();

// --- P1, P5–P10 ---------------------------------------------------------------
const effectiveStatuses = z.enum(["DRAFT", "SCHEDULED", "ACTIVE", "ENDED"]);
export const listQuerySchema = z
  .object({
    effectiveStatus: z
      .string()
      .transform((value) =>
        value
          .split(",")
          .map((part) => part.trim())
          .filter(Boolean),
      )
      .pipe(z.array(effectiveStatuses).min(1).max(4))
      .optional(),
    channel: channel.optional(),
    branchId: z.uuid().optional(),
    q: z.string().trim().min(1).max(100).optional(),
    sort: z.enum(["-createdAt", "startsOn", "-priority"]).default("-createdAt"),
    ...page,
  })
  .strict();

export const deleteQuerySchema = z.object({ lockVersion: z.coerce.number().int().min(0) }).strict();
export const lockVersionSchema = z.object({ lockVersion }).strict();
export const endSchema = z
  .object({ lockVersion, reason: z.string().trim().min(3).max(500) })
  .strict();
export const branchScopeSchema = z
  .object({
    branchId: z.uuid(),
    enabled: z.boolean(),
    promotions: z
      .array(z.object({ id: z.uuid(), lockVersion }).strict())
      .min(1)
      .max(100)
      .refine((list) => new Set(list.map((p) => p.id)).size === list.length, "Trùng khuyến mãi."),
  })
  .strict();
export const redemptionsQuerySchema = z
  .object({
    status: z.enum(["APPLIED", "RELEASED"]).optional(),
    branchId: z.uuid().optional(),
    from: isoDate.optional(),
    to: isoDate.optional(),
    ...page,
  })
  .strict();
export const availableQuerySchema = z.object({ branchId: z.uuid(), channel }).strict();

// --- PM-2 members (doc/modules/promotion/07-members.md §3) -------------------------

const phone = z
  .string()
  .trim()
  .regex(/^0[0-9]{9}$/);
export const memberIdSchema = z.uuid();
export const memberListQuerySchema = z.object({
  q: z.string().trim().max(100).optional(),
  tier: z.enum(["BRONZE", "SILVER", "GOLD", "VIP"]).optional(),
  sort: z.enum(["-lastOrderAt", "-points", "-joinedAt", "name"]).default("-lastOrderAt"),
  ...page,
});
export const memberLookupQuerySchema = z.object({ phone });
export const loyaltyPageQuerySchema = z.object(page);
export const enrollMemberSchema = z.object({
  phone,
  fullName: z.string().trim().min(1).max(120),
  email: z
    .string()
    .trim()
    .max(254)
    .pipe(z.email())
    .nullish()
    .transform((value) => value ?? null),
  consent: z.literal(true),
});

// --- Customer account: B02 address book, B03 favourites --------------------------------

const addressFields = {
  label: z.string().trim().min(1).max(40),
  recipientName: z.string().trim().min(1).max(120),
  phone,
  address: z.string().trim().min(5).max(300),
};
export const addressIdSchema = z.uuid();
export const createAddressSchema = z
  .object({ ...addressFields, isDefault: z.boolean().default(false) })
  .strict();
export const updateAddressSchema = z
  .object({
    label: addressFields.label.optional(),
    recipientName: addressFields.recipientName.optional(),
    phone: addressFields.phone.optional(),
    address: addressFields.address.optional(),
    isDefault: z.literal(true).optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, { message: "Nothing to update." });
export const productIdSchema = z.uuid();
export const favoritesQuerySchema = z.object({ branchId: z.uuid().optional() }).strict();
