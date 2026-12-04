import ExcelJS from "exceljs";
import { sortDietary } from "./dietary";
import { finalise, type FinalTally } from "./seating";
import type { GuestState } from "./types";
import { istFull } from "../time";

/**
 * The final report as a spreadsheet.
 *
 * The emailed report is deliberately terse, because its format is fixed. This
 * is the version a host actually works from: one row per guest with the
 * things they need to act on, and the two summaries they would otherwise
 * count by hand.
 *
 * Column order follows how a host reads a list - who, how to reach them,
 * whether they matter more, what happened, how many places to set - rather
 * than the order the fields happen to exist in the database.
 */

export interface ReportEvent {
  event_id: string;
  event_name: string;
  venue_capacity: number;
  host_email: string;
  invites_started_at: Date;
  window_closes_at: Date;
  closed_at: Date | null;
  status: string;
}

const HEADER_FILL = "FF2F5D3A";
const BAND_FILL = "FFEEF3EC";

/** The status words, in the order a host wants to read them. */
const STATUS_ORDER: Record<string, number> = {
  ATTENDING: 0,
  WAITLISTED: 1,
  DECLINED: 2,
  NO_REPLY: 3,
};

function describeDietary(needs: { requirement: string; count: number }[]): string {
  if (needs.length === 0) return "";
  return sortDietary(needs)
    .map((n) => (n.count > 1 ? `${n.requirement} x${n.count}` : n.requirement))
    .join(", ");
}

function repliedWord(g: GuestState): string {
  if (g.bounced) return "No - address bounced";
  if (g.opted_out) return "Yes - asked not to be emailed";
  if (g.replies_count > 0) return "Yes";
  return "No";
}

function styleHeader(row: ExcelJS.Row): void {
  row.font = { bold: true, color: { argb: "FFFFFFFF" }, size: 11 };
  row.fill = {
    type: "pattern",
    pattern: "solid",
    fgColor: { argb: HEADER_FILL },
  };
  row.alignment = { vertical: "middle" };
  row.height = 22;
}

/**
 * Build the workbook. Three sheets: the guest list a host works from, the
 * kitchen summary, and the event's own numbers for the record.
 */
