import type { GuestState, RunTimers } from "./types";

/** There are never more than two reminders, by specification. */
export const MAX_REMINDERS = 2;

export interface DueReminder {
  guest_id: string;
  /** 1 or 2. */
  seq: number;
  dueAt: Date;
}

export interface DueWork {
  reminders: DueReminder[];
  /** Guest IDs that need the single clarifying email. */
  clarifications: string[];
  /** True when the RSVP window has closed and the event must be wrapped up. */
  shouldClose: boolean;
}

export function windowClosesAt(timers: {
  invites_started_at: Date;
  rsvp_window_minutes: number;
}): Date {
  return new Date(
    timers.invites_started_at.getTime() + timers.rsvp_window_minutes * 60_000,
  );
}

export function reminderDueAt(timers: RunTimers, seq: number): Date {
  return new Date(
    timers.invites_started_at.getTime() +
      seq * timers.reminder_gap_minutes * 60_000,
  );
}

/** Has this guest said anything at all? */
function hasReplied(g: GuestState): boolean {
  return g.replies_count > 0 || g.attendance !== null || g.opted_out;
}

/**
 * Decide what is due right now. Pure: the caller supplies `now`, which is what
 * lets the integration test drive a whole event lifecycle in milliseconds.
 *
 * Reminders go only to guests who have said nothing at all. A guest who has
 * replied, declined, opted out or been sent a clarifying email is never
 * reminded, and no reminder is sent at or after the window closes.
 */
export function computeDueWork(
  guests: GuestState[],
  timers: RunTimers,
  now: Date,
): DueWork {
  const closesAt = timers.window_closes_at;
  const open = now.getTime() < closesAt.getTime();

  const reminders: DueReminder[] = [];
  const clarifications: string[] = [];

  if (open) {
    for (const g of guests) {
      if (g.opted_out) continue;

      if (g.attendance === "unclear" && !g.clarification_sent) {
        clarifications.push(g.guest_id);
        continue;
      }

      if (hasReplied(g)) continue;
      if (g.clarification_sent) continue;
      if (g.reminders_sent >= MAX_REMINDERS) continue;
      if (timers.reminder_gap_minutes <= 0) continue;

      // Only the next reminder in the sequence, so a run of missed ticks does
      // not fire both reminders into the guest's inbox at the same moment.
      const seq = g.reminders_sent + 1;
      const dueAt = reminderDueAt(timers, seq);
      if (now.getTime() < dueAt.getTime()) continue;
      if (dueAt.getTime() >= closesAt.getTime()) continue;

      reminders.push({ guest_id: g.guest_id, seq, dueAt });
    }
  }

  return {
    reminders,
    clarifications,
    shouldClose: now.getTime() >= closesAt.getTime(),
  };
}

/** True when a reply that arrived at `receivedAt` is too late to count. */
export function isLateReply(receivedAt: Date, closesAt: Date): boolean {
  return receivedAt.getTime() >= closesAt.getTime();
}
