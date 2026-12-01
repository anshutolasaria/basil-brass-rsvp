import { randomUUID } from "node:crypto";
import { computeDueWork, isLateReply } from "../core/schedule";
import { finalise } from "../core/seating";
import {
  failedRecipients,
  isAutoReply,
  isBounce,
  subjectHasEventTag,
} from "../core/text";
import type { GuestState, RunTimers } from "../core/types";
import {
  bounceAlertEmail,
  clarifyEmail,
  escalationEmail,
  finalReportEmail,
  reminderEmail,
  waitlistEmail,
  type EventContext,
} from "../mail/templates";
import * as repo from "../db/repo";
import { HOST_ROW } from "../db/repo";
import { describeMailError } from "../mail/sender";
import { describeInboxError } from "../mail/inbox";
import type { EngineDeps } from "./deps";

/**
 * One processing tick.
 *
 * A tick is idempotent and safe to call at any time. It only does what the
 * clock says is due, which is what makes it safe for an external scheduler to
 * hit every minute, for the dashboard to trigger, and for a person to press
 * "Check inbox now" on.
 */

const LOCK_NAME = "rsvp-tick";
const LOCK_TTL_SECONDS = 110;
/** Replies can arrive slightly before the invite send finishes; look back a bit. */
const INBOX_LOOKBACK_MS = 5 * 60_000;
/** How far back a reply can be matched to a run at all. */
const MATCH_LOOKBACK_MS = 24 * 60 * 60_000;
/** How long after a close the mailbox is still read, to log late replies. */
const LATE_GRACE_MS = 15 * 60_000;

export interface TickResult {
  ok: boolean;
  ran: boolean;
  at: string;
  skipped_reason?: string;
  runs_considered: number;
  emails_sent: number;
  emails_failed: number;
  replies_applied: number;
  messages_scanned: number;
  reminders_queued: number;
  clarifications_queued: number;
  bounces: number;
  events_closed: string[];
  errors: string[];
}

function toEventContext(
  run: repo.RunRecord,
  deps?: EngineDeps,
): EventContext {
  return {
    event_id: run.event_id,
    event_name: run.event_name,
    host_email: run.host_email,
    venue_capacity: run.venue_capacity,
    invites_started_at: run.invites_started_at,
    window_closes_at: run.window_closes_at,
    agency_email:
      deps?.mailer?.address() || (process.env.GMAIL_USER ?? "").trim(),
  };
}

function toTimers(run: repo.RunRecord): RunTimers {
  return {
    invites_started_at: run.invites_started_at,
    reminder_gap_minutes: run.reminder_gap_minutes,
    rsvp_window_minutes: run.rsvp_window_minutes,
    window_closes_at: run.window_closes_at,
  };
}

/**
 * Send everything that is queued and not yet sent, across every run.
 *
 * The row always exists before the send happens, so a crash between the two
 * leaves an unsent row that a later tick picks up - never a second copy.
 */
export async function flushEmails(
  deps: EngineDeps,
  runId?: string,
): Promise<{ sent: number; failed: number; errors: string[] }> {
  const pending = await repo.pendingEmails(runId);
  let sent = 0;
  let failed = 0;
  const errors: string[] = [];

  if (pending.length === 0) return { sent, failed, errors };

  if (!deps.mailer) {
    const message =
      "Email is not configured (GMAIL_USER / GMAIL_APP_PASSWORD), so queued emails are waiting.";
    if (!errors.includes(message)) errors.push(message);
    return { sent, failed: pending.length, errors };
  }

  // Guests who have opted out must never be emailed again, even if an email
  // was queued for them before the opt-out arrived.
  const suppressed = new Map<string, Set<string>>();
  for (const email of pending) {
    if (email.guest_id === HOST_ROW) continue;
    if (!suppressed.has(email.run_id)) {
      const guests = await repo.getGuests(email.run_id);
      suppressed.set(
        email.run_id,
        new Set(guests.filter((g) => g.opted_out).map((g) => g.guest_id)),
      );
    }
  }

  for (const email of pending) {
    const isGuestEmail =
      email.guest_id !== HOST_ROW &&
      email.kind !== "escalation" &&
      email.kind !== "bounce_alert";
    if (isGuestEmail && suppressed.get(email.run_id)?.has(email.guest_id)) {
      await repo.markEmailSuppressed(
        email.id,
        "Guest asked not to be emailed again.",
      );
      await repo.log(
        email.run_id,
        email.guest_id,
        "email_suppressed",
        `${email.kind} not sent: guest opted out`,
      );
      continue;
    }

    try {
      const result = await deps.mailer.send({
        to: email.to_email,
        subject: email.subject,
        text: email.body,
        html: email.body_html,
        inReplyTo: email.in_reply_to,
        references: email.in_reply_to,
      });
      await repo.markEmailSent(email.id, result.messageId, deps.now());
      if (email.kind === "invite" && result.messageId) {
        await repo.setInviteMessageId(
          email.run_id,
          email.guest_id,
          result.messageId,
        );
      }
      await repo.log(
        email.run_id,
        email.guest_id,
        `sent_${email.kind}`,
        email.subject,
      );
      sent += 1;
    } catch (error) {
      const message = describeMailError(error);
      await repo.markEmailFailed(email.id, message);
      await repo.log(
        email.run_id,
        email.guest_id,
        "email_failed",
        `${email.kind}: ${message}`,
      );
      failed += 1;
      if (!errors.includes(message)) errors.push(message);
    }
  }

  return { sent, failed, errors };
}

