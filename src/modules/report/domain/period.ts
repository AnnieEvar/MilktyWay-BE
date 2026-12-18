/** Report periods and time buckets, all in Vietnam calendar days (01 §4.1 BR-R02..R05). Pure. */
import { AppError } from "../../../shared/application/errors.js";

export const rpError = (status: number, code: string, message: string, details?: unknown) =>
  new AppError(status, code, message, details);

export const MAX_RANGE_DAYS = 366;
export const MAX_RANGE_MONTHS = 12;

export type TimeGroup = "hour" | "day" | "week" | "month" | "quarter";
export const timeGroups: readonly TimeGroup[] = ["hour", "day", "week", "month", "quarter"];

export interface DateRange {
  from: string;
  to: string;
}

const DAY = 86_400_000;
const utc = (iso: string) => Date.parse(`${iso}T00:00:00Z`);
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);

export const addDays = (date: string, days: number) => iso(utc(date) + days * DAY);
/** Inclusive number of days in a range. */
export const dayCount = ({ from, to }: DateRange) => Math.round((utc(to) - utc(from)) / DAY) + 1;
export const lastDayOfMonth = (month: string) => {
  const [y, m] = month.split("-").map(Number) as [number, number];
  return iso(Date.UTC(y, m, 0));
};
export const monthOf = (date: string) => date.slice(0, 7);
export const addMonths = (month: string, months: number) => {
  const [y, m] = month.split("-").map(Number) as [number, number];
  const d = new Date(Date.UTC(y, m - 1 + months, 1));
  return d.toISOString().slice(0, 7);
};
const ddmm = (date: string) => `${date.slice(8, 10)}/${date.slice(5, 7)}`;
export const ddmmyyyy = (date: string) => `${ddmm(date)}/${date.slice(0, 4)}`;

const validDate = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value) && iso(utc(value)) === value;

/** BR-R02: explicit range or the last 30 days up to today. */
export function resolveRange(
  input: { from?: string | undefined; to?: string | undefined },
  today: string,
): DateRange {
  const to = input.to ?? (input.from && input.from > today ? input.from : today);
  const from = input.from ?? addDays(to, -29);
  if (!validDate(from) || !validDate(to) || from > to)
    throw rpError(422, "VALIDATION_ERROR", "Request validation failed.", [
      { path: "from", code: "custom", message: "Khoảng ngày không hợp lệ." },
    ]);
  if (dayCount({ from, to }) > MAX_RANGE_DAYS)
    throw rpError(422, "RP_RANGE_TOO_LONG", "Khoảng thời gian tối đa là 366 ngày.");
  return { from, to };
}

/** BR-R03: the same number of days just before `from`. */
export const previousRange = (range: DateRange): DateRange => ({
  from: addDays(range.from, -dayCount(range)),
  to: addDays(range.from, -1),
});

/** Monday of the ISO week of a date. */
export function mondayOf(date: string): string {
  const weekday = (new Date(utc(date)).getUTCDay() + 6) % 7; // 0 = Monday
  return addDays(date, -weekday);
}

/** ISO year and week number of a date. */
export function isoWeek(date: string): { year: number; week: number } {
  const thursday = addDays(mondayOf(date), 3);
  const year = Number(thursday.slice(0, 4));
  const week = Math.floor((utc(thursday) - Date.UTC(year, 0, 1)) / DAY / 7) + 1;
  return { year, week };
}

/** Dashboard presets (BR-R02, BR-R03). */
export function presetRange(
  range: "today" | "week" | "month",
  today: string,
): { current: DateRange; previous: DateRange } {
  if (range === "today") {
    const yesterday = addDays(today, -1);
    return { current: { from: today, to: today }, previous: { from: yesterday, to: yesterday } };
  }
  if (range === "week") {
    const monday = mondayOf(today);
    const days = dayCount({ from: monday, to: today });
    const prior = addDays(monday, -7);
    return {
      current: { from: monday, to: today },
      previous: { from: prior, to: addDays(prior, days - 1) },
    };
  }
  const first = `${monthOf(today)}-01`;
  const days = dayCount({ from: first, to: today });
  const priorMonth = addMonths(monthOf(today), -1);
  const priorFirst = `${priorMonth}-01`;
  const priorEnd = addDays(priorFirst, days - 1);
  const priorLast = lastDayOfMonth(priorMonth);
  return {
    current: { from: first, to: today },
    previous: { from: priorFirst, to: priorEnd < priorLast ? priorEnd : priorLast },
  };
}

