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

/** One plain sentence saying what happened to this guest, and why. */
function explain(
  outcome: { status: string; seats: number; seats_requested: number; vip: boolean },
  g: GuestState | undefined,
): string {
  const extra = g ? Math.max(0, g.plus_ones) : 0;
  switch (outcome.status) {
    case "ATTENDING":
      return extra > 0
        ? `Coming, and bringing ${extra} other${extra === 1 ? "" : "s"} - so ${outcome.seats} seats.`
        : "Coming on their own - 1 seat.";
    case "WAITLISTED":
      return `Said yes, but the room was already full. They need ${outcome.seats_requested} seat${outcome.seats_requested === 1 ? "" : "s"}, and have been told they have no confirmed place.`;
    case "DECLINED":
      if (g?.opted_out) return "Asked not to be emailed again.";
      if (g && g.clarification_sent && g.attendance === "unclear") {
        return "Their reply was unclear, we asked again, and they did not settle it - so counted as not coming.";
      }
      return "Told us they cannot come.";
    case "NO_REPLY":
      if (g?.bounced) return "The address did not work, so they never saw the invitation.";
      return outcome.vip
        ? "Never replied. A VIP, so the host was emailed about them separately."
        : "Never replied, after the invitation and every reminder.";
    default:
      return "";
  }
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
    { header: "Seats taken", key: "seats", width: 12 },
    { header: "Extra guests", key: "plus_ones", width: 13 },
    { header: "Dietary requirements", key: "dietary", width: 32 },
    { header: "Replied", key: "replied", width: 24 },
    { header: "Reminders sent", key: "reminders", width: 15 },
    { header: "What happened", key: "note", width: 56 },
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
      note: explain(outcome, g),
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
    note: "People at the table: everyone coming, plus whoever they bring.",
  });
  totalRow.font = { bold: true };
  totalRow.getCell("seats").alignment = { horizontal: "center" };
  totalRow.getCell("name").alignment = { horizontal: "right" };
  sheet.autoFilter = { from: "A1", to: { row: 1, column: 11 } };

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

  /**
   * The summary sheet.
   *
   * Written to be read, not decoded. The hard part is that one invited guest
   * can be several people, so "attending 1" and "seats taken 3" are both true
   * at once and a reader has to stop and work out why. Here the two counts sit
   * in their own columns, side by side, with a sentence beside each line
   * saying what it means - so the arithmetic is on the page instead of in the
   * reader's head.
   */
  const summary = wb.addWorksheet("Summary");
  // Keys without headers, so ExcelJS does not put an empty header row above
  // the one number the host is looking for.
  summary.columns = [
    { key: "label", width: 34 },
    { key: "guests", width: 11 },
    { key: "people", width: 11 },
    { key: "note", width: 64 },
  ];

  const attendingGuests = tally.outcomes.filter(
    (o) => o.status === "ATTENDING",
  ).length;
  const declined = tally.outcomes.filter((o) => o.status === "DECLINED").length;
  const noReply = tally.outcomes.filter((o) => o.status === "NO_REPLY").length;
  const waitingGuests = tally.waitlisted.length;
  const extras = tally.totalHeadcount - attendingGuests;
  const free = Math.max(0, event.venue_capacity - tally.totalHeadcount);

  const say = (n: number, one: string, many: string) =>
    `${n} ${n === 1 ? one : many}`;

  /** A heading row that spans the sheet. */
  const heading = (text: string) => {
    const row = summary.addRow({ label: text });
    row.font = { bold: true, color: { argb: "FFFFFFFF" }, size: 11 };
    row.fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: HEADER_FILL },
    };
    row.height = 20;
    summary.mergeCells(`A${row.number}:D${row.number}`);
    return row;
  };

  const line = (
    label: string,
    guestCount: number | string,
    peopleCount: number | string,
    note: string,
  ) => {
    const row = summary.addRow({
      label,
      guests: guestCount,
      people: peopleCount,
      note,
    });
    row.getCell("label").font = { bold: true };
    row.getCell("guests").alignment = { horizontal: "center" };
    row.getCell("people").alignment = { horizontal: "center" };
    row.getCell("note").font = { color: { argb: "FF4A5548" }, italic: true };
    return row;
  };

  /* The one number the host books against, before anything else. */
  const headline = summary.addRow({
    label: "BOOK FOR",
    guests: "",
    people: tally.totalHeadcount,
    note:
      extras === 0
        ? `${say(attendingGuests, "invited guest is", "invited guests are")} coming, and nobody is bringing anyone.`
        : attendingGuests === 1
          ? `1 invited guest is coming, and is bringing ${say(extras, "other person", "other people")}.`
          : `${attendingGuests} invited guests are coming, and are bringing ${say(extras, "other person", "others")} between them.`,
  });
  headline.font = { bold: true, size: 14, color: { argb: "FF1F3F27" } };
  headline.getCell("people").font = {
    bold: true,
    size: 16,
    color: { argb: "FF1F3F27" },
  };
  headline.getCell("people").alignment = { horizontal: "center" };
  headline.getCell("note").font = { color: { argb: "FF4A5548" } };
  headline.height = 26;
  summary.addRow({});

  heading("WHO REPLIED, AND WHAT HAPPENED");
  summary.getRow(summary.rowCount).values = [
    "WHO REPLIED, AND WHAT HAPPENED",
    "Guests",
    "People",
    "What this means",
  ];
  const sub = summary.getRow(summary.rowCount);
  sub.font = { bold: true, color: { argb: "FFFFFFFF" }, size: 11 };
  sub.fill = { type: "pattern", pattern: "solid", fgColor: { argb: HEADER_FILL } };
  sub.getCell("guests").alignment = { horizontal: "center" };
  sub.getCell("people").alignment = { horizontal: "center" };

  line(
    "Coming",
    attendingGuests,
    tally.totalHeadcount,
    extras > 0
      ? `${say(attendingGuests, "guest", "guests")} said yes and got a seat. With the ${say(extras, "person", "people")} they are bringing, that is ${say(tally.totalHeadcount, "person", "people")} at the table.`
      : `${say(attendingGuests, "guest", "guests")} said yes and got a seat, none bringing anyone.`,
  );

  line(
    "On the waitlist",
    waitingGuests,
    tally.waitlistedPeople,
    waitingGuests === 0
      ? "Everyone who said yes got a seat."
      : `${say(waitingGuests, "guest", "guests")} said yes but the room was already full. Counting who they were bringing, ${say(tally.waitlistedPeople, "person is", "people are")} waiting. They are NOT in the number above.`,
  );

  line(
    "Said no",
    declined,
    "-",
    declined === 0
      ? "Nobody declined."
      : `${say(declined, "guest", "guests")} told us they cannot come.`,
  );

  line(
    "Never replied",
    noReply,
    "-",
    noReply === 0
      ? "Everyone answered."
      : tally.silentVips.length === 0
        ? `${say(noReply, "guest", "guests")} never answered, after the invitation and every reminder. Not counted in the number above.`
        : tally.silentVips.length === noReply
          ? `${say(noReply, "guest", "guests")} never answered - ${noReply === 1 ? "a VIP, so you were emailed about them separately" : `all of them VIPs, so you were emailed about each one separately`}. Not counted in the number above.`
          : `${say(noReply, "guest", "guests")} never answered, ${say(tally.silentVips.length, "of them a VIP", "of them VIPs")} you were emailed about separately. Not counted in the number above.`,
  );

  const invited = line(
    "Invited in total",
    guests.length,
    "-",
    `Every name on the guest list you uploaded.`,
  );
  invited.getCell("guests").font = { bold: true };
  summary.addRow({});

  heading("THE ROOM");
  line(
    "Venue capacity",
    "-",
    event.venue_capacity,
    `The room holds ${say(event.venue_capacity, "person", "people")}.`,
  );
  line(
    "Seats taken",
    "-",
    tally.totalHeadcount,
    `Everyone coming, their guests included.`,
  );
  line(
    "Seats free",
    "-",
    free,
    free === 0
      ? "The room is full."
      : waitingGuests > 0
        ? `Room for ${say(free, "more person", "more people")} - but the smallest party waiting needs ${say(Math.min(...tally.waitlisted.map((w) => w.seats_requested)), "seat", "seats")}.`
        : `Room for ${say(free, "more person", "more people")}.`,
  );
  summary.addRow({});

  heading("THE EVENT");
  for (const [field, value, note] of [
    ["Event name", event.event_name, ""],
    ["Event ID", event.event_id, "Used in the subject of every email."],
    ["Host", event.host_email, "Where the headcount was sent."],
    [
      "Invitations sent",
      istFull(event.invites_started_at) + " IST",
      "All the timers count from here.",
    ],
    [
      "Replies closed",
      istFull(event.window_closes_at) + " IST",
      "Anything after this was logged but not counted.",
    ],
    ["Status", event.status, ""],
  ] as Array<[string, string | number, string]>) {
    const row = summary.addRow({ label: field, guests: "", people: "", note });
    row.getCell("label").font = { bold: true };
    // The value belongs in the wide column, so it is not cut in half.
    row.getCell("guests").value = "";
    row.getCell("people").value = "";
    row.getCell("note").value = note ? `${value}  -  ${note}` : String(value);
    row.getCell("note").font = { color: { argb: "FF1F2A22" } };
  }

  // Open on the summary: it answers the question in one look, and the detail
  // is a click away for anyone who wants it.
  wb.views = [
    {
      x: 0,
      y: 0,
      width: 20000,
      height: 12000,
      firstSheet: 0,
      activeTab: wb.worksheets.length - 1,
      visibility: "visible",
    },
  ];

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
