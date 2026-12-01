/**
 * An in-memory stand-in for lib/db/repo.
 *
 * It mirrors the SQL semantics that the lifecycle depends on - the unique
 * (run_id, guest_id, kind, seq) key on emails, the single-statement claim that
 * closes a run once, the "latest clear reply wins" update - so the integration
 * test exercises the real engine against the same rules, with no database.
 */
import { randomUUID } from "node:crypto";
import type {
  DietaryNeed,
  EmailKind,
  EventRow,
  GuestRow,
  ParsedReply,
  RunStatus,
} from "@/lib/core/types";
import type { GuestOutcome } from "@/lib/core/seating";

export const HOST_ROW = "__host__";
export const MAX_SEND_ATTEMPTS = 3;

export interface RunRecord {
  run_id: string;
  event_id: string;
  event_name: string;
  venue_capacity: number;
  host_email: string;
  reminder_gap_minutes: number;
  rsvp_window_minutes: number;
  status: RunStatus;
  invites_started_at: Date;
  window_closes_at: Date;
  closed_at: Date | null;
  last_tick_at: Date | null;
  warnings: string[];
  file_name: string | null;
  created_at: Date;
}

export interface GuestStateRow {
  guest_id: string;
  name: string;
  email: string;
  email_lc: string;
  vip: boolean;
  roster_order: number;
  sheet_row: number;
  attendance: "yes" | "no" | "unclear" | null;
  plus_ones: number;
  dietary: DietaryNeed[];
  opted_out: boolean;
  bounced: boolean;
  first_reply_at: Date | null;
  last_clear_reply_at: Date | null;
  replies_count: number;
  reminders_sent: number;
  last_reminder_at: Date | null;
  clarification_sent: boolean;
  final_status: GuestOutcome["status"] | null;
  final_seats: number | null;
  invite_message_id: string | null;
}

export interface EmailRecord {
  id: number;
  run_id: string;
  guest_id: string;
  kind: EmailKind;
  seq: number;
  to_email: string;
  subject: string;
  body: string;
  body_html: string | null;
  status: "pending" | "sent" | "failed" | "suppressed";
  attempts: number;
  error: string | null;
  message_id: string | null;
  in_reply_to: string | null;
  created_at: Date;
  sent_at: Date | null;
}

export interface InboundRecord {
  message_id: string;
  run_id: string | null;
  guest_id: string | null;
  from_email: string | null;
  subject: string | null;
  received_at: Date | null;
  raw_text: string | null;
  parsed: ParsedReply | null;
  parser: string | null;
  outcome: string | null;
  created_at: Date;
}

export interface LogRecord {
  id: number;
  run_id: string | null;
  guest_id: string | null;
  kind: string;
  detail: string | null;
  at: Date;
}

const runs = new Map<string, RunRecord>();
const guests = new Map<string, GuestStateRow[]>();
const emails: EmailRecord[] = [];
const inbound = new Map<string, InboundRecord>();
const logs: LogRecord[] = [];
const locks = new Map<string, { holder: string; expiresAt: number }>();

let emailId = 1;
let logId = 1;

/** Wipe everything. Called between tests. */
export function reset(): void {
  runs.clear();
  guests.clear();
  emails.length = 0;
  inbound.clear();
  logs.length = 0;
  locks.clear();
  emailId = 1;
  logId = 1;
}

export function allEmails(): EmailRecord[] {
  return emails.map((e) => ({ ...e }));
}

/* ---------------------------------------------------------------- runs --- */

export async function createRun(
  event: EventRow,
  roster: GuestRow[],
  warnings: string[],
  fileName: string,
  now: Date,
): Promise<RunRecord> {
  const runId = randomUUID();
  const run: RunRecord = {
    run_id: runId,
    event_id: event.event_id,
    event_name: event.event_name,
    venue_capacity: event.venue_capacity,
    host_email: event.host_email,
    reminder_gap_minutes: event.reminder_gap_minutes,
    rsvp_window_minutes: event.rsvp_window_minutes,
    status: "SENDING_INVITES",
    invites_started_at: now,
    window_closes_at: new Date(
      now.getTime() + event.rsvp_window_minutes * 60_000,
    ),
    closed_at: null,
    last_tick_at: null,
    warnings,
    file_name: fileName,
    created_at: now,
  };
  runs.set(runId, run);
  guests.set(
    runId,
    roster.map((g) => ({
      guest_id: g.guest_id,
      name: g.name,
      email: g.email,
      email_lc: g.email_lc,
      vip: g.vip,
      roster_order: g.roster_order,
      sheet_row: g.sheet_row,
      attendance: null,
      plus_ones: 0,
      dietary: [],
      opted_out: false,
      bounced: false,
      first_reply_at: null,
      last_clear_reply_at: null,
      replies_count: 0,
      reminders_sent: 0,
      last_reminder_at: null,
      clarification_sent: false,
      final_status: null,
      final_seats: null,
      invite_message_id: null,
    })),
  );
  return { ...run };
}

