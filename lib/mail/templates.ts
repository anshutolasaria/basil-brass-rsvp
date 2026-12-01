import { renderReport, reportSubject } from "../core/report";
import type { FinalTally, GuestOutcome } from "../core/seating";
import type { ValidationError } from "../core/types";
import { istFull } from "../time";

/**
 * Every outbound email, as plain text. Pure functions: subject in, body out,
 * nothing sent. The sender module does the sending.
 *
 * Rule that holds for all of them: the subject always starts with the event ID
 * in square brackets, so a reply can be matched back to its event.
 */

export const DISPLAY_NAME = "Basil & Brass Events";

export interface EmailContent {
  subject: string;
  body: string;
}

export interface EventContext {
  event_id: string;
  event_name: string;
  host_email: string;
  venue_capacity: number;
  window_closes_at: Date;
}

export interface GuestContext {
  guest_id: string;
  name: string;
  email: string;
  vip: boolean;
}

function tag(eventId: string): string {
  return `[${eventId}]`;
}

function firstName(name: string): string {
  const trimmed = (name ?? "").trim();
  if (!trimmed) return "there";
  return trimmed.split(/\s+/)[0];
}

function signature(): string {
  return ["Warm regards,", "Basil & Brass Events"].join("\n");
}

/** 1. The invitation. Exactly one per guest, sent right after a valid upload. */
export function inviteEmail(
  event: EventContext,
  guest: GuestContext,
): EmailContent {
  const closes = istFull(event.window_closes_at);
  return {
    subject: `${tag(event.event_id)} You're invited: ${event.event_name} – please RSVP`,
    body: [
      `Hello ${firstName(guest.name)},`,
      "",
      `You're invited to ${event.event_name}.`,
      "",
      "Could you reply to this email, in your own words, and let us know:",
      "",
      "  1. Are you able to join us?",
      "  2. Are you bringing anyone with you, and if so how many?",
      "  3. Do you or your guests have any dietary requirements?",
      "",
      `Please reply by ${closes} (IST) so we can confirm the final headcount.`,
      "",
      "Just hit reply and write normally - there is no form to fill in.",
      "",
      signature(),
    ].join("\n"),
  };
}

/** 2. Reminders. At most two, and never at or after the window closes. */
export function reminderEmail(
  event: EventContext,
  guest: GuestContext,
  seq: number,
): EmailContent {
  const closes = istFull(event.window_closes_at);
  const nudge =
    seq >= 2
      ? "This is the last reminder we'll send."
      : "We haven't heard back from you yet.";
  return {
    subject: `${tag(event.event_id)} Reminder: please RSVP for ${event.event_name}`,
    body: [
      `Hello ${firstName(guest.name)},`,
      "",
      `${nudge} Are you able to join us for ${event.event_name}?`,
      "",
      "A one-line reply is plenty. Please let us know:",
      "",
      "  1. Are you coming?",
      "  2. Is anyone coming with you?",
      "  3. Any dietary requirements?",
      "",
      `RSVPs close at ${closes} (IST).`,
      "",
      signature(),
    ].join("\n"),
  };
}

/** 3. The single clarifying email after an unclear reply. */
export function clarifyEmail(
  event: EventContext,
  guest: GuestContext,
): EmailContent {
  const closes = istFull(event.window_closes_at);
  return {
    subject: `${tag(event.event_id)} Quick check: are you joining us?`,
    body: [
      `Hello ${firstName(guest.name)},`,
      "",
      "Thank you for getting back to us. We weren't quite sure whether that was a yes or a no.",
      "",
      `Could you confirm in one line whether you'll be joining us for ${event.event_name}?`,
      "",
      "  - If yes, please tell us how many people are coming in total and any dietary requirements.",
      "  - If no, just reply \"no\" and we'll take you off the list.",
      "",
      `We need to confirm numbers by ${closes} (IST). If we don't hear back by then we'll assume you're unable to join us.`,
      "",
      signature(),
    ].join("\n"),
  };
}

/** 4. The waitlist email, sent at window close. */
export function waitlistEmail(
  event: EventContext,
  guest: GuestContext,
): EmailContent {
  return {
    subject: `${tag(event.event_id)} You're on the waitlist for ${event.event_name}`,
    body: [
      `Hello ${firstName(guest.name)},`,
      "",
      `Thank you for accepting the invitation to ${event.event_name}.`,
      "",
      `${event.event_name} has now reached its capacity of ${event.venue_capacity}, so we are not able to confirm a seat for you.`,
      "",
      "You do not have a confirmed seat. You are on the waitlist, and we will be in touch if a place becomes available.",
      "",
      "We're sorry for the disappointment, and thank you for letting us know so promptly.",
      "",
      signature(),
    ].join("\n"),
  };
}

/** 5. One escalation per VIP who never replied. Sent before the final report. */
export function escalationEmail(
  event: EventContext,
  guest: GuestContext,
  remindersSent: number,
): EmailContent {
  return {
    subject: `${tag(event.event_id)} ESCALATION [${guest.guest_id}]`,
    body: [
      `A VIP guest for ${event.event_name} has not responded.`,
      "",
      `Guest ID: ${guest.guest_id}`,
      `Name: ${guest.name}`,
      `Email: ${guest.email}`,
      `Reminders sent: ${remindersSent}`,
      "",
      "This VIP has not replied. They are NOT counted in the headcount. This is your call.",
      "",
      signature(),
    ].join("\n"),
  };
}

/**
 * 6. The final headcount. The body is exactly what `renderReport` produces -
 * no greeting, no footer, nothing wrapped around it - because the format is
 * specified character for character.
 */
export function finalReportEmail(
  event: EventContext,
  tally: FinalTally,
): EmailContent {
  return {
    subject: reportSubject(event.event_id),
    body: renderReport(tally),
  };
}

/** 7. The upload-error summary, sent to the host when a file is rejected. */
export function uploadErrorEmail(
  eventId: string | null,
  errors: ValidationError[],
  fileName: string,
): EmailContent {
  const prefix = eventId ? tag(eventId) : "[Basil & Brass]";
  const lines = errors.map((e) => {
    const where = [
      e.sheet ? `${e.sheet} sheet` : null,
      e.row !== null && e.row !== undefined ? `row ${e.row}` : null,
      e.guest_id ? `(${e.guest_id})` : null,
    ]
      .filter(Boolean)
      .join(", ");
    return where ? `  - ${where}: ${e.message}` : `  - ${e.message}`;
  });

  return {
    subject: `${prefix} Upload error – guest list not processed`,
    body: [
      "Your guest list could not be processed, so no invitations were sent.",
      "",
      `File: ${fileName}`,
      `Problems found: ${errors.length}`,
      "",
      ...lines,
      "",
      "Please correct the file and upload it again. No guest has been contacted.",
      "",
      signature(),
    ].join("\n"),
  };
}

/** Helper used by the dashboard to describe one outcome in a sentence. */
export function describeOutcome(outcome: GuestOutcome): string {
  switch (outcome.status) {
    case "ATTENDING":
      return outcome.seats > 1
        ? `Attending, ${outcome.seats} seats`
        : "Attending";
    case "WAITLISTED":
      return "Waitlisted - no confirmed seat";
    case "DECLINED":
      return "Not attending";
    default:
      return "No reply";
  }
}
