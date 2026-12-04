import { z } from "zod";
import { itemGroups } from "../domain/inventory.js";

export const idSchema = z.uuid();
export const groupSchema = z.enum(itemGroups);
export const quantitySchema = z.string().regex(/^(?:0|[1-9]\d{0,8})(?:\.\d{1,3})?$/);
const name = z.string().trim().normalize("NFC").min(1).max(160);
const storage = z.string().trim().max(1000);
const shelfLifeDays = z.number().int().min(1).max(36500).nullable();
export const listItemsSchema = z
  .object({
    page: z.coerce.number().int().min(1).max(100_000).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(20),
    q: z.string().trim().max(160).optional(),
    group: groupSchema.optional(),
    kind: z.enum(["RAW", "PREPARED", "PACKAGING"]).optional(),
    includeInactive: z
      .enum(["true", "false"])
      .transform((value) => value === "true")
      .default(false),
  })
  .strict();
export const createItemSchema = z
  .object({
    code: z
      .string()
      .trim()
      .toUpperCase()
      .min(1)
      .max(40)
      .regex(/^[A-Z0-9_-]+$/),
    name,
    group: groupSchema,
    baseUnitId: idSchema,
    minimum: quantitySchema.default("0"),
    storage: storage.default(""),
    shelfLifeDays: shelfLifeDays.default(null),
  })
  .strict();
export const updateItemSchema = z
  .object({
    lockVersion: z.number().int().min(0).max(2_000_000_000),
    name: name.optional(),
    minimum: quantitySchema.optional(),
    storage: storage.optional(),
    shelfLifeDays: shelfLifeDays.optional(),
  })
  .strict()
  .refine(
    ({ lockVersion: _lockVersion, ...patch }) =>
      Object.values(patch).some((value) => value !== undefined),
    { message: "Supply at least one item field." },
  );