export async function getRun(runId: string): Promise<RunRecord | null> {
  const run = runs.get(runId);
  return run ? { ...run } : null;
}

export async function listRuns(limit = 50): Promise<RunRecord[]> {
  return [...runs.values()]
    .sort((a, b) => b.created_at.getTime() - a.created_at.getTime())
    .slice(0, limit)
    .map((r) => ({ ...r }));
}

export async function listActiveRuns(): Promise<RunRecord[]> {
  return [...runs.values()]
    .filter((r) => r.status !== "CLOSED")
    .sort((a, b) => a.invites_started_at.getTime() - b.invites_started_at.getTime())
    .map((r) => ({ ...r }));
}

export async function listRecentRuns(since: Date): Promise<RunRecord[]> {
  return [...runs.values()]
    .filter((r) => r.invites_started_at.getTime() > since.getTime())
    .sort((a, b) => b.invites_started_at.getTime() - a.invites_started_at.getTime())
    .map((r) => ({ ...r }));
}

export async function setRunStatus(
  runId: string,
  status: RunStatus,
  closedAt?: Date,
): Promise<void> {
  const run = runs.get(runId);
  if (!run) return;
  run.status = status;
  if (closedAt) run.closed_at = closedAt;
}

export async function claimClosing(runId: string): Promise<boolean> {
  const run = runs.get(runId);
  if (!run) return false;
  if (run.status !== "SENDING_INVITES" && run.status !== "OPEN") return false;
  run.status = "CLOSING";
  return true;
}

export async function touchTick(runId: string, now: Date): Promise<void> {
  const run = runs.get(runId);
  if (run) run.last_tick_at = now;
}

/* -------------------------------------------------------------- guests --- */

export async function getGuests(runId: string): Promise<GuestStateRow[]> {
  return (guests.get(runId) ?? [])
    .slice()
    .sort((a, b) => a.roster_order - b.roster_order)
    .map((g) => ({ ...g, dietary: [...g.dietary] }));
}

export async function findGuestByEmail(
  runId: string,
  emailLc: string,
): Promise<GuestStateRow | null> {
  const found = (guests.get(runId) ?? []).find((g) => g.email_lc === emailLc);
  return found ? { ...found, dietary: [...found.dietary] } : null;
}

function mutate(runId: string, guestId: string): GuestStateRow | undefined {
  return (guests.get(runId) ?? []).find((g) => g.guest_id === guestId);
}

export async function setInviteMessageId(
  runId: string,
  guestId: string,
  messageId: string,
): Promise<void> {
  const g = mutate(runId, guestId);
  if (g) g.invite_message_id = messageId;
}

export async function applyReply(
  runId: string,
  guestId: string,
  parsed: ParsedReply,
  receivedAt: Date,
): Promise<void> {
  const g = mutate(runId, guestId);
  if (!g) return;
  const clear = parsed.attendance === "yes" || parsed.attendance === "no";

  g.replies_count += 1;
  g.first_reply_at = g.first_reply_at ?? receivedAt;
  g.opted_out = g.opted_out || parsed.opt_out;

  if (clear) {
    g.attendance = parsed.attendance;
    g.last_clear_reply_at = receivedAt;
  } else if (g.attendance === null) {
    g.attendance = parsed.attendance;
  }

  if (parsed.attendance === "yes") {
    g.plus_ones = parsed.plus_ones;
    g.dietary = parsed.dietary;
  } else if (parsed.attendance === "no") {
    g.plus_ones = 0;
    g.dietary = [];
  }
}

export async function markBounced(runId: string, guestId: string): Promise<void> {
  const g = mutate(runId, guestId);
  if (g) g.bounced = true;
}

export async function incrementReminder(
  runId: string,
  guestId: string,
  seq: number,
  at: Date,
): Promise<void> {
  const g = mutate(runId, guestId);
  if (g && g.reminders_sent < seq) {
    g.reminders_sent = seq;
    g.last_reminder_at = at;
  }
}

export async function markClarificationSent(
  runId: string,
  guestId: string,
): Promise<void> {
  const g = mutate(runId, guestId);
  if (g) g.clarification_sent = true;
}

export async function saveFinalOutcomes(
  runId: string,
  outcomes: GuestOutcome[],
): Promise<void> {
  for (const o of outcomes) {
    const g = mutate(runId, o.guest_id);
    if (g) {
      g.final_status = o.status;
      g.final_seats = o.seats;
    }
  }
}

