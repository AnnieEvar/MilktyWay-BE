import { z } from "zod";
import { paymentMethods } from "../domain/payment.js";

export const paymentId = z.uuid();
export const paymentKey = z.uuid().transform((v) => v.toLowerCase());
export const createPaymentSchema = z
  .object({ method: z.enum(paymentMethods), shiftId: z.uuid().optional() })
  .strict();
export const confirmPaymentSchema = z
  .object({
    outcome: z.enum(["SUCCEEDED", "FAILED", "CANCELLED"]).default("SUCCEEDED"),
    tenderedVnd: z.number().int().min(0).max(2_000_000_000).optional(),
    note: z.string().trim().max(300).default(""),
  })
  .strict();
export const refundSchema = z
  .object({
    amountVnd: z.number().int().min(1).max(2_000_000_000),
    reason: z.string().trim().min(1).max(300),
    shiftId: z.uuid().optional(),
  })
  .strict();
export const mockSchema = z
  .object({
    token: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
    outcome: z.enum(["SUCCEEDED", "FAILED", "CANCELLED"]).optional(),
  })
  .strict();
