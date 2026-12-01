import { mergeDietary, sortDietary } from "./dietary";
import type { DietaryNeed, FinalStatus, GuestState } from "./types";

/** One acceptance, reduced to what the seating walk actually needs. */
export interface SeatParty {
  guest_id: string;
  vip: boolean;
  /** 1 for the guest, plus one per extra head. Always at least 1. */
  seats: number;
  /** When the reply that made them attending arrived. Null sorts last. */
  replied_at: Date | null;
  /** Position in the uploaded sheet; the tie-breaker. */
  roster_order: number;
}

export interface SeatAllocation {
  seated: string[];
  waitlisted: string[];
  seatsUsed: number;
  /** The order the walk actually considered, useful for the dashboard. */
  order: string[];
}

/**
 * Allocate seats.
 *
 * VIPs first, then everyone else; inside each group, earliest acceptance
 * first. A party is seated only if the whole party fits in what is left.
 * A party that does not fit is waitlisted and the walk continues, so a
 * smaller party behind a large one can still get in.
 */
export function allocateSeats(
  parties: SeatParty[],
  capacity: number,
): SeatAllocation {
  const cap = Number.isFinite(capacity) ? Math.max(0, Math.floor(capacity)) : 0;

  const ordered = [...parties].sort((a, b) => {
    if (a.vip !== b.vip) return a.vip ? -1 : 1;
    const ta = a.replied_at ? a.replied_at.getTime() : Number.MAX_SAFE_INTEGER;
    const tb = b.replied_at ? b.replied_at.getTime() : Number.MAX_SAFE_INTEGER;
    if (ta !== tb) return ta - tb;
    return a.roster_order - b.roster_order;
  });

  const seated: string[] = [];
  const waitlisted: string[] = [];
  let remaining = cap;

  for (const party of ordered) {
    const need = Math.max(1, Math.floor(party.seats));
    if (need <= remaining) {
      seated.push(party.guest_id);
      remaining -= need;
    } else {
      waitlisted.push(party.guest_id);
    }
  }

  return {
    seated,
    waitlisted,
    seatsUsed: cap - remaining,
    order: ordered.map((p) => p.guest_id),
  };
}

export interface GuestOutcome {
  guest_id: string;
  name: string;
  email: string;
  vip: boolean;
  status: FinalStatus;
  /**
   * Seats actually allocated. Zero for anyone not seated, including a
   * waitlisted guest - which is what the specified report prints, and why it
   * cannot by itself tell the host that anybody is waiting.
   */
  seats: number;
  /**
   * Seats this party asked for: themselves plus anyone they are bringing.
   * The same as `seats` when they were seated, and the number that matters
   * when a place frees up and the host is deciding who to call.
   */
  seats_requested: number;
  /** True when this guest must never be emailed again. */
  suppressed: boolean;
  roster_order: number;
}

export interface FinalTally {
  outcomes: GuestOutcome[];
  totalHeadcount: number;
  dietary: DietaryNeed[];
  /** VIPs who never replied at all; each one gets its own escalation email. */
  silentVips: GuestOutcome[];
  /**
   * Guests who accepted and did not fit, in the order the seating walk
   * considered them - VIPs first, then by when they replied. That is the
   * order to call them in if places free up, so it is the order they are
   * reported in.
   */
  waitlisted: GuestOutcome[];
  /** How many people are waiting, counting plus-ones. */
  waitlistedPeople: number;
}

/** Does this guest count as having replied at all? */
function hasReplied(g: GuestState): boolean {
  return g.replies_count > 0 || g.attendance !== null || g.opted_out;
}

/**
 * Turn the live guest states into the final, reportable outcome for one event.
 *
 * The rules, in order:
 *  - a clear "yes" is an acceptance and goes into the seating walk;
 *  - a "no", an opt-out without a yes, and anything still unclear are DECLINED;
 *  - a guest who never replied at all is NO_REPLY;
 *  - an acceptance that does not fit is WAITLISTED with zero seats.
 */
export function finalise(guests: GuestState[], capacity: number): FinalTally {
  const parties: SeatParty[] = [];

  for (const g of guests) {
    if (g.attendance === "yes") {
      parties.push({
        guest_id: g.guest_id,
        vip: g.vip,
        seats: 1 + Math.max(0, g.plus_ones),
        replied_at: g.last_clear_reply_at ?? g.first_reply_at ?? null,
        roster_order: g.roster_order,
      });
    }
  }

  const allocation = allocateSeats(parties, capacity);
  const seatedSet = new Set(allocation.seated);

  const outcomes: GuestOutcome[] = [];
  const dietaryNeeds: DietaryNeed[] = [];

  for (const g of [...guests].sort((a, b) => a.roster_order - b.roster_order)) {
    let status: FinalStatus;
    let seats = 0;

    if (g.attendance === "yes") {
      if (seatedSet.has(g.guest_id)) {
        status = "ATTENDING";
        seats = 1 + Math.max(0, g.plus_ones);
        // Dietary counts cover seated people only.
        for (const need of g.dietary) dietaryNeeds.push(need);
      } else {
        status = "WAITLISTED";
      }
    } else if (hasReplied(g)) {
      // Declined outright, opted out without a yes, or still unclear after
      // the clarifying email: all of these are "not attending".
      status = "DECLINED";
    } else {
      status = "NO_REPLY";
    }

    outcomes.push({
      guest_id: g.guest_id,
      name: g.name,
      email: g.email,
      vip: g.vip,
      status,
      seats,
      seats_requested:
        g.attendance === "yes" ? 1 + Math.max(0, g.plus_ones) : 0,
      suppressed: g.opted_out,
      roster_order: g.roster_order,
    });
  }

  const totalHeadcount = outcomes.reduce(
    (sum, o) => sum + (o.status === "ATTENDING" ? o.seats : 0),
    0,
  );

  const byId = new Map(guests.map((g) => [g.guest_id, g]));

  // In the order the walk considered them, so the host knows who to call
  // first if a place frees up.
  const priority = new Map(allocation.order.map((id, i) => [id, i]));
  const waitlisted = outcomes
    .filter((o) => o.status === "WAITLISTED")
    .sort(
      (a, b) =>
        (priority.get(a.guest_id) ?? Number.MAX_SAFE_INTEGER) -
        (priority.get(b.guest_id) ?? Number.MAX_SAFE_INTEGER),
    );

  return {
    outcomes,
    totalHeadcount,
    dietary: sortDietary(mergeDietary(dietaryNeeds)),
    silentVips: outcomes.filter((o) => {
      const g = byId.get(o.guest_id);
      return o.vip && g !== undefined && !hasReplied(g);
    }),
    waitlisted,
    waitlistedPeople: waitlisted.reduce((n, o) => n + o.seats_requested, 0),
  };
}

/**
 * The provisional picture while the window is still open: who has accepted so
 * far and how many seats that would take. Used by the dashboard's "room" card.
 */
export function provisionalSeats(guests: GuestState[]): {
  vipSeats: number;
  otherSeats: number;
  total: number;
} {
  let vipSeats = 0;
  let otherSeats = 0;
  for (const g of guests) {
    if (g.attendance !== "yes") continue;
    const seats = 1 + Math.max(0, g.plus_ones);
    if (g.vip) vipSeats += seats;
    else otherSeats += seats;
  }
  return { vipSeats, otherSeats, total: vipSeats + otherSeats };
}
