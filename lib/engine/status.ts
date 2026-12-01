import { renderReport, renderReportEmailBody } from "../core/report";
import { finalise, provisionalSeats } from "../core/seating";
import { sortDietary, mergeDietary } from "../core/dietary";
import type { DietaryNeed, GuestState } from "../core/types";
import * as repo from "../db/repo";
import { HOST_ROW } from "../db/repo";
import { isGeminiConfigured, geminiModel } from "../ai/gemini";
import { isMailConfigured } from "../mail/sender";
import { isInboxConfigured } from "../mail/inbox";
import { databaseUrl } from "../db/sql";

/**
 * Everything the dashboard shows, assembled in one place so the page and the
 * API return exactly the same picture.
 */

export type DisplayStatus =
  | "ATTENDING"
  | "DECLINED"
  | "WAITLISTED"
  | "NO_REPLY"
  | "AWAITING"
  | "UNCLEAR";

export interface GuestEmailView {
  kind: string;
  seq: number;
  subject: string;
  body: string;
  status: string;
  error: string | null;
  sent_at: string | null;
  created_at: string;
}

export interface GuestReplyView {
  received_at: string | null;
  subject: string | null;
  text: string | null;
  parsed: unknown;
  parser: string | null;
  outcome: string | null;
}

export interface GuestView {
  guest_id: string;
  name: string;
  email: string;
  vip: boolean;
  status: DisplayStatus;
  seats: number;
  note: string;
  attendance: string | null;
  plus_ones: number;
  dietary: DietaryNeed[];
  opted_out: boolean;
  bounced: boolean;
  reminders_sent: number;
  clarification_sent: boolean;
  replies_count: number;
  emails: GuestEmailView[];
  replies: GuestReplyView[];
}

export interface ActivityItem {
  at: string;
  direction: "out" | "in" | "system";
  title: string;
  detail: string;
  guest_id: string | null;
}

export interface RunStatusView {
  ok: true;
  run_id: string;
  event_id: string;
  event_name: string;
  host_email: string;
  venue_capacity: number;
  status: string;
  closed: boolean;
  file_name: string | null;
  warnings: string[];
  now: string;
  invites_started_at: string;
  window_closes_at: string;
  closed_at: string | null;
  last_tick_at: string | null;
  reminder_gap_minutes: number;
  rsvp_window_minutes: number;
  tick_due: boolean;
  room: {
    capacity: number;
    vip_seats: number;
    other_seats: number;
    used: number;
    free: number;
    final: boolean;
  };
  counts: {
    guests: number;
    attending: number;
    declined: number;
    waitlisted: number;
    awaiting: number;
    unclear: number;
    emails_sent: number;
    emails_pending: number;
    replies: number;
  };
  dietary: DietaryNeed[];
  /** Guests who accepted and did not fit, in the order to call them. */
  waitlist: Array<{
    guest_id: string;
    name: string;
    email: string;
    seats_requested: number;
  }>;
  /** How many people are waiting, counting plus-ones. */
  waitlist_people: number;
  silent_vips: Array<{
    guest_id: string;
    name: string;
    email: string;
    reminders_sent: number;
  }>;
  escalations_sent: number;
  guests: GuestView[];
  activity: ActivityItem[];
  /** The specified format, byte for byte. The report endpoint serves this. */
  report: string | null;
  /** What the host received: the above, plus unconfirmed VIPs if any. */
  report_email: string | null;
  report_sent_at: string | null;
  config: {
    database: boolean;
    email: boolean;
    inbox: boolean;
    gemini: boolean;
    gemini_model: string;
  };
}

/**
 * How stale the last tick must be before an open dashboard asks for another.
 *
 * Short on purpose. While somebody is watching the page, a reply that has
 * landed in the mailbox should show up within seconds - waiting a minute to
 * look makes the agent feel broken even though it is only being polite. The
 * external scheduler still carries the load when nobody is watching, and the
 * tick is idempotent, so an extra one costs a mailbox check and nothing else.
 */
const TICK_DUE_MS = 8_000;

