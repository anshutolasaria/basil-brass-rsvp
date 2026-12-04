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
      "Event",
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
      "Seats",
      "Bringing",
      "Dietary requirements",
      "Replied",
      "Reminders sent",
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
    expect(cells(sheet.getRow(2))).toEqual([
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

  it("records the event's own numbers", async () => {
    const wb = await read();
    const sheet = wb.getWorksheet("Event")!;
    const found = new Map<string, string>();
    sheet.eachRow({ includeEmpty: false }, (row, n) => {
      if (n === 1) return;
      found.set(String(row.getCell(1).value), String(row.getCell(2).value));
    });
    expect(found.get("Event ID")).toBe("EV-01");
    expect(found.get("Venue capacity")).toBe("3");
    expect(found.get("Total headcount (with plus-ones)")).toBe("2");
    expect(found.get("Waitlisted guests")).toBe("1");
    expect(found.get("People waiting")).toBe("4");
    expect(found.get("VIPs who never replied")).toBe("1");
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
