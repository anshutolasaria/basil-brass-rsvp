import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import {
  buildReportWorkbook,
  reportFileName,
  type ReportEvent,
} from "@/lib/core/report-workbook";
import type { GuestState } from "@/lib/core/types";

const T0 = new Date("2026-12-01T10:00:00Z");
const at = (m: number) => new Date(T0.getTime() + m * 60_000);

const EVENT: ReportEvent = {
  event_id: "EV-01",
  event_name: "Annual Client Dinner",
  venue_capacity: 3,
  host_email: "host@example.com",
  invites_started_at: T0,
  window_closes_at: at(45),
  closed_at: at(45),
  status: "Closed",
};

function guest(
  o: Partial<GuestState> & { guest_id: string; roster_order: number; name: string },
): GuestState {
  return {
    email: `${o.guest_id.toLowerCase()}@example.com`,
    email_lc: `${o.guest_id.toLowerCase()}@example.com`,
    vip: false,
    sheet_row: o.roster_order + 2,
    attendance: null,
    plus_ones: 0,
    dietary: [],
    opted_out: false,
    bounced: false,
    last_clear_reply_at: null,
    first_reply_at: null,
    replies_count: 0,
    reminders_sent: 0,
    last_reminder_at: null,
    clarification_sent: false,
    final_status: null,
    final_seats: null,
    ...o,
  };
}

const ROSTER: GuestState[] = [
  guest({
    guest_id: "G001",
    roster_order: 0,
    name: "Neha Joshi",
    vip: true,
    attendance: "yes",
    plus_ones: 1,
    replies_count: 1,
    last_clear_reply_at: at(2),
    dietary: [{ requirement: "Vegetarian", count: 2 }],
  }),
  guest({
    guest_id: "G002",
    roster_order: 1,
    name: "Arjun Mehta",
    attendance: "no",
    replies_count: 1,
    last_clear_reply_at: at(3),
  }),
  guest({
    guest_id: "G003",
    roster_order: 2,
    name: "Priya Nair",
    attendance: "yes",
    plus_ones: 3,
    replies_count: 1,
    last_clear_reply_at: at(4),
  }),
  guest({ guest_id: "G004", roster_order: 3, name: "Rohit Deshpande", vip: true }),
];

async function read(): Promise<ExcelJS.Workbook> {
  const { buffer } = await buildReportWorkbook(EVENT, ROSTER);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(
    buffer.buffer.slice(
      buffer.byteOffset,
      buffer.byteOffset + buffer.byteLength,
    ) as ArrayBuffer,
  );
  return wb;
}

function cells(row: ExcelJS.Row): string[] {
  const out: string[] = [];
  row.eachCell({ includeEmpty: true }, (c) => {
    out.push(c.value === null || c.value === undefined ? "" : String(c.value));
  });
  return out;
}