function noteFor(g: repo.GuestStateRow, status: DisplayStatus): string {
  const bits: string[] = [];

  if (g.attendance === "yes") {
    const seats = 1 + Math.max(0, g.plus_ones);
    bits.push(g.plus_ones > 0 ? `Bringing ${g.plus_ones} more (${seats} seats)` : "Coming alone");
  }
  if (g.dietary.length > 0) {
    bits.push(
      g.dietary.map((d) => `${d.requirement.toLowerCase()} ×${d.count}`).join(", "),
    );
  }
  if (g.opted_out) bits.push("Opted out of emails");
  if (g.bounced) bits.push("Email bounced");
  if (status === "UNCLEAR" && g.clarification_sent) bits.push("Clarifying email sent");
  else if (status === "UNCLEAR") bits.push("Unclear reply - clarification due");
  if (status === "AWAITING" || status === "NO_REPLY") {
    if (g.reminders_sent > 0) bits.push(`Reminder ${g.reminders_sent} of 2 sent`);
    else bits.push("Invitation sent, no reply yet");
  }
  if (status === "WAITLISTED") bits.push("No confirmed seat");

  return bits.join(" · ");
}

function displayStatus(g: repo.GuestStateRow, closed: boolean): DisplayStatus {
  if (closed && g.final_status) return g.final_status as DisplayStatus;
  if (g.attendance === "yes") return "ATTENDING";
  if (g.attendance === "no") return "DECLINED";
  if (g.opted_out) return "DECLINED";
  if (g.attendance === "unclear") return "UNCLEAR";
  return "AWAITING";
}

