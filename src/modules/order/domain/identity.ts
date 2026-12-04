/** Order codes, business dates, phone normalisation and idempotency hashing. Pure. */
import { createHash } from "node:crypto";

const VIETNAM_TIME_ZONE = "Asia/Ho_Chi_Minh";
const dateFormat = new Intl.DateTimeFormat("en-CA", {
  timeZone: VIETNAM_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** Calendar date in Vietnam time as `YYYY-MM-DD` (BR-19 numbering resets per local day). */
export function businessDate(at: Date): string {
  return dateFormat.format(at);
}

/** Midnight UTC of a `YYYY-MM-DD` date, for `@db.Date` columns. */
export const dateOnly = (isoDate: string) => new Date(`${isoDate}T00:00:00.000Z`);

/** BR-19: `CN01-261204-0012`. */
export function orderCode(branchCode: string, isoDate: string, sequence: number): string {
  if (!Number.isInteger(sequence) || sequence < 1) throw new Error("Invalid order sequence.");
  const yymmdd = isoDate.slice(2).replaceAll("-", "");
  return `${branchCode}-${yymmdd}-${String(sequence).padStart(4, "0")}`;
}

/**
 * BR-03: strips spaces and punctuation, maps `+84…`/`84…` to `0…`.
 * Returns null when the result is not a Vietnamese mobile number `^0[0-9]{9}$`.
 */
export function normalizePhone(raw: string): string | null {
  let digits = raw.trim().replace(/[\s.()-]/g, "");
  if (digits.startsWith("+84")) digits = `0${digits.slice(3)}`;
  else if (/^84\d{9}$/.test(digits)) digits = `0${digits.slice(2)}`;
  return /^0[0-9]{9}$/.test(digits) ? digits : null;
}

/** Deterministic JSON: object keys sorted at every level, so equal content hashes equally. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, item]) => item !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`).join(",")}}`;
}

/**
 * Hash stored with an order to recognise a retried request (D-O13). The caller identity is part of
 * the hash, so another caller reusing the key gets a conflict instead of someone else's order.
 */
export function requestHash(caller: string, body: unknown): string {
  return createHash("sha256")
    .update(`${caller}\n${canonicalJson(body)}`)
    .digest("hex");
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const isUuid = (value: string) => UUID.test(value);