describe("the downloadable report", () => {
  it("has the three sheets a host needs", async () => {
    const wb = await read();
    expect(wb.worksheets.map((w) => w.name)).toEqual([
      "Guest list",
      "Dietary summary",
      "Summary",
    ]);
  });

  it("puts the columns in the order a host reads them", async () => {
    const wb = await read();
    const header = cells(wb.getWorksheet("Guest list")!.getRow(1));
    expect(header).toEqual([
      "Guest ID",
      "Name",
      "Email",
      "VIP",
      "Status",
      "Seats taken",
      "Extra guests",
      "Dietary requirements",
      "Replied",
      "Reminders sent",
      "What happened",
    ]);
  });

  it("lists attending first, then waitlisted, then declined, then silence", async () => {
    const wb = await read();
    const sheet = wb.getWorksheet("Guest list")!;
    const ids: string[] = [];
    sheet.eachRow({ includeEmpty: false }, (row, n) => {
      if (n === 1) return;
      const id = String(row.getCell(1).value ?? "");
      if (id) ids.push(id);
    });
    expect(ids).toEqual(["G001", "G003", "G002", "G004"]);
  });

  it("writes each guest's own row correctly", async () => {
    const wb = await read();
    const sheet = wb.getWorksheet("Guest list")!;
    expect(cells(sheet.getRow(2)).slice(0, 10)).toEqual([
      "G001",
      "Neha Joshi",
      "g001@example.com",
      "Yes",
      "ATTENDING",
      "2",
      "1",
      "Vegetarian x2",
      "Yes",
      "0",
    ]);
    // Every row says in words what the numbers mean.
    expect(cells(sheet.getRow(2))[10]).toBe(
      "Coming, and bringing 1 other - so 2 seats.",
    );
    // Waitlisted: zero seats allocated, but the party size is still visible.
    expect(cells(sheet.getRow(3)).slice(4, 7)).toEqual(["WAITLISTED", "0", "3"]);
    // Never replied at all.
    expect(cells(sheet.getRow(5)).slice(4, 6)).toEqual(["NO_REPLY", "0"]);
    expect(cells(sheet.getRow(5))[8]).toBe("No");
  });

  it("ends the list with the headcount", async () => {
    const wb = await read();
    const sheet = wb.getWorksheet("Guest list")!;
    const last = sheet.getRow(sheet.rowCount);
    expect(String(last.getCell(2).value)).toBe("Total headcount");
    expect(String(last.getCell(6).value)).toBe("2");
  });

  it("summarises the kitchen separately", async () => {
    const wb = await read();
    const sheet = wb.getWorksheet("Dietary summary")!;
    expect(cells(sheet.getRow(1))).toEqual(["Requirement", "People"]);
    expect(cells(sheet.getRow(2))).toEqual(["Vegetarian", "2"]);
  });

  it("leads with the one number a host books against", async () => {
    const wb = await read();
    const sheet = wb.getWorksheet("Summary")!;
    const first = sheet.getRow(1);
    expect(String(first.getCell(1).value)).toBe("BOOK FOR");
    expect(String(first.getCell(3).value)).toBe("2");
    // And says why it is 2 when only one guest is attending.
    expect(String(first.getCell(4).value)).toContain("bringing 1 other person");
  });

  /**
   * The sheet's whole job: one invited guest can be several people, and a
   * reader must never have to work that out for themselves.
   */
  it("counts guests and people in separate columns, with a sentence", async () => {
    const wb = await read();
    const sheet = wb.getWorksheet("Summary")!;
    const rows = new Map<string, string[]>();
    sheet.eachRow({ includeEmpty: false }, (row) => {
      rows.set(String(row.getCell(1).value ?? ""), [
        String(row.getCell(2).value ?? ""),
        String(row.getCell(3).value ?? ""),
        String(row.getCell(4).value ?? ""),
      ]);
    });

    const coming = rows.get("Coming")!;
    expect(coming[0]).toBe("1");
    expect(coming[1]).toBe("2");
    expect(coming[2]).toContain("2 people at the table");

    const waiting = rows.get("On the waitlist")!;
    expect(waiting[0]).toBe("1");
    expect(waiting[1]).toBe("4");
    expect(waiting[2]).toContain("4 people are waiting");
    expect(waiting[2]).toContain("NOT in the number above");

    expect(rows.get("Never replied")![0]).toBe("1");
    // The only silent guest is the VIP, so it reads as one fact, not two.
    expect(rows.get("Never replied")![2]).toContain("a VIP");
    expect(rows.get("Never replied")![2]).not.toContain("including");
    expect(rows.get("Invited in total")![0]).toBe("4");
    expect(rows.get("Venue capacity")![1]).toBe("3");
    expect(rows.get("Seats taken")![1]).toBe("2");
    expect(rows.get("Seats free")![1]).toBe("1");
  });

  it("explains a full room, and a waitlist that still cannot fit", async () => {
    const wb = await read();
    const sheet = wb.getWorksheet("Summary")!;
    let note = "";
    sheet.eachRow({ includeEmpty: false }, (row) => {
      if (String(row.getCell(1).value) === "Seats free") {
        note = String(row.getCell(4).value ?? "");
      }
    });
    // One seat left, but the party waiting needs four.
    expect(note).toContain("smallest party waiting needs 4 seats");
  });

  it("names the file after the event, safely", () => {
    expect(reportFileName(EVENT)).toBe("EV-01-Annual-Client-Dinner-headcount.xlsx");
    expect(
      reportFileName({ ...EVENT, event_name: 'Dinner / "Winter" <2026>' }),
    ).toBe("EV-01-Dinner-Winter-2026-headcount.xlsx");
  });

  it("opens cleanly for an event where nobody has replied yet", async () => {
    const { buffer } = await buildReportWorkbook(
      { ...EVENT, status: "Still collecting replies" },
      [guest({ guest_id: "G001", roster_order: 0, name: "Nobody" })],
    );
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(
      buffer.buffer.slice(
        buffer.byteOffset,
        buffer.byteOffset + buffer.byteLength,
      ) as ArrayBuffer,
    );
    expect(wb.getWorksheet("Dietary summary")!.getRow(2).getCell(1).value).toBe(
      "None",
    );
  });
});
