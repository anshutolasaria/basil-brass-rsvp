/** Everything the host and the dashboard see is in India Standard Time. */
export const IST_TIME_ZONE = "Asia/Kolkata";

const timeFormatter = new Intl.DateTimeFormat("en-IN", {
  timeZone: IST_TIME_ZONE,
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

const dateTimeFormatter = new Intl.DateTimeFormat("en-IN", {
  timeZone: IST_TIME_ZONE,
  day: "2-digit",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

const fullFormatter = new Intl.DateTimeFormat("en-IN", {
  timeZone: IST_TIME_ZONE,
  day: "2-digit",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

function asDate(value: Date | string | number | null | undefined): Date | null {
  if (value === null || value === undefined) return null;
  const d = value instanceof Date ? value : new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** "11:00" */
export function istTime(value: Date | string | number | null | undefined): string {
  const d = asDate(value);
  return d ? timeFormatter.format(d) : "--:--";
}

/** "08 Dec, 11:00" */
export function istDateTime(value: Date | string | number | null | undefined): string {
  const d = asDate(value);
  return d ? dateTimeFormatter.format(d) : "--";
}

/** "08 Dec 2026, 11:00" */
export function istFull(value: Date | string | number | null | undefined): string {
  const d = asDate(value);
  return d ? fullFormatter.format(d) : "--";
}

const dateKeyFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: IST_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** "2026-12-01" in IST. Used to decide whether two moments are the same day. */
export function istDateKey(value: Date | string | number): string {
  const d = asDate(value);
  return d ? dateKeyFormatter.format(d) : "";
}

/** True when both moments fall on the same calendar day in IST. */
export function sameIstDay(
  a: Date | string | number,
  b: Date | string | number,
): boolean {
  const ka = istDateKey(a);
  return ka !== "" && ka === istDateKey(b);
}

/** "4m 12s", or "closed" once the deadline has passed. */
export function countdown(target: Date | string | number, from: Date = new Date()): string {
  const d = asDate(target);
  if (!d) return "--";
  const ms = d.getTime() - from.getTime();
  if (ms <= 0) return "closed";
  const totalSeconds = Math.floor(ms / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (hours > 0) return `${hours}h ${minutes}m`;
  return `${minutes}m ${String(seconds).padStart(2, "0")}s`;
}
