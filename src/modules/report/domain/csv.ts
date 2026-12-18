/** CSV writing for exports (BR-R12). Pure. */

export const CSV_BOM = "\uFEFF";
export const CSV_MAX_ROWS = 50_000;

export type CsvValue = string | number | null | undefined;

/** One cell: formula-like text is neutralised, separators and quotes are quoted. */
export function csvCell(value: CsvValue): string {
  if (value === null || value === undefined) return "";
  let text = String(value);
  if (typeof value === "string" && /^[=+\-@]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

export const csvLine = (values: readonly CsvValue[]) => `${values.map(csvCell).join(",")}\r\n`;

/** A whole document: BOM, header and rows. */
export const csvDocument = (header: readonly string[], rows: readonly (readonly CsvValue[])[]) =>
  CSV_BOM + csvLine(header) + rows.map(csvLine).join("");

/** `{report}_{from}_{to}_{yyyyMMddHHmm}.csv` in Vietnam time. */
export function csvFileName(report: string, from: string, to: string, at: Date): string {
  const vn = new Date(at.getTime() + 7 * 3_600_000).toISOString();
  const stamp = vn.slice(0, 16).replace(/[-T:]/g, "");
  return `${report}_${from}_${to}_${stamp}.csv`;
}