export async function buildRunStatus(
  runId: string,
  now: Date = new Date(),
): Promise<RunStatusView | null> {
  const run = await repo.getRun(runId);
  if (!run) return null;

  const [guests, emails, inbound, logs] = await Promise.all([
    repo.getGuests(runId),
    repo.listEmails(runId),
    repo.listInbound(runId),
    repo.listLog(runId),
  ]);

  const closed = run.status === "CLOSED";
  const tally = finalise(guests as GuestState[], run.venue_capacity);
  const provisional = provisionalSeats(guests as GuestState[]);

  const emailsByGuest = new Map<string, GuestEmailView[]>();
  for (const e of emails) {
    const list = emailsByGuest.get(e.guest_id) ?? [];
    list.push({
      kind: e.kind,
      seq: e.seq,
      subject: e.subject,
      body: e.body,
      status: e.status,
      error: e.error,
      sent_at: e.sent_at ? e.sent_at.toISOString() : null,
      created_at: e.created_at.toISOString(),
    });
    emailsByGuest.set(e.guest_id, list);
  }

  const repliesByGuest = new Map<string, GuestReplyView[]>();
  for (const m of inbound) {
    if (!m.guest_id) continue;
    const list = repliesByGuest.get(m.guest_id) ?? [];
    list.push({
      received_at: m.received_at ? m.received_at.toISOString() : null,
      subject: m.subject,
      text: m.raw_text,
      parsed: m.parsed,
      parser: m.parser,
      outcome: m.outcome,
    });
    repliesByGuest.set(m.guest_id, list);
  }

  const outcomeById = new Map(tally.outcomes.map((o) => [o.guest_id, o]));

  const guestViews: GuestView[] = guests.map((g) => {
    const status = displayStatus(g, closed);
    const outcome = outcomeById.get(g.guest_id);
    const seats = closed
      ? (g.final_seats ?? outcome?.seats ?? 0)
      : g.attendance === "yes"
        ? 1 + Math.max(0, g.plus_ones)
        : 0;
    return {
      guest_id: g.guest_id,
      name: g.name,
      email: g.email,
      vip: g.vip,
      status,
      seats,
      note: noteFor(g, status),
      attendance: g.attendance,
      plus_ones: g.plus_ones,
      dietary: g.dietary,
      opted_out: g.opted_out,
      bounced: g.bounced,
      reminders_sent: g.reminders_sent,
      clarification_sent: g.clarification_sent,
      replies_count: g.replies_count,
      emails: emailsByGuest.get(g.guest_id) ?? [],
      replies: repliesByGuest.get(g.guest_id) ?? [],
    };
  });

  const activity: ActivityItem[] = [];
  for (const e of emails) {
    if (e.status !== "sent") continue;
    activity.push({
      at: (e.sent_at ?? e.created_at).toISOString(),
      direction: "out",
      title: e.subject,
      detail: `to ${e.to_email}`,
      guest_id: e.guest_id === HOST_ROW ? null : e.guest_id,
    });
  }
  for (const m of inbound) {
    if (!m.guest_id) continue;
    activity.push({
      at: (m.received_at ?? m.created_at).toISOString(),
      direction: "in",
      title: m.subject ?? "Reply received",
      detail:
        m.outcome === "applied"
          ? `read by ${m.parser ?? "parser"}`
          : (m.outcome ?? "received"),
      guest_id: m.guest_id,
    });
  }
  for (const l of logs) {
    if (!["created", "closed", "tick_error", "upload_rejected"].includes(l.kind)) continue;
    activity.push({
      at: l.at.toISOString(),
      direction: "system",
      title: l.kind === "created" ? "Event created" : l.kind.replace(/_/g, " "),
      detail: l.detail ?? "",
      guest_id: l.guest_id,
    });
  }
  activity.sort((a, b) => a.at.localeCompare(b.at));

  const reportRow = emails.find((e) => e.kind === "final_report");
  const dietary: DietaryNeed[] = closed
    ? tally.dietary
    : sortDietary(
        mergeDietary(
          guests
            .filter((g) => g.attendance === "yes")
            .flatMap((g) => g.dietary),
        ),
      );

  const used = closed ? tally.totalHeadcount : provisional.total;
  const vipSeats = closed
    ? tally.outcomes
        .filter((o) => o.status === "ATTENDING" && o.vip)
        .reduce((s, o) => s + o.seats, 0)
    : provisional.vipSeats;

  const counts = {
    guests: guests.length,
    attending: guestViews.filter((g) => g.status === "ATTENDING").length,
    declined: guestViews.filter((g) => g.status === "DECLINED").length,
    waitlisted: guestViews.filter((g) => g.status === "WAITLISTED").length,
    awaiting: guestViews.filter(
      (g) => g.status === "AWAITING" || g.status === "NO_REPLY",
    ).length,
    unclear: guestViews.filter((g) => g.status === "UNCLEAR").length,
    emails_sent: emails.filter((e) => e.status === "sent").length,
    emails_pending: emails.filter((e) => e.status === "pending" || e.status === "failed").length,
    replies: inbound.filter((m) => m.outcome === "applied").length,
  };

  const lastTick = run.last_tick_at ? run.last_tick_at.getTime() : 0;
  const tickDue = !closed && now.getTime() - lastTick > TICK_DUE_MS;

  return {
    ok: true,
    run_id: run.run_id,
    event_id: run.event_id,
    event_name: run.event_name,
    host_email: run.host_email,
    venue_capacity: run.venue_capacity,
    status: run.status,
    closed,
    file_name: run.file_name,
    warnings: run.warnings,
    now: now.toISOString(),
    invites_started_at: run.invites_started_at.toISOString(),
    window_closes_at: run.window_closes_at.toISOString(),
    closed_at: run.closed_at ? run.closed_at.toISOString() : null,
    last_tick_at: run.last_tick_at ? run.last_tick_at.toISOString() : null,
    reminder_gap_minutes: run.reminder_gap_minutes,
    rsvp_window_minutes: run.rsvp_window_minutes,
    tick_due: tickDue,
    room: {
      capacity: run.venue_capacity,
      vip_seats: vipSeats,
      other_seats: Math.max(0, used - vipSeats),
      used,
      free: Math.max(0, run.venue_capacity - used),
      final: closed,
    },
    counts,
    dietary,
    waitlist: tally.waitlisted.map((w) => ({
      guest_id: w.guest_id,
      name: w.name,
      email: w.email,
      seats_requested: w.seats_requested,
    })),
    waitlist_people: tally.waitlistedPeople,
    silent_vips: tally.silentVips.map((v) => {
      const g = guests.find((x) => x.guest_id === v.guest_id);
      return {
        guest_id: v.guest_id,
        name: v.name,
        email: v.email,
        reminders_sent: g?.reminders_sent ?? 0,
      };
    }),
    escalations_sent: emails.filter((e) => e.kind === "escalation" && e.status === "sent").length,
    guests: guestViews,
    activity,
    /**
     * The report in the specified format, and nothing else. Always rendered
     * rather than read back from the sent email, because the email adds a
     * section about unconfirmed VIPs below it - useful to a host reading their
     * inbox, wrong for anything comparing this against the specified format.
     * `/api/events/{run_id}/report` serves exactly this.
     */
    report: closed ? renderReport(tally) : null,
    /** What the host actually received, extra section and all. */
    report_email: closed ? (reportRow?.body ?? renderReportEmailBody(tally)) : null,
    report_sent_at: reportRow?.sent_at ? reportRow.sent_at.toISOString() : null,
    config: {
      database: databaseUrl() !== null,
      email: isMailConfigured(),
      inbox: isInboxConfigured(),
      gemini: isGeminiConfigured(),
      gemini_model: geminiModel(),
    },
  };
}
