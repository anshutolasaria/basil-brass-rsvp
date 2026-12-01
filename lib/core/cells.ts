/** Helpers for turning whatever ExcelJS hands back into a trimmed string. */

/** Normalise a sheet name or column header: trimmed, lower-cased, spaces and
 *  punctuation collapsed to single underscores. "Guest ID" -> "guest_id". */
export function normaliseHeader(value: unknown): string {
  return cellToString(value)
    .toLowerCase()
    .replace(/[\s\-.]+/g, "_")
    .replace(/[^a-z0-9_]/g, "")
    .replace(/_+/g, "_")
    .replace(/^_|_$/g, "");
}

/**
 * ExcelJS cell values come in many shapes: plain strings and numbers, but also
 * rich text, hyperlinks, formulas with cached results, dates, errors and null.
 * Every one of them has to become a trimmed string without throwing.
 */
export function cellToString(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value.trim();
  if (typeof value === "number") {
    return Number.isFinite(value) ? String(value).trim() : "";
  }
  if (typeof value === "boolean") return value ? "TRUE" : "FALSE";
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "object") {
    const o = value as Record<string, unknown>;
    if (Array.isArray(o.richText)) {
      // Join first, trim once: trimming each fragment would glue words
      // together ("Neha " + "Joshi" must stay two words).
      return (o.richText as Array<{ text?: unknown }>)
        .map((part) => (part?.text === undefined || part?.text === null ? "" : String(part.text)))
        .join("")
        .trim();
    }
    if ("text" in o && o.text !== undefined && o.text !== null) {
      return cellToString(o.text);
    }
    if ("result" in o) {
      // A formula cell. If the cached result is an error object there is no
      // usable value; treat it as blank rather than printing "#REF!".
      const r = o.result as unknown;
      if (r && typeof r === "object" && "error" in (r as object)) return "";
      return cellToString(r);
    }
    if ("hyperlink" in o && typeof o.hyperlink === "string") {
      return o.hyperlink.replace(/^mailto:/i, "").trim();
    }
    if ("error" in o) return "";
  }
  return String(value).trim();
}

/** A number that may have arrived as a number or as a numeric string. */
export function cellToNumber(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  const s = cellToString(value).replace(/,/g, "");
  if (s === "") return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

const TRUTHY = new Set(["yes", "y", "true", "1", "t"]);
const FALSY = new Set(["no", "n", "false", "0", "f", ""]);

/**
 * `vip` parsing. Yes/Y/True/1 is a VIP; No/N/False/0/blank is not; anything
 * else is a validation error, so the caller gets `null` and names the row.
 */
export function parseVip(value: unknown): boolean | null {
  const raw = cellToString(value).toLowerCase();
  if (TRUTHY.has(raw)) return true;
  if (FALSY.has(raw)) return false;
  // Excel may hand back a real boolean, which cellToString renders as TRUE/FALSE.
  if (raw === "true") return true;
  if (raw === "false") return false;
  return null;
}

// Deliberately strict enough to catch typos, loose enough not to reject real
// addresses. No attempt to be RFC 5322 complete.
const EMAIL_RE = /^[^\s@,;:<>()[\]\\"]+@[^\s@,;:<>()[\]\\".]+(\.[^\s@,;:<>()[\]\\".]+)+$/;

export function isValidEmail(value: string): boolean {
  const s = value.trim();
  if (s.length === 0 || s.length > 254) return false;
  if (s.includes("..")) return false;
  if (!EMAIL_RE.test(s)) return false;
  const tld = s.split(".").pop() ?? "";
  return /^[A-Za-z]{2,}$/.test(tld);
}