/** Read the mailbox and apply every reply that belongs to a recent run. */
async function processInbox(
  deps: EngineDeps,
  matchRuns: repo.RunRecord[],
  result: TickResult,
): Promise<void> {
  if (matchRuns.length === 0) return;
  if (!deps.inbox) {
    const message =
      "Inbox reading is not configured (GMAIL_USER / GMAIL_APP_PASSWORD), so replies are not being read.";
    if (!result.errors.includes(message)) result.errors.push(message);
    return;
  }

  const earliest = matchRuns.reduce(
    (min, run) => Math.min(min, run.invites_started_at.getTime()),
    Number.MAX_SAFE_INTEGER,
  );
  const since = new Date(earliest - INBOX_LOOKBACK_MS);

  let messages;
  try {
    messages = await deps.inbox.fetchSince(since);
  } catch (error) {
    const message = describeInboxError(error);
    if (!result.errors.includes(message)) result.errors.push(message);
    return;
  }

  result.messages_scanned = messages.length;

  for (const message of messages) {
    if (!message.messageId) continue;
    if (await repo.isMessageSeen(message.messageId)) continue;
    // Our own copy of something we sent, which lands in the inbox whenever a
    // guest address is also the mailbox we send from. Matched by Message-ID,
    // never by the From address: a guest may legitimately be on that mailbox,
    // and discarding by address would drop their replies in silence.
    if (await repo.wasSentByUs(message.messageId)) continue;

    await applyInboundMessage(deps, matchRuns, message, result);
  }
}

type InboundEmail = Awaited<
  ReturnType<NonNullable<EngineDeps["inbox"]>["fetchSince"]>
>[number];

