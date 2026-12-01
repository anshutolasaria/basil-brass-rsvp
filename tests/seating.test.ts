import { describe, expect, it } from "vitest";
import { allocateSeats, finalise, type SeatParty } from "@/lib/core/seating";
import type { GuestState } from "@/lib/core/types";

const T0 = new Date("2026-12-01T10:00:00Z");
const at = (minutes: number) => new Date(T0.getTime() + minutes * 60_000);

function party(
  guest_id: string,
  seats: number,
  minutes: number,
  vip = false,
  roster_order = 0,
): SeatParty {
  return { guest_id, vip, seats, replied_at: at(minutes), roster_order };
}

describe("allocateSeats", () => {
  it("seats everyone when the room fits exactly", () => {
    const result = allocateSeats(
      [party("A", 2, 1), party("B", 3, 2), party("C", 1, 3)],
      6,
    );
    expect(result.seated).toEqual(["A", "B", "C"]);
    expect(result.waitlisted).toEqual([]);
    expect(result.seatsUsed).toBe(6);
  });

  it("never exceeds capacity", () => {
    const result = allocateSeats(
      [party("A", 4, 1), party("B", 4, 2), party("C", 4, 3)],
      10,
    );
    expect(result.seatsUsed).toBeLessThanOrEqual(10);
    expect(result.seated).toEqual(["A", "B"]);
    expect(result.waitlisted).toEqual(["C"]);
  });

  it("puts VIPs first, whatever time they replied", () => {
    const result = allocateSeats(
      [
        party("early-regular", 2, 1, false, 0),
        party("late-vip", 2, 90, true, 1),
      ],
      2,
    );
    expect(result.seated).toEqual(["late-vip"]);
    expect(result.waitlisted).toEqual(["early-regular"]);
  });

  it("orders within a group by reply time", () => {
    const result = allocateSeats(
      [party("second", 1, 20), party("first", 1, 5), party("third", 1, 40)],
      2,
    );
    expect(result.seated).toEqual(["first", "second"]);
    expect(result.waitlisted).toEqual(["third"]);
  });

  it("keeps walking: a smaller later party fits where a big one did not", () => {
    const result = allocateSeats(
      [party("big", 5, 1), party("small", 1, 2), party("tiny", 1, 3)],
      3,
    );
    expect(result.seated).toEqual(["small", "tiny"]);
    expect(result.waitlisted).toEqual(["big"]);
    expect(result.seatsUsed).toBe(2);
  });

  it("waitlists a VIP whose party alone is larger than the venue", () => {
    const result = allocateSeats([party("vip", 8, 1, true), party("one", 1, 2)], 5);
    expect(result.seated).toEqual(["one"]);
    expect(result.waitlisted).toEqual(["vip"]);
  });

  it("waitlists everyone when the capacity is already full", () => {
    const result = allocateSeats([party("A", 1, 1), party("B", 1, 2)], 0);
    expect(result.seated).toEqual([]);
    expect(result.waitlisted).toEqual(["A", "B"]);
  });

  it("breaks a dead-heat on roster order", () => {
    const result = allocateSeats(
      [
        { guest_id: "B", vip: false, seats: 1, replied_at: at(5), roster_order: 1 },
        { guest_id: "A", vip: false, seats: 1, replied_at: at(5), roster_order: 0 },
      ],
      1,
    );
    expect(result.seated).toEqual(["A"]);
  });
});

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

describe("finalise", () => {
  it("assigns the four final statuses correctly", () => {
    const tally = finalise(
      [
        guest({
          guest_id: "G001",
          roster_order: 0,
          vip: true,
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
          plus_ones: 5,
          replies_count: 1,
          last_clear_reply_at: at(3),
        }),
        guest({ guest_id: "G004", roster_order: 3, vip: true }),
      ],
      2,
    );

    expect(tally.outcomes.map((o) => `${o.guest_id}:${o.status}:${o.seats}`)).toEqual([
      "G001:ATTENDING:2",
      "G002:DECLINED:0",
      "G003:WAITLISTED:0",
      "G004:NO_REPLY:0",
    ]);
    expect(tally.totalHeadcount).toBe(2);
    expect(tally.dietary).toEqual([{ requirement: "Vegetarian", count: 2 }]);
    expect(tally.silentVips.map((v) => v.guest_id)).toEqual(["G004"]);
    expect(tally.waitlisted.map((v) => v.guest_id)).toEqual(["G003"]);
  });

  it("counts a guest still unclear after clarification as declined", () => {
    const tally = finalise(
      [
        guest({
          guest_id: "G001",
          roster_order: 0,
          attendance: "unclear",
          replies_count: 2,
          clarification_sent: true,
        }),
      ],
      10,
    );
    expect(tally.outcomes[0].status).toBe("DECLINED");
    expect(tally.totalHeadcount).toBe(0);
  });

  it("keeps an opted-out guest who already said yes in the headcount", () => {
    const tally = finalise(
      [
        guest({
          guest_id: "G001",
          roster_order: 0,
          attendance: "yes",
          plus_ones: 0,
          opted_out: true,
          replies_count: 2,
          last_clear_reply_at: at(1),
        }),
      ],
      10,
    );
    expect(tally.outcomes[0].status).toBe("ATTENDING");
    expect(tally.outcomes[0].suppressed).toBe(true);
    expect(tally.totalHeadcount).toBe(1);
  });

  it("declines an opt-out from someone who never accepted", () => {
    const tally = finalise(
      [guest({ guest_id: "G001", roster_order: 0, opted_out: true, replies_count: 1 })],
      10,
    );
    expect(tally.outcomes[0].status).toBe("DECLINED");
  });

  it("does not count a silent non-VIP as an escalation", () => {
    const tally = finalise(
      [guest({ guest_id: "G001", roster_order: 0, vip: false })],
      10,
    );
    expect(tally.outcomes[0].status).toBe("NO_REPLY");
    expect(tally.silentVips).toEqual([]);
  });

  it("only counts dietary needs for people who actually got a seat", () => {
    const tally = finalise(
      [
        guest({
          guest_id: "G001",
          roster_order: 0,
          attendance: "yes",
          plus_ones: 0,
          replies_count: 1,
          last_clear_reply_at: at(1),
          dietary: [{ requirement: "Vegan", count: 1 }],
        }),
        guest({
          guest_id: "G002",
          roster_order: 1,
          attendance: "yes",
          plus_ones: 0,
          replies_count: 1,
          last_clear_reply_at: at(2),
          dietary: [{ requirement: "Jain", count: 1 }],
        }),
      ],
      1,
    );
    expect(tally.outcomes[1].status).toBe("WAITLISTED");
    expect(tally.dietary).toEqual([{ requirement: "Vegan", count: 1 }]);
  });

  it("sorts dietary needs by count, then alphabetically", () => {
    const tally = finalise(
      [
        guest({
          guest_id: "G001",
          roster_order: 0,
          attendance: "yes",
          plus_ones: 3,
          replies_count: 1,
          last_clear_reply_at: at(1),
          dietary: [
            { requirement: "Vegan", count: 1 },
            { requirement: "Vegetarian", count: 2 },
            { requirement: "Jain", count: 1 },
          ],
        }),
      ],
      10,
    );
    expect(tally.dietary).toEqual([
      { requirement: "Vegetarian", count: 2 },
      { requirement: "Jain", count: 1 },
      { requirement: "Vegan", count: 1 },
    ]);
  });
});
