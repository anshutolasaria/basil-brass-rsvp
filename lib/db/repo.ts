import { randomUUID } from "node:crypto";
import type {
  DietaryNeed,
  EmailKind,
  EventRow,
  GuestRow,
  GuestState,
  ParsedReply,
  RunStatus,
} from "../core/types";
import type { GuestOutcome } from "../core/seating";
import { ensureSchema } from "./migrate";
import { getSql, type Sql } from "./sql";

/**
 * Every database read and write the app makes. Nothing else in the codebase
 * talks SQL, so the lifecycle rules can be read in one place.
 */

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

/** The sentinel guest_id used for emails addressed to the host, not a guest. */
export const HOST_ROW = "__host__";

/** Maximum send attempts before an email is given up on. */
export const MAX_SEND_ATTEMPTS = 3;

async function db(): Promise<Sql> {
  const sql = getSql();
  await ensureSchema(sql);
  return sql;
}

/* ---------------------------------------------------------------- runs --- */

export async function createRun(
  event: EventRow,
  guests: GuestRow[],
  warnings: string[],
  fileName: string,
  now: Date,
): Promise<RunRecord> {
  const sql = await db();
  const runId = randomUUID();
  const closesAt = new Date(now.getTime() + event.rsvp_window_minutes * 60_000);

  const [row] = await sql<RunRecord[]>`
    insert into runs (
      run_id, event_id, event_name, venue_capacity, host_email,
      reminder_gap_minutes, rsvp_window_minutes, status,
      invites_started_at, window_closes_at, warnings, file_name
    ) values (
      ${runId}, ${event.event_id}, ${event.event_name}, ${event.venue_capacity},
      ${event.host_email}, ${event.reminder_gap_minutes}, ${event.rsvp_window_minutes},
      'SENDING_INVITES', ${now}, ${closesAt}, ${sql.json(warnings as never)}, ${fileName}
    )
    returning *
  `;

  if (guests.length > 0) {
    await sql`
      insert into guests ${sql(
        guests.map((g) => ({
          run_id: runId,
          guest_id: g.guest_id,
          name: g.name,
          email: g.email,
          email_lc: g.email_lc,
          vip: g.vip,
          roster_order: g.roster_order,
        })),
      )}
    `;
  }

  return normaliseRun(row);
}

function normaliseRun(row: RunRecord): RunRecord {
  return {
    ...row,
    venue_capacity: Number(row.venue_capacity),
    reminder_gap_minutes: Number(row.reminder_gap_minutes),
    rsvp_window_minutes: Number(row.rsvp_window_minutes),
    warnings: Array.isArray(row.warnings) ? row.warnings : [],
  };
}

export async function getRun(runId: string): Promise<RunRecord | null> {
  const sql = await db();
  const rows = await sql<RunRecord[]>`select * from runs where run_id = ${runId}`;
  return rows.length > 0 ? normaliseRun(rows[0]) : null;
}

export async function listRuns(limit = 50): Promise<RunRecord[]> {
  const sql = await db();
  const rows = await sql<RunRecord[]>`
    select * from runs order by created_at desc limit ${limit}
  `;
  return rows.map(normaliseRun);
}

/** Runs that still need work: anything not yet closed. */
export async function listActiveRuns(): Promise<RunRecord[]> {
  const sql = await db();
  const rows = await sql<RunRecord[]>`
    select * from runs where status <> 'CLOSED' order by invites_started_at asc
  `;
  return rows.map(normaliseRun);
}

/**
 * Runs an inbound reply could belong to: anything started recently, newest
 * first. Closed runs are included on purpose - a reply that arrives a minute
 * late must be recognised and logged as late, not silently discarded as mail
 * from a stranger.
 */
export async function listRecentRuns(since: Date): Promise<RunRecord[]> {
  const sql = await db();
  const rows = await sql<RunRecord[]>`
    select * from runs
    where invites_started_at > ${since}
    order by invites_started_at desc
  `;
  return rows.map(normaliseRun);
}

export async function setRunStatus(
  runId: string,
  status: RunStatus,
  closedAt?: Date,
): Promise<void> {
  const sql = await db();
  if (closedAt) {
    await sql`update runs set status = ${status}, closed_at = ${closedAt} where run_id = ${runId}`;
  } else {
    await sql`update runs set status = ${status} where run_id = ${runId}`;
  }
}

