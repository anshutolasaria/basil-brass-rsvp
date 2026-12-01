import { describe, expect, it } from "vitest";
import {
  renderReport,
  renderReportEmailBody,
  reportSubject,
} from "@/lib/core/report";
import { finalise } from "@/lib/core/seating";
import type { GuestState } from "@/lib/core/types";

const T0 = new Date("2026-12-01T10:00:00Z");
const at = (minutes: number) => new Date(T0.getTime() + minutes * 60_000);

function guest(
  overrides: Partial<GuestState> & { guest_id: string; roster_order: number },
): GuestState {
  return {
    name: overrides.guest_id,
    email: `${overrides.guest_id.toLowerCase()}@example.com`,
    email_lc: `${overrides.guest_id.toLowerCase()}@example.com`,
    vip: false,
    sheet_row: overrides.roster_order + 2,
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
    ...overrides,
  };
}

describe("the final headcount report", () => {
  it("matches the specified format exactly", () => {
    const tally = finalise(
      [
        guest({
          guest_id: "G001",
          roster_order: 0,
          attendance: "yes",
          plus_ones: 1,
          replies_count: 1,
          last_clear_reply_at: at(1),
          dietary: [{ requirement: "Vegetarian", count: 2 }],
        }),
        guest({
          guest_id: "G002",
          roster_order: 1,
          attendance: "no",
          replies_count: 1,
          last_clear_reply_at: at(2),
        }),
        guest({
          guest_id: "G003",
          roster_order: 2,
          attendance: "yes",
          plus_ones: 4,
          replies_count: 1,
          last_clear_reply_at: at(3),
        }),
        guest({ guest_id: "G004", roster_order: 3, vip: true }),
      ],
      2,
    );

    expect(renderReport(tally)).toBe(
      [
        "G001 | ATTENDING | 2",
        "G002 | DECLINED | 0",
        "G003 | WAITLISTED | 0",
        "G004 | NO_REPLY | 0",
        "",
        "Total headcount: 2",
        "",
        "Dietary requirements:",
        "Vegetarian: 2",
      ].join("\n"),
    );
  });

  it("writes None when nobody has a dietary requirement", () => {
    const tally = finalise(
      [guest({ guest_id: "G001", roster_order: 0, attendance: "no", replies_count: 1 })],
      10,
    );
    expect(renderReport(tally)).toBe(
      ["G001 | DECLINED | 0", "", "Total headcount: 0", "", "Dietary requirements:", "None"].join(
        "\n",
      ),
    );
  });

  it("keeps the original roster order, not the reply order", () => {
    const tally = finalise(
      [
        guest({
          guest_id: "G003",
          roster_order: 2,
          attendance: "yes",
          replies_count: 1,
          last_clear_reply_at: at(1),
        }),
        guest({
          guest_id: "G001",
          roster_order: 0,
          attendance: "yes",
          replies_count: 1,
          last_clear_reply_at: at(9),
        }),
        guest({
          guest_id: "G002",
          roster_order: 1,
          attendance: "yes",
          replies_count: 1,
          last_clear_reply_at: at(5),
        }),
      ],
      10,
    );
    expect(renderReport(tally).split("\n").slice(0, 3)).toEqual([
      "G001 | ATTENDING | 1",
      "G002 | ATTENDING | 1",
      "G003 | ATTENDING | 1",
    ]);
  });

  it("lists dietary needs by count descending, then by name", () => {
    const tally = finalise(
      [
        guest({
          guest_id: "G001",
          roster_order: 0,
          attendance: "yes",
          plus_ones: 8,
          replies_count: 1,
          last_clear_reply_at: at(1),
          dietary: [
            { requirement: "Jain", count: 3 },
            { requirement: "Vegan", count: 3 },
            { requirement: "Vegetarian", count: 5 },
            { requirement: "Halal", count: 1 },
          ],
        }),
      ],
      20,
    );
    expect(renderReport(tally).split("\n").slice(-4)).toEqual([
      "Vegetarian: 5",
      "Jain: 3",
      "Vegan: 3",
      "Halal: 1",
    ]);
  });

  it("never lets the total exceed the capacity", () => {
    const roster = Array.from({ length: 10 }, (_, i) =>
      guest({
        guest_id: `G${String(i + 1).padStart(3, "0")}`,
        roster_order: i,
        attendance: "yes",
        plus_ones: 2,
        replies_count: 1,
        last_clear_reply_at: at(i),
      }),
    );
    const tally = finalise(roster, 7);
    expect(tally.totalHeadcount).toBeLessThanOrEqual(7);
    const total = Number(
      renderReport(tally).match(/Total headcount: (\d+)/)?.[1] ?? "-1",
    );
    expect(total).toBe(tally.totalHeadcount);
  });

  it("snapshots a full mixed event", () => {
    const tally = finalise(
      [
        guest({
          guest_id: "G001",
          roster_order: 0,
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
          attendance: "yes",
          plus_ones: 0,
          replies_count: 2,
          clarification_sent: true,
          last_clear_reply_at: at(12),
          dietary: [{ requirement: "Jain", count: 1 }],
        }),
        guest({ guest_id: "G003", roster_order: 2, vip: true, reminders_sent: 2 }),
        guest({
          guest_id: "G004",
          roster_order: 3,
          attendance: "no",
          replies_count: 1,
          last_clear_reply_at: at(4),
        }),
        guest({
          guest_id: "G005",
          roster_order: 4,
          attendance: "yes",
          plus_ones: 3,
          replies_count: 1,
          last_clear_reply_at: at(15),
        }),
        guest({ guest_id: "G006", roster_order: 5, opted_out: true, replies_count: 1 }),
        guest({
          guest_id: "G007",
          roster_order: 6,
          attendance: "yes",
          plus_ones: 0,
          replies_count: 1,
          last_clear_reply_at: at(18),
          dietary: [{ requirement: "Vegetarian", count: 1 }],
        }),
      ],
      5,
    );
    expect(renderReport(tally)).toMatchInlineSnapshot(`
      "G001 | ATTENDING | 2
      G002 | ATTENDING | 1
      G003 | NO_REPLY | 0
      G004 | DECLINED | 0
      G005 | WAITLISTED | 0
      G006 | DECLINED | 0
      G007 | ATTENDING | 1

      Total headcount: 4

      Dietary requirements:
      Vegetarian: 3
      Jain: 1"
    `);
  });
});

