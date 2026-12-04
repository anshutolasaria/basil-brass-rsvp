import { mergeDietary, sortDietary } from "../core/dietary";
import type { DietaryNeed } from "../core/types";
import { ensureSchema } from "../db/migrate";
import { getSql } from "../db/sql";

/**
 * Everyone the agency has ever invited, gathered across every event.
 *
 * The event dashboard answers "what is happening tonight". This answers the
 * other question a host asks: who is this person, how often do they actually
 * turn up, and what do they eat. A guest is one human being identified by
 * their email address, however many rosters they appear on and however their
 * name is spelled each time.
 */

export interface DirectoryGuest {
  email: string;
  /** The most recent spelling of their name. */
  name: string;
  /** True if they were marked VIP on any event. */
  vip: boolean;
  events_invited: number;
  events_attended: number;
  events_declined: number;
  events_waitlisted: number;
  events_no_reply: number;
  /** Seats taken across every event they attended, plus-ones included. */
  people_brought: number;
  replies_sent: number;
  /** Has this person ever replied to anything? */
  has_ever_replied: boolean;
  /** True if they asked to be left alone, on any event. */
  opted_out: boolean;
  /** True if mail to them has bounced. */
  bounced: boolean;
  dietary: DietaryNeed[];
  last_event_id: string | null;
  last_event_name: string | null;
  last_seen: string | null;
  /** What happened the last time they were invited. */
  last_status: string | null;
}

export interface DirectoryView {
  ok: true;
  generated_at: string;
  totals: {
    people: number;
    vips: number;
    events: number;
    ever_replied: number;
    never_replied: number;
    opted_out: number;
  };
  dietary: DietaryNeed[];
  guests: DirectoryGuest[];
}

interface Row {
  email_lc: string;
  name: string;
  vip: boolean;
  dietary: DietaryNeed[];
  attendance: string | null;
  opted_out: boolean;
  bounced: boolean;
  replies_count: number;
  final_status: string | null;
  final_seats: number | null;
  plus_ones: number;
  run_id: string;
  event_id: string;
  event_name: string;
  run_status: string;
  invites_started_at: Date;
}

/**
 * The live status of a guest on one event, for a run that has not closed yet
 * and so has no final status recorded.
 */
function provisionalStatus(row: Row): string {
  if (row.attendance === "yes") return "ATTENDING";
  if (row.attendance === "no" || row.opted_out) return "DECLINED";
  if (row.attendance === "unclear") return "UNCLEAR";
  return "NO_REPLY";
}

export async function buildDirectory(now = new Date()): Promise<DirectoryView> {
  const sql = getSql();
  await ensureSchema(sql);

  const rows = await sql<Row[]>`
    select
      g.email_lc, g.name, g.vip, g.dietary, g.attendance, g.opted_out,
      g.bounced, g.replies_count, g.final_status, g.final_seats, g.plus_ones,
      r.run_id, r.event_id, r.event_name, r.status as run_status,
      r.invites_started_at
    from guests g
    join runs r on r.run_id = g.run_id
    order by r.invites_started_at asc
  `;

  const byEmail = new Map<string, DirectoryGuest>();
  const dietaryByEmail = new Map<string, DietaryNeed[]>();
  const runIds = new Set<string>();

  for (const row of rows) {
    runIds.add(row.run_id);

    const status =
      row.run_status === "CLOSED" && row.final_status
        ? row.final_status
        : provisionalStatus(row);

    let entry = byEmail.get(row.email_lc);
    if (!entry) {
      entry = {
        email: row.email_lc,
        name: row.name,
        vip: false,
        events_invited: 0,
        events_attended: 0,
        events_declined: 0,
        events_waitlisted: 0,
        events_no_reply: 0,
        people_brought: 0,
        replies_sent: 0,
        has_ever_replied: false,
        opted_out: false,
        bounced: false,
        dietary: [],
        last_event_id: null,
        last_event_name: null,
        last_seen: null,
        last_status: null,
      };
      byEmail.set(row.email_lc, entry);
      dietaryByEmail.set(row.email_lc, []);
    }

    entry.events_invited += 1;
    entry.replies_sent += Number(row.replies_count ?? 0);
    if (Number(row.replies_count ?? 0) > 0) entry.has_ever_replied = true;
    if (row.vip) entry.vip = true;
    if (row.opted_out) entry.opted_out = true;
    if (row.bounced) entry.bounced = true;

    if (status === "ATTENDING") {
      entry.events_attended += 1;
      entry.people_brought +=
        row.final_seats !== null && row.final_seats !== undefined
          ? Number(row.final_seats)
          : 1 + Math.max(0, Number(row.plus_ones ?? 0));
    } else if (status === "WAITLISTED") {
      entry.events_waitlisted += 1;
    } else if (status === "DECLINED") {
      entry.events_declined += 1;
    } else if (status === "NO_REPLY") {
      entry.events_no_reply += 1;
    }

    // Rows arrive oldest first, so the last write is the most recent event.
    entry.name = row.name || entry.name;
    entry.last_event_id = row.event_id;
    entry.last_event_name = row.event_name;
    entry.last_seen = row.invites_started_at.toISOString();
    entry.last_status = status;

    const needs = dietaryByEmail.get(row.email_lc) ?? [];
    for (const d of Array.isArray(row.dietary) ? row.dietary : []) needs.push(d);
    dietaryByEmail.set(row.email_lc, needs);
  }

  // A person's dietary needs are what they have told us, not a running total
  // across events: eating vegetarian at three dinners is one requirement, not
  // three. So the counts are flattened to the largest seen.
  const everyNeed: DietaryNeed[] = [];
  for (const [email, needs] of dietaryByEmail) {
    const entry = byEmail.get(email);
    if (!entry) continue;
    const highest = new Map<string, number>();
    for (const need of mergeDietary(needs)) {
      highest.set(
        need.requirement,
        Math.max(highest.get(need.requirement) ?? 0, need.count),
      );
    }
    entry.dietary = sortDietary(
      [...highest.entries()].map(([requirement, count]) => ({
        requirement,
        count,
      })),
    );
    for (const need of entry.dietary) everyNeed.push(need);
  }

  const guests = [...byEmail.values()].sort(
    (a, b) =>
      b.events_attended - a.events_attended ||
      b.events_invited - a.events_invited ||
      a.name.localeCompare(b.name),
  );

  return {
    ok: true,
    generated_at: now.toISOString(),
    totals: {
      people: guests.length,
      vips: guests.filter((g) => g.vip).length,
      events: runIds.size,
      ever_replied: guests.filter((g) => g.has_ever_replied).length,
      never_replied: guests.filter((g) => !g.has_ever_replied).length,
      opted_out: guests.filter((g) => g.opted_out).length,
    },
    dietary: sortDietary(mergeDietary(everyNeed)),
    guests,
  };
}
