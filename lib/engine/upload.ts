import { parseWorkbook } from "../core/workbook";
import type { EventRow, GuestRow, ValidationError } from "../core/types";
import * as repo from "../db/repo";
import { describeMailError } from "../mail/sender";
import { inviteEmail, uploadErrorEmail, type EventContext } from "../mail/templates";
import type { EngineDeps } from "./deps";
import { flushEmails } from "./tick";

/**
 * The upload path: validate, then either reject the whole file or create a run
 * and send the invitations.
 *
 * There is no middle ground. If validation finds anything at all, not one
 * guest is contacted - only the host gets an email, and only to say the file
 * was not processed.
 */

export interface UploadSuccess {
  ok: true;
  run_id: string;
  event_id: string;
  guests: number;
  invites_sent: number;
  invites_pending: number;
  window_closes_at: string;
  dashboard_url: string;
  warnings: string[];
  errors: [];
}

export interface UploadFailure {
  ok: false;
  errors: ValidationError[];
  warnings: string[];
  host_notified: boolean;
  host_notify_error?: string;
}

export type UploadResult = UploadSuccess | UploadFailure;

export async function handleUpload(
  deps: EngineDeps,
  file: { buffer: Buffer; name: string },
  baseUrl: string,
): Promise<UploadResult> {
  const parsed = await parseWorkbook(file.buffer);

  if (!parsed.ok) {
    const failure: UploadFailure = {
      ok: false,
      errors: parsed.errors,
      warnings: parsed.warnings,
      host_notified: false,
    };

    // Tell the host, if the file gave us a usable address to tell them at.
    const hostEmail = parsed.event?.host_email ?? null;
    if (hostEmail && deps.mailer) {
      const content = uploadErrorEmail(
        parsed.event?.event_id || null,
        parsed.errors,
        file.name,
        { dashboardUrl: baseUrl.replace(/\/$/, "") },
      );
      try {
        await deps.mailer.send({
          to: hostEmail,
          subject: content.subject,
          text: content.body,
        });
        failure.host_notified = true;
        await repo.log(null, null, "upload_rejected", `${file.name}: ${parsed.errors.length} error(s); host notified.`);
      } catch (error) {
        failure.host_notify_error = describeMailError(error);
        await repo.log(null, null, "upload_rejected", `${file.name}: ${parsed.errors.length} error(s); host could not be notified.`);
      }
    } else {
      await repo.log(
        null,
        null,
        "upload_rejected",
        `${file.name}: ${parsed.errors.length} error(s).`,
      );
    }

    return failure;
  }

  return startRun(deps, parsed.event!, parsed.guests, parsed.warnings, file.name, baseUrl);
}

/**
 * Create a run and send its invitations.
 *
 * Split out of `handleUpload` because the same thing has to happen when an
 * event is run again from a roster already in the database - a host whose
 * event has closed should not have to find the spreadsheet again to start
 * another round.
 */
export async function startRun(
  deps: EngineDeps,
  event: EventRow,
  guests: GuestRow[],
  parseWarnings: string[],
  fileName: string,
  baseUrl: string,
): Promise<UploadSuccess> {
  const now = deps.now();
  const run = await repo.createRun(event, guests, parseWarnings, fileName, now);

  await repo.log(
    run.run_id,
    null,
    "created",
    `${guests.length} guests, capacity ${event.venue_capacity}, window ${event.rsvp_window_minutes} min.`,
  );

  const context: EventContext = {
    event_id: run.event_id,
    event_name: run.event_name,
    host_email: run.host_email,
    venue_capacity: run.venue_capacity,
    invites_started_at: run.invites_started_at,
    window_closes_at: run.window_closes_at,
    agency_email: deps.mailer?.address() || (process.env.GMAIL_USER ?? "").trim(),
  };

  // Queue every invitation first, so even a timeout mid-send leaves a complete
  // list of work for the next tick to finish.
  for (const guest of guests) {
    const content = inviteEmail(context, guest);
    await repo.queueEmail({
      run_id: run.run_id,
      guest_id: guest.guest_id,
      kind: "invite",
      seq: 1,
      to_email: guest.email,
      subject: content.subject,
      body: content.body,
      body_html: content.html ?? null,
    });
  }

  const flush = await flushEmails(deps, run.run_id);
  const stillPending = await repo.countUnsent(run.run_id);
  if (stillPending === 0) await repo.setRunStatus(run.run_id, "OPEN");
  await repo.touchTick(run.run_id, deps.now());

  const warnings = [...parseWarnings];
  for (const error of flush.errors) {
    warnings.push(`Some invitations could not be sent yet: ${error}`);
  }

  return {
    ok: true,
    run_id: run.run_id,
    event_id: run.event_id,
    guests: guests.length,
    invites_sent: flush.sent,
    invites_pending: stillPending,
    window_closes_at: run.window_closes_at.toISOString(),
    dashboard_url: `${baseUrl.replace(/\/$/, "")}/events/${run.run_id}`,
    warnings,
    errors: [],
  };
}