/**
 * Move a run from OPEN to CLOSING, but only if it is not already past that
 * point. The `where` clause is the guard that makes window close run once and
 * once only, even if two ticks overlap.
 */
export async function claimClosing(runId: string): Promise<boolean> {
  const sql = await db();
  const rows = await sql`
    update runs set status = 'CLOSING'
    where run_id = ${runId} and status in ('SENDING_INVITES', 'OPEN')
    returning run_id
  `;
  return rows.length > 0;
}

export async function touchTick(runId: string, now: Date): Promise<void> {
  const sql = await db();
  await sql`update runs set last_tick_at = ${now} where run_id = ${runId}`;
}

/* -------------------------------------------------------------- guests --- */

interface GuestDbRow {
  run_id: string;
  guest_id: string;
  name: string;
  email: string;
  email_lc: string;
  vip: boolean;
  roster_order: number;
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
  clarification_sent_at: Date | null;
  invite_message_id: string | null;
  final_status: GuestState["final_status"];
  final_seats: number | null;
}

function toGuestState(row: GuestDbRow): GuestState & { invite_message_id: string | null } {
  return {
    guest_id: row.guest_id,
    name: row.name,
    email: row.email,
    email_lc: row.email_lc,
    vip: row.vip,
    roster_order: Number(row.roster_order),
    sheet_row: Number(row.roster_order) + 2,
    attendance: row.attendance,
    plus_ones: Number(row.plus_ones ?? 0),
    dietary: Array.isArray(row.dietary) ? row.dietary : [],
    opted_out: row.opted_out,
    bounced: row.bounced,
    first_reply_at: row.first_reply_at,
    last_clear_reply_at: row.last_clear_reply_at,
    replies_count: Number(row.replies_count ?? 0),
    reminders_sent: Number(row.reminders_sent ?? 0),
    last_reminder_at: row.last_reminder_at,
    clarification_sent: row.clarification_sent,
    final_status: row.final_status,
    final_seats: row.final_seats === null ? null : Number(row.final_seats),
    invite_message_id: row.invite_message_id,
  };
}

export type GuestStateRow = ReturnType<typeof toGuestState>;

export async function getGuests(runId: string): Promise<GuestStateRow[]> {
  const sql = await db();
  const rows = await sql<GuestDbRow[]>`
    select * from guests where run_id = ${runId} order by roster_order asc
  `;
  return rows.map(toGuestState);
}

export async function findGuestByEmail(
  runId: string,
  emailLc: string,
): Promise<GuestStateRow | null> {
  const sql = await db();
  const rows = await sql<GuestDbRow[]>`
    select * from guests where run_id = ${runId} and email_lc = ${emailLc} limit 1
  `;
  return rows.length > 0 ? toGuestState(rows[0]) : null;
}

export async function setInviteMessageId(
  runId: string,
  guestId: string,
  messageId: string,
): Promise<void> {
  const sql = await db();
  await sql`
    update guests set invite_message_id = ${messageId}
    where run_id = ${runId} and guest_id = ${guestId}
  `;
}

/**
 * Apply one parsed reply to a guest.
 *
 * The latest *clear* answer wins. A later unclear message does not erase an
 * answer the guest already gave; it just does not replace it. An opt-out is
 * recorded without changing an existing "yes", because an opted-out guest who
 * already accepted still counts in the headcount - they simply stop receiving
 * email.
 */
export async function applyReply(
  runId: string,
  guestId: string,
  parsed: ParsedReply,
  receivedAt: Date,
): Promise<void> {
  const sql = await db();
  const clear = parsed.attendance === "yes" || parsed.attendance === "no";

  await sql`
    update guests set
      replies_count = replies_count + 1,
      first_reply_at = coalesce(first_reply_at, ${receivedAt}),
      opted_out = opted_out or ${parsed.opt_out},
      attendance = case
        when ${clear} then ${parsed.attendance}
        when attendance is null then ${parsed.attendance}
        else attendance
      end,
      last_clear_reply_at = case
        when ${clear} then ${receivedAt}
        else last_clear_reply_at
      end,
      plus_ones = case
        when ${parsed.attendance === "yes"} then ${parsed.plus_ones}
        when ${parsed.attendance === "no"} then 0
        else plus_ones
      end,
      dietary = case
        when ${parsed.attendance === "yes"} then ${sql.json(parsed.dietary as never)}
        when ${parsed.attendance === "no"} then '[]'::jsonb
        else dietary
      end
    where run_id = ${runId} and guest_id = ${guestId}
  `;
}