export interface Bucket {
  key: string;
  label: string;
  /** Calendar span of the bucket (null for hours). */
  from: string | null;
  to: string | null;
}

const quarterOf = (date: string) => Math.floor((Number(date.slice(5, 7)) - 1) / 3) + 1;

/** The bucket key of a SQL group value (week arrives as its Monday, others as their key). */
export function bucketKey(group: TimeGroup, raw: string): string {
  if (group !== "week") return raw;
  const { year, week } = isoWeek(raw);
  return `${year}-W${String(week).padStart(2, "0")}`;
}

/** Every bucket of a range, in order, so empty ones still get a row (BR-R05). */
export function buckets(group: TimeGroup, range: DateRange): Bucket[] {
  if (group === "hour")
    return Array.from({ length: 24 }, (_, hour) => ({
      key: String(hour),
      label: `${String(hour).padStart(2, "0")}:00–${String(hour).padStart(2, "0")}:59`,
      from: null,
      to: null,
    }));
  const result: Bucket[] = [];
  if (group === "day") {
    for (let d = range.from; d <= range.to; d = addDays(d, 1))
      result.push({ key: d, label: ddmmyyyy(d), from: d, to: d });
    return result;
  }
  if (group === "week") {
    for (let monday = mondayOf(range.from); monday <= range.to; monday = addDays(monday, 7)) {
      const sunday = addDays(monday, 6);
      const { week } = isoWeek(monday);
      result.push({
        key: bucketKey("week", monday),
        label: `Tuần ${week} (${ddmm(monday)}–${ddmm(sunday)})`,
        from: monday,
        to: sunday,
      });
    }
    return result;
  }
  if (group === "month") {
    for (let m = monthOf(range.from); m <= monthOf(range.to); m = addMonths(m, 1))
      result.push({
        key: m,
        label: `Tháng ${m.slice(5, 7)}/${m.slice(0, 4)}`,
        from: `${m}-01`,
        to: lastDayOfMonth(m),
      });
    return result;
  }
  const seen = new Set<string>();
  for (let m = monthOf(range.from); m <= monthOf(range.to); m = addMonths(m, 1)) {
    const q = quarterOf(`${m}-01`);
    const key = `${m.slice(0, 4)}-Q${q}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const first = `${m.slice(0, 4)}-${String((q - 1) * 3 + 1).padStart(2, "0")}`;
    result.push({
      key,
      label: `Quý ${q}/${m.slice(0, 4)}`,
      from: `${first}-01`,
      to: lastDayOfMonth(addMonths(first, 2)),
    });
  }
  return result;
}

/** Days of a bucket that fall inside the range (for per-day averages). */
export function overlapDays(bucket: Bucket, range: DateRange): number {
  if (!bucket.from || !bucket.to) return dayCount(range);
  const from = bucket.from > range.from ? bucket.from : range.from;
  const to = bucket.to < range.to ? bucket.to : range.to;
  return from > to ? 0 : dayCount({ from, to });
}

/** BR-R09: whole months `[fromMonth, toMonth]`, default the previous month, at most 12. */
export function resolveMonths(
  input: { fromMonth?: string | undefined; toMonth?: string | undefined },
  today: string,
): string[] {
  const fallback = addMonths(monthOf(today), -1);
  const fromMonth = input.fromMonth ?? input.toMonth ?? fallback;
  const toMonth = input.toMonth ?? (input.fromMonth ? fromMonth : fallback);
  if (fromMonth > toMonth)
    throw rpError(422, "VALIDATION_ERROR", "Request validation failed.", [
      { path: "fromMonth", code: "custom", message: "Khoảng tháng không hợp lệ." },
    ]);
  const months: string[] = [];
  for (let m = fromMonth; m <= toMonth; m = addMonths(m, 1)) {
    months.push(m);
    if (months.length > MAX_RANGE_MONTHS)
      throw rpError(422, "RP_RANGE_TOO_LONG", "Khoảng thời gian tối đa là 12 tháng.");
  }
  return months;
}