async function applyInboundMessage(
  deps: EngineDeps,
  matchRuns: repo.RunRecord[],
  message: InboundEmail,
  result: TickResult,
): Promise<void> {
  // A delivery failure comes from mailer-daemon, never from the guest, so it
  // has to be recognised before the sender is matched against the roster.
  // Checking it afterwards - as this did - meant every bounce was discarded
  // as mail from a stranger and no bounce was ever recorded.
  if (isBounce(message.fromAddress, message.headers, message.subject)) {
    await handleBounce(deps, matchRuns, message, result);
    return;
  }

  // Find every recent run this sender is a guest on. `matchRuns` is newest
  // first, so when the same person is on two runs the most recent one wins.
  const candidates: Array<{ run: repo.RunRecord; guest: repo.GuestStateRow }> = [];
  for (const run of matchRuns) {
    const guest = await repo.findGuestByEmail(run.run_id, message.fromAddress);
    if (guest) candidates.push({ run, guest });
  }

  if (candidates.length === 0) {
    // Unrelated mail from the owner's personal inbox. Remember the ID so it is
    // never looked at again, but keep none of its content.
    await repo.recordInbound({
      message_id: message.messageId,
      run_id: null,
      guest_id: null,
      from_email: null,
      subject: null,
      received_at: message.receivedAt,
      raw_text: null,
      parsed: null,
      parser: null,
      outcome: "ignored_not_a_guest",
    });
    return;
  }

  // The subject must carry this event's tag. That is what keeps one person's
  // reply attached to the right event when they are invited to two.
  const tagged = candidates.find(({ run }) =>
    subjectHasEventTag(message.subject, run.event_id),
  );

  if (!tagged) {
    const first = candidates[0];
    await repo.recordInbound({
      message_id: message.messageId,
      run_id: first.run.run_id,
      guest_id: first.guest.guest_id,
      from_email: message.fromAddress,
      subject: message.subject,
      received_at: message.receivedAt,
      raw_text: message.text?.slice(0, 8000) ?? null,
      parsed: null,
      parser: null,
      outcome: "ignored_no_event_tag",
    });
    await repo.log(
      first.run.run_id,
      first.guest.guest_id,
      "reply_ignored",
      `Subject has no [${first.run.event_id}] tag: "${message.subject}"`,
    );
    return;
  }

  const { run, guest } = tagged;

  if (isAutoReply(message.headers, message.subject, message.text)) {
    await repo.recordInbound({
      message_id: message.messageId,
      run_id: run.run_id,
      guest_id: guest.guest_id,
      from_email: message.fromAddress,
      subject: message.subject,
      received_at: message.receivedAt,
      raw_text: message.text?.slice(0, 4000) ?? null,
      parsed: null,
      parser: null,
      outcome: "auto_reply",
    });
    await repo.log(run.run_id, guest.guest_id, "auto_reply", message.subject);
    return;
  }

  if (
    run.status === "CLOSED" ||
    isLateReply(message.receivedAt, run.window_closes_at)
  ) {
    await repo.recordInbound({
      message_id: message.messageId,
      run_id: run.run_id,
      guest_id: guest.guest_id,
      from_email: message.fromAddress,
      subject: message.subject,
      received_at: message.receivedAt,
      raw_text: message.text?.slice(0, 8000) ?? null,
      parsed: null,
      parser: null,
      outcome: "ignored_late",
    });
    await repo.log(
      run.run_id,
      guest.guest_id,
      "reply_late",
      "Reply arrived after the RSVP window closed; logged but not counted.",
    );
    return;
  }

  const outcome = await deps.parseReply(message.text ?? "", {
    guestName: guest.name,
    eventName: run.event_name,
  });

  await repo.recordInbound({
    message_id: message.messageId,
    run_id: run.run_id,
    guest_id: guest.guest_id,
    from_email: message.fromAddress,
    subject: message.subject,
    received_at: message.receivedAt,
    raw_text: message.text?.slice(0, 8000) ?? null,
    parsed: outcome.parsed,
    parser: outcome.parser,
    outcome: "applied",
  });

  await repo.applyReply(
    run.run_id,
    guest.guest_id,
    outcome.parsed,
    message.receivedAt,
  );

  await repo.log(
    run.run_id,
    guest.guest_id,
    "reply_applied",
    `${outcome.parser}: attendance=${outcome.parsed.attendance}, plus_ones=${outcome.parsed.plus_ones}` +
      (outcome.parsed.opt_out ? ", opt-out" : "") +
      (outcome.error ? ` (AI unavailable: ${outcome.error})` : ""),
  );

  result.replies_applied += 1;
}

/**
 * A delivery failure. The guest never saw the invitation, so the host is told
 * at once rather than discovering a silent NO_REPLY in the final headcount -
 * a wrong address is something only a person can fix, and only before the
 * window closes.
 */
async function handleBounce(
  deps: EngineDeps,
  matchRuns: repo.RunRecord[],
  message: InboundEmail,
  result: TickResult,
): Promise<void> {
  const addresses = failedRecipients(message.headers, message.text ?? "");

  for (const run of matchRuns) {
    for (const address of addresses) {
      const guest = await repo.findGuestByEmail(run.run_id, address);
      if (!guest) continue;

      await repo.markBounced(run.run_id, guest.guest_id);
      await repo.recordInbound({
        message_id: message.messageId,
        run_id: run.run_id,
        guest_id: guest.guest_id,
        from_email: message.fromAddress,
        subject: message.subject,
        received_at: message.receivedAt,
        raw_text: (message.text ?? "").slice(0, 2000),
        parsed: null,
        parser: null,
        outcome: "bounce",
      });

      const content = bounceAlertEmail(toEventContext(run, deps), guest);
      await repo.queueEmail({
        run_id: run.run_id,
        guest_id: guest.guest_id,
        kind: "bounce_alert",
        seq: 1,
        to_email: run.host_email,
        subject: content.subject,
        body: content.body,
      body_html: content.html ?? null,
      });

      await repo.log(
        run.run_id,
        guest.guest_id,
        "bounce",
        `Mail to ${guest.email} could not be delivered. The host has been told.`,
      );
      result.bounces += 1;
      return;
    }
  }

  // A bounce we cannot attribute to anybody on a roster. Remember the ID so
  // it is not looked at again, and keep none of its contents.
  await repo.recordInbound({
    message_id: message.messageId,
    run_id: null,
    guest_id: null,
    from_email: null,
    subject: null,
    received_at: message.receivedAt,
    raw_text: null,
    parsed: null,
    parser: null,
    outcome: "bounce_unmatched",
  });
}