export async function markBounced(runId: string, guestId: string): Promise<void> {
  const sql = await db();
  await sql`update guests set bounced = true where run_id = ${runId} and guest_id = ${guestId}`;
}

export async function incrementReminder(
  runId: string,
  guestId: string,
  seq: number,
  at: Date,
): Promise<void> {
  const sql = await db();
  await sql`
    update guests set reminders_sent = ${seq}, last_reminder_at = ${at}
    where run_id = ${runId} and guest_id = ${guestId} and reminders_sent < ${seq}
  `;
}

export async function markClarificationSent(
  runId: string,
  guestId: string,
  at: Date,
): Promise<void> {
  const sql = await db();
  await sql`
    update guests set clarification_sent = true, clarification_sent_at = ${at}
    where run_id = ${runId} and guest_id = ${guestId}
  `;
}

export async function saveFinalOutcomes(
  runId: string,
  outcomes: GuestOutcome[],
): Promise<void> {
  if (outcomes.length === 0) return;
  const sql = await db();
  for (const o of outcomes) {
    await sql`
      update guests set final_status = ${o.status}, final_seats = ${o.seats}
      where run_id = ${runId} and guest_id = ${o.guest_id}
    `;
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

/**
 * Reserve the right to send one email.
 *
 * The unique key (run_id, guest_id, kind, seq) is what makes duplicate sends
 * impossible: the row is inserted *before* anything is sent, and a second
 * attempt to queue the same email simply returns null.
 */
export async function queueEmail(
  input: QueueEmailInput,
): Promise<EmailRecord | null> {
  const sql = await db();
  const rows = await sql<EmailRecord[]>`
    insert into emails (run_id, guest_id, kind, seq, to_email, subject, body, body_html, in_reply_to)
    values (
      ${input.run_id}, ${input.guest_id}, ${input.kind}, ${input.seq ?? 1},
      ${input.to_email}, ${input.subject}, ${input.body}, ${input.body_html ?? null},
      ${input.in_reply_to ?? null}
    )
    on conflict (run_id, guest_id, kind, seq) do nothing
    returning *
  `;
  return rows.length > 0 ? rows[0] : null;
}

export async function listEmails(runId: string): Promise<EmailRecord[]> {
  const sql = await db();
  return sql<EmailRecord[]>`
    select * from emails where run_id = ${runId} order by created_at asc, id asc
  `;
}

/** Emails that still need sending, oldest first, below the attempt ceiling. */
export async function pendingEmails(
  runId?: string,
  limit = 200,
): Promise<EmailRecord[]> {
  const sql = await db();
  if (runId) {
    return sql<EmailRecord[]>`
      select * from emails
      where run_id = ${runId} and status in ('pending', 'failed') and attempts < ${MAX_SEND_ATTEMPTS}
      order by id asc limit ${limit}
    `;
  }
  return sql<EmailRecord[]>`
    select * from emails
    where status in ('pending', 'failed') and attempts < ${MAX_SEND_ATTEMPTS}
    order by id asc limit ${limit}
  `;
}

export async function markEmailSent(
  id: number,
  messageId: string | null,
  at: Date,
): Promise<void> {
  const sql = await db();
  await sql`
    update emails
    set status = 'sent', sent_at = ${at}, message_id = ${messageId},
        attempts = attempts + 1, error = null
    where id = ${id}
  `;
}

export async function markEmailFailed(id: number, error: string): Promise<void> {
  const sql = await db();
  await sql`
    update emails
    set status = 'failed', attempts = attempts + 1, error = ${error.slice(0, 500)}
    where id = ${id}
  `;
}

/** An email that must not be sent after all (the guest opted out). */
export async function markEmailSuppressed(
  id: number,
  reason: string,
): Promise<void> {
  const sql = await db();
  await sql`
    update emails set status = 'suppressed', error = ${reason.slice(0, 500)}
    where id = ${id}
  `;
}

export async function countUnsent(runId: string): Promise<number> {
  const sql = await db();
  const [row] = await sql<{ n: string }[]>`
    select count(*)::text as n from emails
    where run_id = ${runId} and status in ('pending', 'failed')
  `;
  return Number(row?.n ?? 0);
}

/* ------------------------------------------------------------- inbound --- */

export async function isMessageSeen(messageId: string): Promise<boolean> {
  const sql = await db();
  const rows = await sql`select 1 from inbound_messages where message_id = ${messageId}`;
  return rows.length > 0;
}

/**
 * Did this agent send this message?
 *
 * Every send records the Message-ID the server gave it, so our own copies can
 * be recognised exactly. Recognising them by the From address instead looks
 * equivalent and is not: a guest list may legitimately contain the mailbox
 * the agent sends from - a host who is also attending, or a demo run - and
 * matching on the address silently discards that guest's replies forever.
 */
export async function wasSentByUs(messageId: string): Promise<boolean> {
  const sql = await db();
  const rows = await sql`
    select 1 from emails where message_id = ${messageId} limit 1
  `;
  return rows.length > 0;
}

export async function recordInbound(
  record: Omit<InboundRecord, "created_at">,
): Promise<boolean> {
  const sql = await db();
  const rows = await sql`
    insert into inbound_messages (
      message_id, run_id, guest_id, from_email, subject, received_at,
      raw_text, parsed, parser, outcome
    ) values (
      ${record.message_id}, ${record.run_id}, ${record.guest_id},
      ${record.from_email}, ${record.subject}, ${record.received_at},
      ${record.raw_text}, ${record.parsed ? sql.json(record.parsed as never) : null},
      ${record.parser}, ${record.outcome}
    )
    on conflict (message_id) do nothing
    returning message_id
  `;
  return rows.length > 0;
}

export async function listInbound(runId: string): Promise<InboundRecord[]> {
  const sql = await db();
  return sql<InboundRecord[]>`
    select * from inbound_messages where run_id = ${runId}
    order by received_at asc nulls last, created_at asc
  `;
}

/* ----------------------------------------------------------------- log --- */

export async function log(
  runId: string | null,
  guestId: string | null,
  kind: string,
  detail?: string,
): Promise<void> {
  try {
    const sql = await db();
    await sql`
      insert into events_log (run_id, guest_id, kind, detail)
      values (${runId}, ${guestId}, ${kind}, ${detail ?? null})
    `;
  } catch {
    // Logging must never be the reason a tick fails.
  }
}

export async function listLog(runId: string, limit = 400): Promise<LogRecord[]> {
  const sql = await db();
  return sql<LogRecord[]>`
    select * from events_log where run_id = ${runId} order by at asc, id asc limit ${limit}
  `;
}

/* ---------------------------------------------------------------- lock --- */

/**
 * A lease lock, so two overlapping ticks never do the same work twice.
 *
 * The advisory lock serialises the acquire itself (it is taken and released
 * inside this one transaction, which is safe under a transaction-mode pooler);
 * the row with an expiry is what actually survives between invocations.
 */
export async function acquireLock(
  name: string,
  ttlSeconds: number,
  holder: string,
): Promise<boolean> {
  const sql = await db();
  const rows = await sql.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(hashtext(${name}))`;
    return tx`
      insert into tick_locks (name, holder, acquired_at, expires_at)
      values (${name}, ${holder}, now(), now() + make_interval(secs => ${ttlSeconds}))
      on conflict (name) do update
        set holder = excluded.holder,
            acquired_at = now(),
            expires_at = excluded.expires_at
        where tick_locks.expires_at < now()
      returning holder
    `;
  });
  const result = rows as unknown as Array<{ holder: string }>;
  return result.length > 0 && result[0].holder === holder;
}

/**
 * Extend a lease the caller already holds.
 *
 * `acquireLock` only takes a lease that has expired, which is right for
 * competing workers but wrong for one that is deliberately handing work to
 * its own next invocation: it would have to let the lease lapse first, and
 * anything else could grab it in the gap.
 */
export async function renewLock(
  name: string,
  holder: string,
  ttlSeconds: number,
): Promise<boolean> {
  const sql = await db();
  const rows = await sql`
    update tick_locks
    set expires_at = now() + make_interval(secs => ${ttlSeconds}), acquired_at = now()
    where name = ${name} and holder = ${holder}
    returning holder
  `;
  return rows.length > 0;
}

export async function releaseLock(name: string, holder: string): Promise<void> {
  try {
    const sql = await db();
    await sql`delete from tick_locks where name = ${name} and holder = ${holder}`;
  } catch {
    // The lease expires on its own; failing to release is not fatal.
  }
}