/* -------------------------------------------------------------- emails --- */

export interface QueueEmailInput {
  run_id: string;
  guest_id: string;
  kind: EmailKind;
  seq?: number;
  to_email: string;
  subject: string;
  body: string;
  body_html?: string | null;
  in_reply_to?: string | null;
}

export async function queueEmail(
  input: QueueEmailInput,
): Promise<EmailRecord | null> {
  const seq = input.seq ?? 1;
  const exists = emails.some(
    (e) =>
      e.run_id === input.run_id &&
      e.guest_id === input.guest_id &&
      e.kind === input.kind &&
      e.seq === seq,
  );
  if (exists) return null;

  const record: EmailRecord = {
    id: emailId++,
    run_id: input.run_id,
    guest_id: input.guest_id,
    kind: input.kind,
    seq,
    to_email: input.to_email,
    subject: input.subject,
    body: input.body,
    body_html: input.body_html ?? null,
    status: "pending",
    attempts: 0,
    error: null,
    message_id: null,
    in_reply_to: input.in_reply_to ?? null,
    created_at: new Date(),
    sent_at: null,
  };
  emails.push(record);
  return { ...record };
}

export async function listEmails(runId: string): Promise<EmailRecord[]> {
  return emails.filter((e) => e.run_id === runId).map((e) => ({ ...e }));
}

export async function pendingEmails(
  runId?: string,
  limit = 200,
): Promise<EmailRecord[]> {
  return emails
    .filter(
      (e) =>
        (!runId || e.run_id === runId) &&
        (e.status === "pending" || e.status === "failed") &&
        e.attempts < MAX_SEND_ATTEMPTS,
    )
    .sort((a, b) => a.id - b.id)
    .slice(0, limit)
    .map((e) => ({ ...e }));
}

export async function markEmailSent(
  id: number,
  messageId: string | null,
  at: Date,
): Promise<void> {
  const email = emails.find((e) => e.id === id);
  if (!email) return;
  email.status = "sent";
  email.sent_at = at;
  email.message_id = messageId;
  email.attempts += 1;
  email.error = null;
}

export async function markEmailFailed(id: number, error: string): Promise<void> {
  const email = emails.find((e) => e.id === id);
  if (!email) return;
  email.status = "failed";
  email.attempts += 1;
  email.error = error;
}

export async function markEmailSuppressed(
  id: number,
  reason: string,
): Promise<void> {
  const email = emails.find((e) => e.id === id);
  if (!email) return;
  email.status = "suppressed";
  email.error = reason;
}

export async function countUnsent(runId: string): Promise<number> {
  return emails.filter(
    (e) =>
      e.run_id === runId && (e.status === "pending" || e.status === "failed"),
  ).length;
}

/* ------------------------------------------------------------- inbound --- */

export async function isMessageSeen(messageId: string): Promise<boolean> {
  return inbound.has(messageId);
}

export async function wasSentByUs(messageId: string): Promise<boolean> {
  return emails.some((e) => e.message_id === messageId);
}

export async function recordInbound(
  record: Omit<InboundRecord, "created_at">,
): Promise<boolean> {
  if (inbound.has(record.message_id)) return false;
  inbound.set(record.message_id, { ...record, created_at: new Date() });
  return true;
}

export async function listInbound(runId: string): Promise<InboundRecord[]> {
  return [...inbound.values()].filter((m) => m.run_id === runId);
}

/* ----------------------------------------------------------------- log --- */

export async function log(
  runId: string | null,
  guestId: string | null,
  kind: string,
  detail?: string,
): Promise<void> {
  logs.push({
    id: logId++,
    run_id: runId,
    guest_id: guestId,
    kind,
    detail: detail ?? null,
    at: new Date(),
  });
}

export async function listLog(runId: string): Promise<LogRecord[]> {
  return logs.filter((l) => l.run_id === runId);
}

/* ---------------------------------------------------------------- lock --- */

export async function acquireLock(
  name: string,
  ttlSeconds: number,
  holder: string,
): Promise<boolean> {
  const existing = locks.get(name);
  const nowMs = Date.now();
  if (existing && existing.expiresAt > nowMs) return false;
  locks.set(name, { holder, expiresAt: nowMs + ttlSeconds * 1000 });
  return true;
}

export async function renewLock(
  name: string,
  holder: string,
  ttlSeconds: number,
): Promise<boolean> {
  const existing = locks.get(name);
  if (!existing || existing.holder !== holder) return false;
  locks.set(name, { holder, expiresAt: Date.now() + ttlSeconds * 1000 });
  return true;
}

export async function releaseLock(name: string, holder: string): Promise<void> {
  const existing = locks.get(name);
  if (existing && existing.holder === holder) locks.delete(name);
}