/** Queue reminders and the single clarifying email for one run. */
async function queueDueEmails(
  deps: EngineDeps,
  run: repo.RunRecord,
  guests: repo.GuestStateRow[],
  result: TickResult,
): Promise<void> {
  const now = deps.now();
  const due = computeDueWork(guests as GuestState[], toTimers(run), now);
  const event = toEventContext(run, deps);
  const byId = new Map(guests.map((g) => [g.guest_id, g]));

  for (const reminder of due.reminders) {
    const guest = byId.get(reminder.guest_id);
    if (!guest) continue;
    const content = reminderEmail(event, guest, reminder.seq);
    const queued = await repo.queueEmail({
      run_id: run.run_id,
      guest_id: guest.guest_id,
      kind: "reminder",
      seq: reminder.seq,
      to_email: guest.email,
      subject: content.subject,
      body: content.body,
      body_html: content.html ?? null,
      in_reply_to: guest.invite_message_id,
    });
    if (queued) {
      await repo.incrementReminder(run.run_id, guest.guest_id, reminder.seq, now);
      result.reminders_queued += 1;
    }
  }

  for (const guestId of due.clarifications) {
    const guest = byId.get(guestId);
    if (!guest) continue;
    const content = clarifyEmail(event, guest);
    const queued = await repo.queueEmail({
      run_id: run.run_id,
      guest_id: guest.guest_id,
      kind: "clarify",
      seq: 1,
      to_email: guest.email,
      subject: content.subject,
      body: content.body,
      body_html: content.html ?? null,
      in_reply_to: guest.invite_message_id,
    });
    if (queued) {
      await repo.markClarificationSent(run.run_id, guest.guest_id, now);
      result.clarifications_queued += 1;
    }
  }
}

/**
 * Window close. Runs exactly once per event: `claimClosing` moves the row out
 * of the open states in a single statement, so a second overlapping tick finds
 * nothing to do.
 */
async function closeRun(
  deps: EngineDeps,
  run: repo.RunRecord,
  result: TickResult,
): Promise<void> {
  const claimed = await repo.claimClosing(run.run_id);
  if (!claimed) return;

  const now = deps.now();
  const guests = await repo.getGuests(run.run_id);
  const tally = finalise(guests as GuestState[], run.venue_capacity);
  const event = toEventContext(run, deps);

  await repo.saveFinalOutcomes(run.run_id, tally.outcomes);

  // 1. Waitlist emails, to guests who accepted but did not fit.
  for (const outcome of tally.waitlisted) {
    if (outcome.suppressed) {
      await repo.log(
        run.run_id,
        outcome.guest_id,
        "waitlist_suppressed",
        "Waitlisted, but the guest asked not to be emailed.",
      );
      continue;
    }
    const content = waitlistEmail(event, outcome);
    await repo.queueEmail({
      run_id: run.run_id,
      guest_id: outcome.guest_id,
      kind: "waitlist",
      seq: 1,
      to_email: outcome.email,
      subject: content.subject,
      body: content.body,
      body_html: content.html ?? null,
    });
  }

  // 2. One escalation to the host per silent VIP - queued before the report so
  //    it is sent first.
  for (const vip of tally.silentVips) {
    const guest = guests.find((g) => g.guest_id === vip.guest_id);
    const content = escalationEmail(event, vip, guest?.reminders_sent ?? 0);
    await repo.queueEmail({
      run_id: run.run_id,
      guest_id: vip.guest_id,
      kind: "escalation",
      seq: 1,
      to_email: run.host_email,
      subject: content.subject,
      body: content.body,
      body_html: content.html ?? null,
    });
  }

  // 3. The final headcount, to the host. Never to anybody else.
  const report = finalReportEmail(event, tally);
  await repo.queueEmail({
    run_id: run.run_id,
    guest_id: HOST_ROW,
    kind: "final_report",
    seq: 1,
    to_email: run.host_email,
    subject: report.subject,
    body: report.body,
  });

  await repo.setRunStatus(run.run_id, "CLOSED", now);
  await repo.log(
    run.run_id,
    null,
    "closed",
    `Headcount ${tally.totalHeadcount} of ${run.venue_capacity}; ${tally.waitlisted.length} waitlisted; ${tally.silentVips.length} VIP escalation(s).`,
  );
  result.events_closed.push(run.run_id);
}