describe("the report subject", () => {
  it("is exactly '[EVENT_ID] Final headcount'", () => {
    expect(reportSubject("EV-01")).toBe("[EV-01] Final headcount");
  });
});

describe("the waitlist, as the host is told about it", () => {
  /**
   * The specified report prints WAITLISTED | 0 because that column is seats
   * *allocated*. So the number a host actually needs - how many people are
   * waiting - is the one number it cannot show, and a party of three turned
   * away looks exactly like a single guest.
   */
  const tally = () =>
    finalise(
      [
        guest({
          guest_id: "G001",
          roster_order: 0,
          name: "Neha Joshi",
          attendance: "yes",
          plus_ones: 1,
          replies_count: 1,
          last_clear_reply_at: at(1),
        }),
        guest({
          guest_id: "G002",
          roster_order: 1,
          name: "Arjun Mehta",
          attendance: "yes",
          plus_ones: 2,
          replies_count: 1,
          last_clear_reply_at: at(2),
        }),
        guest({
          guest_id: "G003",
          roster_order: 2,
          name: "Priya Nair",
          attendance: "yes",
          plus_ones: 0,
          replies_count: 1,
          last_clear_reply_at: at(3),
        }),
      ],
      2,
    );

  it("leaves the specified report untouched", () => {
    expect(renderReport(tally())).toBe(
      [
        "G001 | ATTENDING | 2",
        "G002 | WAITLISTED | 0",
        "G003 | WAITLISTED | 0",
        "",
        "Total headcount: 2",
        "",
        "Dietary requirements:",
        "None",
      ].join("\n"),
    );
  });

  it("counts people, not guests, in the email to the host", () => {
    const body = renderReportEmailBody(tally());
    // Two guests did not fit, but between them that is four people.
    expect(body).toContain("WAITLIST: 2 guests, 4 people in total");
    expect(body).toContain("G002 | Arjun Mehta | g002@example.com | needs 3 seats");
    expect(body).toContain("G003 | Priya Nair | g003@example.com | needs 1 seat");
  });

  it("lists them in the order to call them", () => {
    const body = renderReportEmailBody(tally());
    expect(body.indexOf("G002 | Arjun")).toBeLessThan(body.indexOf("G003 | Priya"));
  });

  it("puts a VIP at the head of the waitlist, whenever they replied", () => {
    const body = renderReportEmailBody(
      finalise(
        [
          guest({
            guest_id: "G001",
            roster_order: 0,
            name: "Early Riser",
            attendance: "yes",
            plus_ones: 3,
            replies_count: 1,
            last_clear_reply_at: at(1),
          }),
          guest({
            guest_id: "G002",
            roster_order: 1,
            name: "Late Vip",
            vip: true,
            attendance: "yes",
            plus_ones: 3,
            replies_count: 1,
            last_clear_reply_at: at(9),
          }),
        ],
        1,
      ),
    );
    expect(body.indexOf("G002 | Late Vip")).toBeLessThan(
      body.indexOf("G001 | Early Riser"),
    );
  });

  it("says person and seat in the singular for one guest alone", () => {
    const body = renderReportEmailBody(
      finalise(
        [
          guest({
            guest_id: "G001",
            roster_order: 0,
            name: "Seated",
            attendance: "yes",
            replies_count: 1,
            last_clear_reply_at: at(1),
          }),
          guest({
            guest_id: "G002",
            roster_order: 1,
            name: "Turned Away",
            attendance: "yes",
            replies_count: 1,
            last_clear_reply_at: at(2),
          }),
        ],
        1,
      ),
    );
    expect(body).toContain("WAITLIST: 1 guest, 1 person in total");
    expect(body).toContain("needs 1 seat");
  });

  it("says nothing at all when nobody was turned away", () => {
    const full = finalise(
      [
        guest({
          guest_id: "G001",
          roster_order: 0,
          name: "Neha",
          attendance: "yes",
          replies_count: 1,
          last_clear_reply_at: at(1),
        }),
      ],
      10,
    );
    expect(renderReportEmailBody(full)).toBe(renderReport(full));
    expect(renderReportEmailBody(full)).not.toContain("WAITLIST");
  });
});
