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

/**
 * Top-level domains that are not real and are nearly always a slip for .com.
 * `.cm` and `.co` are deliberately absent: both are real countries, and a
 * blanket rule would reject genuine Cameroonian and Colombian addresses.
 */
const FAKE_COM_TLDS = new Set([
  "con",
  "ocm",
  "vom",
  "cpm",
  "comm",
  "c0m",
  "xom",
  "cim",
  "cok",
  "som",
  "clm",
  "co m",
]);

/**
 * Mail providers that use exactly one domain. Anything else under the same
 * first label - gmail.cm, gmail.co, gmail.in - is a typo, with no genuine
 * address to catch by mistake. Providers with real country domains
 * (hotmail.co.uk, yahoo.co.in) are deliberately not in this list.
 */
const SINGLE_DOMAIN_PROVIDERS: Record<string, string> = {
  gmail: "gmail.com",
  googlemail: "googlemail.com",
  icloud: "icloud.com",
  protonmail: "protonmail.com",
  rediffmail: "rediffmail.com",
};

/** Misspellings of provider names themselves, which the rule above misses. */
const MISSPELLED_DOMAINS: Record<string, string> = {
  "gmial.com": "gmail.com",
  "gmai.com": "gmail.com",
  "gmaill.com": "gmail.com",
  "gnail.com": "gmail.com",
  "gmail.comm": "gmail.com",
  "gamil.com": "gmail.com",
  "gmail.col": "gmail.com",
  "yahooo.com": "yahoo.com",
  "yaho.com": "yahoo.com",
  "yahoo.cm": "yahoo.com",
  "yahoo.co": "yahoo.com",
  "hotmial.com": "hotmail.com",
  "hotmai.com": "hotmail.com",
  "hotmail.cm": "hotmail.com",
  "hotmail.co": "hotmail.com",
  "outlok.com": "outlook.com",
  "outloook.com": "outlook.com",
  "outlook.cm": "outlook.com",
  "outlook.co": "outlook.com",
  "iclould.com": "icloud.com",
  "icloud.co": "icloud.com",
};

/**
 * Catch an address that is perfectly well formed but almost certainly wrong.
 *
 * `abc@gmail.cm` passes every syntax check there is - `.cm` is Cameroon, a
 * real top-level domain - so nothing about its shape is invalid. It is still a
 * typo for gmail.com, and the only way anyone finds out is a bounce that may
 * arrive hours later, or a guest who is simply never heard from.
 *
 * Returns the address it was probably meant to be, or null when there is no
 * reason to doubt it. Deliberately narrow: a false positive here blocks a
 * whole upload, so this only fires where there is no plausible genuine
 * address to catch by mistake.
 */
export function suggestEmailCorrection(value: string): string | null {
  const email = value.trim().toLowerCase();
  const at = email.lastIndexOf("@");
  if (at < 1) return null;

  const local = value.trim().slice(0, at);
  const domain = email.slice(at + 1);
  if (!domain) return null;

  const direct = MISSPELLED_DOMAINS[domain];
  if (direct) return `${local}@${direct}`;

  const labels = domain.split(".");
  const tld = labels[labels.length - 1];
  const firstLabel = labels[0];

  const provider = SINGLE_DOMAIN_PROVIDERS[firstLabel];
  if (provider && domain !== provider) {
    return `${local}@${provider}`;
  }

  if (FAKE_COM_TLDS.has(tld)) {
    return `${local}@${[...labels.slice(0, -1), "com"].join(".")}`;
  }

  return null;
}

export function isValidEmail(value: string): boolean {
  const s = value.trim();
  if (s.length === 0 || s.length > 254) return false;
  if (s.includes("..")) return false;
  if (!EMAIL_RE.test(s)) return false;
  const tld = s.split(".").pop() ?? "";
  return /^[A-Za-z]{2,}$/.test(tld);
}
