import { describe, expect, it } from "vitest";
import { computeDueWork, isLateReply, windowClosesAt } from "@/lib/core/schedule";
import type { GuestState, RunTimers } from "@/lib/core/types";

const START = new Date("2026-12-01T10:00:00Z");
const at = (minutes: number) => new Date(START.getTime() + minutes * 60_000);

function timers(gap = 10, window = 45): RunTimers {
  return {
    invites_started_at: START,
    reminder_gap_minutes: gap,
    rsvp_window_minutes: window,
    window_closes_at: windowClosesAt({
      invites_started_at: START,
      rsvp_window_minutes: window,
    }),
  };
}

function guest(overrides: Partial<GuestState> = {}): GuestState {
  return {
    guest_id: "G001",
    name: "Neha Joshi",
    email: "neha@example.com",
    email_lc: "neha@example.com",
    vip: false,
    roster_order: 0,
    sheet_row: 2,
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

describe("reminders", () => {
  it("sends nothing before the first gap has passed", () => {
    expect(computeDueWork([guest()], timers(), at(9)).reminders).toEqual([]);
  });

  it("sends reminder 1 at start + gap", () => {
    const due = computeDueWork([guest()], timers(), at(10));
    expect(due.reminders).toEqual([
      { guest_id: "G001", seq: 1, dueAt: at(10) },
    ]);
  });

  it("sends reminder 2 at start + 2x gap", () => {
    const due = computeDueWork([guest({ reminders_sent: 1 })], timers(), at(20));
    expect(due.reminders.map((r) => r.seq)).toEqual([2]);
  });

  it("waits a full gap after reminder 1 actually went out", () => {
    // Reminder 1 was due at minute 10 but did not go out until minute 18 - a
    // missed tick, a slow send. Counting reminder 2 from the invitation would
    // fire it at minute 20, two minutes later, which is not the gap the host
    // asked for. It must wait until minute 28.
    const late = guest({ reminders_sent: 1, last_reminder_at: at(18) });
    expect(computeDueWork([late], timers(), at(20)).reminders).toEqual([]);
    expect(computeDueWork([late], timers(), at(27)).reminders).toEqual([]);
    expect(
      computeDueWork([late], timers(), at(28)).reminders.map((r) => r.seq),
    ).toEqual([2]);
  });

  it("does not delay reminder 2 when reminder 1 was on time", () => {
    const onTime = guest({ reminders_sent: 1, last_reminder_at: at(10) });
    expect(
      computeDueWork([onTime], timers(), at(20)).reminders.map((r) => r.seq),
    ).toEqual([2]);
  });

  it("still refuses a reminder pushed past the close by that spacing", () => {
    // Reminder 1 went out at minute 40 of a 45 minute window, so a full gap
    // later is minute 50 - after the close. Nothing is sent.
    const late = guest({ reminders_sent: 1, last_reminder_at: at(40) });
    expect(computeDueWork([late], timers(), at(44)).reminders).toEqual([]);
  });

  it("never sends a third reminder", () => {
    const due = computeDueWork([guest({ reminders_sent: 2 })], timers(), at(44));
    expect(due.reminders).toEqual([]);
  });

  it("sends only the next reminder in one tick, even after a long gap", () => {
    const due = computeDueWork([guest()], timers(), at(35));
    expect(due.reminders.map((r) => r.seq)).toEqual([1]);
  });

  it("never reminds anyone at or after the window closes", () => {
    expect(computeDueWork([guest()], timers(), at(45)).reminders).toEqual([]);
    expect(computeDueWork([guest()], timers(), at(60)).reminders).toEqual([]);
  });

  it("never schedules a reminder that would fall at or after the close", () => {
    // gap 25, window 45: reminder 2 would land at minute 50, after the close.
    const due = computeDueWork(
      [guest({ reminders_sent: 1 })],
      timers(25, 45),
      at(44),
    );
    expect(due.reminders).toEqual([]);
  });

  it("sends no reminder at all when the gap is not smaller than the window", () => {
    const due = computeDueWork([guest()], timers(45, 45), at(44));
    expect(due.reminders).toEqual([]);
  });

  it("never reminds a guest who has replied", () => {
    const due = computeDueWork(
      [guest({ attendance: "yes", replies_count: 1 })],
      timers(),
      at(30),
    );
    expect(due.reminders).toEqual([]);
  });

  it("never reminds a guest who declined", () => {
    const due = computeDueWork(
      [guest({ attendance: "no", replies_count: 1 })],
      timers(),
      at(30),
    );
    expect(due.reminders).toEqual([]);
  });

  it("never reminds a guest who opted out", () => {
    const due = computeDueWork(
      [guest({ opted_out: true, replies_count: 1 })],
      timers(),
      at(30),
    );
    expect(due.reminders).toEqual([]);
  });

  it("never reminds a guest who has had a clarifying email", () => {
    const due = computeDueWork(
      [guest({ attendance: "unclear", replies_count: 1, clarification_sent: true })],
      timers(),
      at(30),
    );
    expect(due.reminders).toEqual([]);
  });
});

describe("clarifications", () => {
  it("queues exactly one for an unclear reply", () => {
    const due = computeDueWork(
      [guest({ attendance: "unclear", replies_count: 1 })],
      timers(),
      at(3),
    );
    expect(due.clarifications).toEqual(["G001"]);
  });

  it("does not queue a second one", () => {
    const due = computeDueWork(
      [guest({ attendance: "unclear", replies_count: 2, clarification_sent: true })],
      timers(),
      at(20),
    );
    expect(due.clarifications).toEqual([]);
  });

  it("does not clarify with a guest who opted out", () => {
    const due = computeDueWork(
      [guest({ attendance: "unclear", replies_count: 1, opted_out: true })],
      timers(),
      at(3),
    );
    expect(due.clarifications).toEqual([]);
  });

  it("does not clarify after the window has closed", () => {
    const due = computeDueWork(
      [guest({ attendance: "unclear", replies_count: 1 })],
      timers(),
      at(46),
    );
    expect(due.clarifications).toEqual([]);
  });

  it("does not remind a guest in the same tick as their clarification", () => {
    const due = computeDueWork(
      [guest({ attendance: "unclear", replies_count: 1 })],
      timers(),
      at(30),
    );
    expect(due.clarifications).toEqual(["G001"]);
    expect(due.reminders).toEqual([]);
  });
});

describe("closing", () => {
  it("is not due before the window ends", () => {
    expect(computeDueWork([guest()], timers(), at(44.9)).shouldClose).toBe(false);
  });

  it("is due at the moment the window ends", () => {
    expect(computeDueWork([guest()], timers(), at(45)).shouldClose).toBe(true);
  });

  it("stays due afterwards, so a missed tick still closes the event", () => {
    expect(computeDueWork([guest()], timers(), at(200)).shouldClose).toBe(true);
  });
});

describe("late replies", () => {
  const closes = timers().window_closes_at;

  it("counts a reply that arrives before the close", () => {
    expect(isLateReply(at(44), closes)).toBe(false);
  });

  it("ignores a reply that arrives at or after the close", () => {
    expect(isLateReply(at(45), closes)).toBe(true);
    expect(isLateReply(at(46), closes)).toBe(true);
  });
});