export async function buildReportWorkbook(
  event: ReportEvent,
  guests: GuestState[],
): Promise<{ buffer: Buffer; tally: FinalTally }> {
  const tally = finalise(guests, event.venue_capacity);
  const guestById = new Map(guests.map((g) => [g.guest_id, g]));

  const wb = new ExcelJS.Workbook();
  wb.creator = "Basil & Brass Events";
  wb.created = new Date();

  /* ------------------------------------------------------- guest list --- */

  const sheet = wb.addWorksheet("Guest list", {
    views: [{ state: "frozen", ySplit: 1 }],
  });

  sheet.columns = [
    { header: "Guest ID", key: "guest_id", width: 12 },
    { header: "Name", key: "name", width: 26 },
    { header: "Email", key: "email", width: 34 },
    { header: "VIP", key: "vip", width: 8 },
    { header: "Status", key: "status", width: 14 },
    { header: "Seats", key: "seats", width: 8 },
    { header: "Bringing", key: "plus_ones", width: 10 },
    { header: "Dietary requirements", key: "dietary", width: 32 },
    { header: "Replied", key: "replied", width: 24 },
    { header: "Reminders sent", key: "reminders", width: 16 },
  ];
  styleHeader(sheet.getRow(1));

  // Attending first, then waitlisted, then declined, then silence; inside
  // each group, the order they appeared in the uploaded sheet.
  const ordered = [...tally.outcomes].sort(
    (a, b) =>
      (STATUS_ORDER[a.status] ?? 9) - (STATUS_ORDER[b.status] ?? 9) ||
      a.roster_order - b.roster_order,
  );

  for (const outcome of ordered) {
    const g = guestById.get(outcome.guest_id);
    const row = sheet.addRow({
      guest_id: outcome.guest_id,
      name: outcome.name,
      email: outcome.email,
      vip: outcome.vip ? "Yes" : "",
      status: outcome.status,
      seats: outcome.seats,
      plus_ones: g ? g.plus_ones : 0,
      dietary: g ? describeDietary(g.dietary) : "",
      replied: g ? repliedWord(g) : "No",
      reminders: g ? g.reminders_sent : 0,
    });

    if (outcome.vip) {
      row.getCell("vip").font = { bold: true, color: { argb: "FF7A5A14" } };
    }
    if (outcome.status === "ATTENDING") {
      row.getCell("status").font = { bold: true, color: { argb: "FF2F5D3A" } };
      row.fill = { type: "pattern", pattern: "solid", fgColor: { argb: BAND_FILL } };
    } else if (outcome.status === "WAITLISTED") {
      row.getCell("status").font = { bold: true, color: { argb: "FF9A4B0F" } };
    } else if (outcome.status === "NO_REPLY") {
      row.getCell("status").font = { color: { argb: "FF1E4A7A" } };
    }
    row.getCell("seats").alignment = { horizontal: "center" };
    row.getCell("plus_ones").alignment = { horizontal: "center" };
    row.getCell("reminders").alignment = { horizontal: "center" };
  }

  const totalRow = sheet.addRow({
    guest_id: "",
    name: "Total headcount",
    email: "",
    vip: "",
    status: "",
    seats: tally.totalHeadcount,
    plus_ones: "",
    dietary: "",
    replied: "",
    reminders: "",
  });
  totalRow.font = { bold: true };
  totalRow.getCell("seats").alignment = { horizontal: "center" };
  totalRow.getCell("name").alignment = { horizontal: "right" };
  sheet.autoFilter = { from: "A1", to: { row: 1, column: 10 } };

  /* ---------------------------------------------------------- kitchen --- */

  const kitchen = wb.addWorksheet("Dietary summary");
  kitchen.columns = [
    { header: "Requirement", key: "requirement", width: 28 },
    { header: "People", key: "count", width: 10 },
  ];
  styleHeader(kitchen.getRow(1));

  if (tally.dietary.length === 0) {
    kitchen.addRow({ requirement: "None", count: 0 });
  } else {
    for (const need of tally.dietary) {
      kitchen.addRow({ requirement: need.requirement, count: need.count });
    }
    const sum = kitchen.addRow({
      requirement: "Total covered",
      count: tally.dietary.reduce((n, d) => n + d.count, 0),
    });
    sum.font = { bold: true };
  }
  kitchen.getColumn("count").alignment = { horizontal: "center" };

  /* ------------------------------------------------------------ event --- */

  const summary = wb.addWorksheet("Event");
  summary.columns = [
    { header: "Field", key: "field", width: 28 },
    { header: "Value", key: "value", width: 46 },
  ];
  styleHeader(summary.getRow(1));

  const waiting = tally.waitlisted.length;
  for (const [field, value] of [
    ["Event ID", event.event_id],
    ["Event name", event.event_name],
    ["Host", event.host_email],
    ["Venue capacity", event.venue_capacity],
    ["Invitations sent", istFull(event.invites_started_at) + " IST"],
    ["RSVP window closed", istFull(event.window_closes_at) + " IST"],
    ["Status", event.status],
    ["Guests invited", guests.length],
    ["Attending", tally.outcomes.filter((o) => o.status === "ATTENDING").length],
    ["Total headcount (with plus-ones)", tally.totalHeadcount],
    ["Seats free", Math.max(0, event.venue_capacity - tally.totalHeadcount)],
    ["Waitlisted guests", waiting],
    ["People waiting", tally.waitlistedPeople],
    ["Declined", tally.outcomes.filter((o) => o.status === "DECLINED").length],
    ["No reply", tally.outcomes.filter((o) => o.status === "NO_REPLY").length],
    ["VIPs who never replied", tally.silentVips.length],
  ] as Array<[string, string | number]>) {
    const row = summary.addRow({ field, value });
    row.getCell("field").font = { bold: true };
  }

  const buffer = Buffer.from(await wb.xlsx.writeBuffer());
  return { buffer, tally };
}

/** The filename the browser saves it as. */
export function reportFileName(event: ReportEvent): string {
  const safe = `${event.event_id}-${event.event_name}`
    .replace(/[^A-Za-z0-9 _-]+/g, "")
    .trim()
    .replace(/\s+/g, "-")
    .slice(0, 60);
  return `${safe || "headcount"}-headcount.xlsx`;
}