/** Process everything that is due, for every run. */
export async function runTick(
  deps: EngineDeps,
  options: { runId?: string } = {},
): Promise<TickResult> {
  const now = deps.now();
  const result: TickResult = {
    ok: true,
    ran: false,
    at: now.toISOString(),
    runs_considered: 0,
    emails_sent: 0,
    emails_failed: 0,
    replies_applied: 0,
    messages_scanned: 0,
    reminders_queued: 0,
    clarifications_queued: 0,
    bounces: 0,
    events_closed: [],
    errors: [],
  };

  const holder = randomUUID();
  const gotLock = await repo.acquireLock(LOCK_NAME, LOCK_TTL_SECONDS, holder);
  if (!gotLock) {
    result.skipped_reason = "Another tick is already running.";
    return result;
  }
  result.ran = true;

  try {
    // 1. Finish anything queued but unsent, including invites a slow upload
    //    request did not get through.
    const firstFlush = await flushEmails(deps);
    result.emails_sent += firstFlush.sent;
    result.emails_failed += firstFlush.failed;
    result.errors.push(...firstFlush.errors);

    const active = await repo.listActiveRuns();
    const runs = options.runId
      ? active.filter((r) => r.run_id === options.runId)
      : active;
    result.runs_considered = runs.length;

    // 2. Read the mailbox once, for every run a reply could belong to. That
    //    includes runs that closed a few minutes ago, so a reply which just
    //    missed the deadline is recognised and logged rather than discarded as
    //    mail from a stranger.
    const matchWindowStart = new Date(now.getTime() - MATCH_LOOKBACK_MS);
    const recent = (await repo.listRecentRuns(matchWindowStart)).filter(
      (r) => !options.runId || r.run_id === options.runId,
    );
    const worthReading = recent.some(
      (r) =>
        r.status !== "CLOSED" ||
        (r.closed_at !== null &&
          now.getTime() - r.closed_at.getTime() < LATE_GRACE_MS),
    );
    if (worthReading) await processInbox(deps, recent, result);

    // 3. Per run: move out of SENDING_INVITES, queue what is due, close if the
    //    window has passed.
    for (const run of runs) {
      try {
        const fresh = await repo.getRun(run.run_id);
        if (!fresh || fresh.status === "CLOSED") continue;

        if (fresh.status === "SENDING_INVITES") {
          const unsent = await repo.countUnsent(fresh.run_id);
          if (unsent === 0) await repo.setRunStatus(fresh.run_id, "OPEN");
        }

        const guests = await repo.getGuests(fresh.run_id);
        const timers = toTimers(fresh);

        if (deps.now().getTime() >= timers.window_closes_at.getTime()) {
          await closeRun(deps, fresh, result);
        } else {
          await queueDueEmails(deps, fresh, guests, result);
        }

        await repo.touchTick(fresh.run_id, deps.now());
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        result.errors.push(`${run.event_id}: ${message}`);
        await repo.log(run.run_id, null, "tick_error", message);
      }
    }

    // 4. Send everything step 3 queued.
    const secondFlush = await flushEmails(deps);
    result.emails_sent += secondFlush.sent;
    result.emails_failed += secondFlush.failed;
    for (const e of secondFlush.errors) {
      if (!result.errors.includes(e)) result.errors.push(e);
    }
  } catch (error) {
    result.ok = false;
    result.errors.push(error instanceof Error ? error.message : String(error));
  } finally {
    await repo.releaseLock(LOCK_NAME, holder);
  }

  return result;
}
