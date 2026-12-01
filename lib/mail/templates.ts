import { renderReportEmailBody, reportSubject } from "../core/report";
import type { FinalTally, GuestOutcome } from "../core/seating";
import type { ValidationError } from "../core/types";
import { istFull, istTime, sameIstDay } from "../time";
import { chips, esc, panel, para, shell } from "./html";

/**
 * Every outbound email, as plain text. Pure functions: subject in, body out,
 * nothing sent. The sender module does the sending.
 *
 * The voice is the agency's: hospitality rather than process. A guest who
 * reads one of these should feel invited, not surveyed - and an invited guest
 * is far more likely to reply, which is the whole point of the system.
 *
 * Three rules hold for all of them:
 *
 *  - The subject always starts with the event ID in square brackets, so a
 *    reply can be matched back to its event.
 *  - Lines are wrapped at about 72 characters, because these are read in
 *    plain-text clients and on phones.
 *  - Nothing is asserted about the event beyond what the spreadsheet said.
 */

export const DISPLAY_NAME = "Basil & Brass Events";

/**
 * Named in the emails so guests reach for words the parser already knows. It
 * normalises far more than this, but a prompt costs nothing and turns "I don't
 * do dairy" into "lactose intolerant" at the source.
 */
export const DIETARY_EXAMPLES =
  "vegetarian, vegan, Jain, eggetarian, gluten-free, lactose intolerant, a nut allergy, halal or kosher";

export interface EmailContent {
  subject: string;
  /** The plain-text body. Always present, always the authority. */
  body: string;
  /** The designed version, where the message has one. */
  html?: string;
}

export interface EventContext {
  event_id: string;
  event_name: string;
  host_email: string;
  venue_capacity: number;
  /** When the invitations went out. Only used to phrase the deadline. */
  invites_started_at: Date;
  window_closes_at: Date;
  /** The mailbox guests reply to, for the one-tap buttons. */
  agency_email: string;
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
  return ["With warm regards,", "Basil & Brass Events"].join("\n");
}

/**
 * The event's name, set on its own indented line.
 *
 * It is never dropped into a sentence. "Welcome you to Annual Client Dinner"
 * wants a "the" that cannot be added safely - the name might already begin
 * with an article, or be a possessive, and the agent has no business editing
 * what the host typed. Standing on its own line it reads correctly whatever
 * the name is, and it stands out while doing so.
 */
function eventLine(event: EventContext): string[] {
  return ["", `  ${event.event_name}`, ""];
}

/**
 * How the deadline is described to a guest.
 *
 * The RSVP window is minutes or a couple of hours long, so it almost always
 * closes on the day the invitations go out - and "today at 11:00" reads as the
 * urgent thing it is, where a bare date does not. The full date is used when
 * the window really does cross midnight, so the phrasing is never wrong.
 *
 * Nothing else about the event is ever asserted. The only facts the agent has
 * are the ones in the uploaded sheet: the event's name, the capacity of the
 * room, and the deadline. It does not know the event's date, its time of day,
 * the venue, the dress code or the menu - so it says nothing about any of
 * them, and `tests/text.test.ts` holds it to that.
 */
function deadlinePhrase(event: EventContext): string {
  return isSameDayEvent(event)
    ? `today at ${istTime(event.window_closes_at)} (IST)`
    : `${istFull(event.window_closes_at)} (IST)`;
}

/**
 * Is this an event the guest has to decide about today?
 *
 * The agency's events run on the day the invitations go out - the host wants
 * the headcount within a couple of hours - so the RSVP window closing on the
 * same day means the event is today too. A guest who does not realise that
 * reads the invitation as something to come back to, and a reply tomorrow is
 * worth nothing.
 *
 * It is still inferred from the two timestamps rather than assumed, so a
 * window deliberately set to run overnight says nothing about the day.
 */
function isSameDayEvent(event: EventContext): boolean {
  return sameIstDay(event.invites_started_at, event.window_closes_at);
}

/** "today" when we can prove it, and nothing at all when we cannot. */
function todayWord(event: EventContext, withSpace: "before" | "after"): string {
  if (!isSameDayEvent(event)) return "";
  return withSpace === "before" ? " today" : "today ";
}

/** The "When" row, which only appears when the day is known. */
function whenRows(event: EventContext): Array<{ label: string; value: string }> {
  return isSameDayEvent(event) ? [{ label: "When", value: "Today" }] : [];
}

/** The dietary prompts, as chips in the HTML version. */
const DIETARY_CHIPS = [
  "Vegetarian",
  "Vegan",
  "Jain",
  "Eggetarian",
  "Gluten-free",
  "Lactose intolerant",
  "Nut allergy",
  "Halal",
  "Kosher",
];

/**
 * A one-tap answer: a mailto: link that opens the guest's own mail client
 * with the reply already written.
 *
 * This is the only interaction an email can offer that works everywhere - no
 * form can post anywhere from an inbox. The guest edits the two lines if they
 * need to and sends; it arrives as an ordinary reply and is read exactly like
 * a typed one. A guest who ignores the buttons entirely loses nothing.
 *
 * There is deliberately no "not sure" button. The host needs a decision, and
 * offering indecision as a first-class choice invites it. A guest who really
 * is unsure can still say so in their own words, and the clarifying email
 * still goes out when they do.
 */
function replyAction(event: EventContext, body: string): string {
  const subject = `Re: [${event.event_id}] ${event.event_name}`;
  return `mailto:${event.agency_email}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}

function yesAction(event: EventContext): string {
  return replyAction(
    event,
    [
      "Yes, I'll be there.",
      "",
      "Bringing with me: no one",
      "Dietary requirements: none",
      "",
      "(Change the two lines above if they are not right, then just send",
      "this email.)",
    ].join("\n"),
  );
}

function noAction(event: EventContext): string {
  return replyAction(event, "Sorry, I can't make it this time.");
}

/** The two-button row every guest email carries. */
function guestActions(event: EventContext) {
  return [
    { href: yesAction(event), label: "Yes, I'll be there", tone: "primary" as const },
    { href: noAction(event), label: "Sorry, I can't make it", tone: "quiet" as const },
  ];
}

/** The "also tell us" panel, shared by the invitation and the reminders. */
function tellUsPanel(): string {
  return panel(
    "Also tell us",
    [
      para(
        "<strong>Is anyone coming with you?</strong> If so, how many are you bringing? We already have you down, so this is just the extra guests.",
      ),
      para(
        "<strong>Any dietary requirements</strong> for anyone in your party?",
      ),
      `<div style="padding-top:2px;">${chips(DIETARY_CHIPS)}</div>`,
    ].join(""),
  );
}

/** 1. The invitation. Exactly one per guest, sent right after a valid upload. */
export function inviteEmail(
  event: EventContext,
  guest: GuestContext,
): EmailContent {
  return {
    subject: `${tag(event.event_id)} You're invited: ${event.event_name} – please RSVP`,
    body: [
      `Dear ${firstName(guest.name)},`,
      "",
      `It would be our pleasure to welcome you${todayWord(event, "before")} to:`,
      ...eventLine(event),
      ...(isSameDayEvent(event)
        ? [
            "Because it is today, we have to confirm the final numbers by",
            `${istTime(event.window_closes_at)} (IST). Even a one-line reply in the next little`,
            "while would help us enormously.",
          ]
        : [
            `We are confirming the final numbers ${deadlinePhrase(event)}, so we`,
            "would be grateful to hear from you before then. Even one line helps.",
          ]),
      "",
      "So that we can look after everyone properly, may we ask three things:",
      "",
      "  1. Will you be joining us?",
      "  2. Will anyone be accompanying you, and if so how many?",
      "  3. Does anyone in your party have a dietary requirement?",
      "     For example vegetarian, vegan, Jain, eggetarian, gluten-free,",
      "     lactose intolerant, a nut allergy, halal or kosher - or none",
      "     at all.",
      "",
      "A short reply in your own words is all we need. There is no form to",
      "fill in and no link to follow: simply reply to this email, and we",
      "will read what you have written.",
      "",
      signature(),
    ].join("\n"),
    html: shell({
      eyebrow: "Basil & Brass Events \u00b7 RSVP",
      title: event.event_name,
      preheader: isSameDayEvent(event)
        ? `This is today - we confirm numbers at ${istTime(event.window_closes_at)} (IST).`
        : `Please let us know if you can join us - we confirm numbers ${deadlinePhrase(event)}.`,
      rows: [
        ...whenRows(event),
        { label: "Replies close", value: deadlinePhrase(event) },
        { label: "Room holds", value: `${event.venue_capacity} guests` },
        { label: "Reference", value: event.event_id },
      ],
      paragraphs: [
        para(
          `Dear ${esc(firstName(guest.name))}, it would be our pleasure to welcome you${todayWord(event, "before")}.`,
        ),
        ...(isSameDayEvent(event)
          ? [
              para(
                `<strong>The event is today.</strong> We have to confirm the final numbers by ${istTime(event.window_closes_at)} (IST), so even a one-line reply in the next little while would help us enormously.`,
              ),
            ]
          : []),
      ],
      actionsIntro:
        "Tap one and it opens an ordinary email reply, already written. Send it as it is, or edit it first - your answer comes back to us as an email, and nothing is submitted anywhere.",
      actions: guestActions(event),
      blocks: [tellUsPanel()],
      footnote:
        "Prefer to type? Just reply to this email in your own words - we read it properly.",
    }),
  };
}

/** 2. Reminders. At most two, and never at or after the window closes. */
export function reminderEmail(
  event: EventContext,
  guest: GuestContext,
  seq: number,
): EmailContent {
  const opening =
    seq >= 2
      ? [
          "We have written to you twice already and we don't want to crowd",
          "your inbox, so this is the last time we will ask.",
        ]
      : [
          "We wrote to you a little while ago and haven't yet heard back, so",
          "we thought we would gently ask again.",
        ];

  return {
    subject: `${tag(event.event_id)} Reminder: please RSVP for ${event.event_name}`,
    body: [
      `Dear ${firstName(guest.name)},`,
      "",
      ...opening,
      "",
      `Will you be joining us${todayWord(event, "before")}?`,
      ...eventLine(event),
      "  1. Are you able to come?",
      "  2. Is anyone accompanying you, and how many?",
      "  3. Any dietary requirements - vegetarian, vegan, Jain, eggetarian,",
      "     gluten-free, lactose intolerant, a nut allergy, halal or",
      "     kosher, or none?",
      "",
      "A single line in reply is more than enough.",
      "",
      `We close the list ${deadlinePhrase(event)}.`,
      "",
      signature(),
    ].join("\n"),
    html: shell({
      eyebrow: `Basil & Brass Events \u00b7 Reminder ${seq} of 2`,
      title: event.event_name,
      preheader: isSameDayEvent(event)
        ? `This is today - we close the list at ${istTime(event.window_closes_at)} (IST).`
        : `We close the list ${deadlinePhrase(event)}.`,
      rows: [
        ...whenRows(event),
        { label: "Replies close", value: deadlinePhrase(event) },
        { label: "Reference", value: event.event_id },
      ],
      paragraphs: [
        para(`Dear ${esc(firstName(guest.name))},`),
        para(opening.join(" ")),
        para(
          `<strong>Will you be joining us${todayWord(event, "before")}?</strong>`,
        ),
      ],
      actions: guestActions(event),
      blocks: [tellUsPanel()],
      footnote: "A single line in reply is more than enough.",
    }),
  };
}

/** 3. The single clarifying email after an unclear reply. */
export function clarifyEmail(
  event: EventContext,
  guest: GuestContext,
): EmailContent {
  return {
    subject: `${tag(event.event_id)} Quick check: are you joining us?`,
    body: [
      `Dear ${firstName(guest.name)},`,
      "",
      "Thank you for coming back to us. We would rather ask than assume,",
      "and we weren't quite certain from your note whether that was a yes",
      "or a no.",
      "",
      `Could you confirm, in a line, whether you will be joining us${todayWord(event, "before")}?`,
      ...eventLine(event),
      "  - If you are coming: how many of you will there be in total, and",
      "    does anyone have a dietary requirement? Vegetarian, vegan, Jain,",
      "    eggetarian, gluten-free, lactose intolerant, a nut allergy,",
      "    halal or kosher.",
      '  - If you are not: a simple "no" is perfectly fine. We will take',
      "    you off the list and send you nothing further.",
      "",
      `We confirm the numbers ${deadlinePhrase(event)}. If we haven't heard`,
      "from you by then, we will assume with regret that you are unable to",
      "join us.",
      "",
      signature(),
    ].join("\n"),
    html: shell({
      eyebrow: "Basil & Brass Events \u00b7 Quick check",
      title: event.event_name,
      preheader: "We weren't sure whether that was a yes or a no.",
      paragraphs: [
        para(`Dear ${esc(firstName(guest.name))},`),
        para(
          "Thank you for coming back to us. We would rather ask than assume, and we weren't quite certain from your note whether that was a yes or a no.",
        ),
        para(
          `<strong>Could you confirm, in a line, whether you will be joining us${todayWord(event, "before")}?</strong>`,
        ),
      ],
      rows: whenRows(event),
      actions: guestActions(event),
      blocks: [tellUsPanel()],
      footnote: `We confirm the numbers ${deadlinePhrase(event)}. If we haven't heard from you by then, we will assume with regret that you are unable to join us.`,
    }),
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
      `Dear ${firstName(guest.name)},`,
      "",
      "Thank you for accepting our invitation, and for replying so",
      "promptly.",
      ...eventLine(event),
      `We are sorry to say that the room has reached its capacity of ${event.venue_capacity}`,
      "guests, and we have not been able to confirm a place for you.",
      "",
      "To be clear: you do not have a confirmed seat. You are on the",
      "waitlist, and we will write to you the moment a place becomes",
      "available.",
      "",
      "We are genuinely sorry for the disappointment, and grateful that you",
      "replied as quickly as you did.",
      "",
      signature(),
    ].join("\n"),
    html: shell({
      eyebrow: "Basil & Brass Events \u00b7 Waitlist",
      title: event.event_name,
      spine: "#9a4b0f",
      preheader: "You do not have a confirmed seat - you are on the waitlist.",
      paragraphs: [
        para(`Dear ${esc(firstName(guest.name))},`),
        para(
          "Thank you for accepting our invitation, and for replying so promptly.",
        ),
        para(
          `We are sorry to say that the room has reached its capacity of ${event.venue_capacity} guests, and we have not been able to confirm a place for you.`,
        ),
      ],
      blocks: [
        panel(
          "Where this leaves you",
          [
            para("<strong>You do not have a confirmed seat.</strong>"),
            para(
              "You are on the waitlist, and we will write to you the moment a place becomes available.",
            ),
          ].join(""),
          "brass",
        ),
      ],
      footnote:
        "We are genuinely sorry for the disappointment, and grateful that you replied as quickly as you did.",
    }),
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
      "If you would like to hold a seat for them, you will need to do that",
      "yourself - the agent will send them nothing further for this event.",
      "",
      signature(),
    ].join("\n"),
    html: shell({
      eyebrow: "Basil & Brass Events \u00b7 Escalation",
      title: event.event_name,
      spine: "#7a5a14",
      preheader: `${guest.name} is a VIP and has not replied.`,
      paragraphs: [para("<strong>A VIP guest has not responded.</strong>")],
      blocks: [
        panel(
          "The guest",
          [
            para(`<strong>${esc(guest.name)}</strong> \u00b7 ${esc(guest.guest_id)}`),
            para(esc(guest.email), true),
            para(`Reminders sent: ${remindersSent}`, true),
          ].join(""),
          "brass",
        ),
        panel(
          "This is your call",
          [
            para(
              "This VIP has not replied. They are <strong>NOT</strong> counted in the headcount.",
            ),
            para(
              "If you would like to hold a seat for them, you will need to do that yourself - the agent will send them nothing further for this event.",
            ),
          ].join(""),
        ),
      ],
    }),
  };
}

/**
 * 5b. A delivery failure, reported to the host while there is still time.
 *
 * An address that does not work is not something the agent can fix, and the
 * guest behind it has not seen the invitation at all. Left to the final
 * headcount it would read as NO_REPLY, indistinguishable from somebody who
 * simply ignored it - so it is said plainly, at once, with the address quoted
 * for checking against the spreadsheet.
 */
export function bounceAlertEmail(
  event: EventContext,
  guest: GuestContext,
): EmailContent {
  return {
    subject: `${tag(event.event_id)} Undeliverable address [${guest.guest_id}]`,
    body: [
      "Dear host,",
      "",
      "We could not deliver the invitation to one of your guests. The mail",
      "server rejected the address, which usually means it is mistyped.",
      "",
      `Guest ID: ${guest.guest_id}`,
      `Name: ${guest.name}`,
      `Address we used: ${guest.email}`,
      "",
      "This guest has not seen the invitation, and we have stopped writing",
      "to that address so it is not rejected again.",
      "",
      "Unless the address is corrected they will appear as NO_REPLY in the",
      "final headcount, and will not be counted.",
      "",
      "If you can reach them another way, or you have the correct address,",
      `please upload a corrected guest list before ${deadlinePhrase(event)}.`,
      "",
      signature(),
    ].join("\n"),
    html: shell({
      eyebrow: "Basil & Brass Events \u00b7 Undeliverable",
      title: event.event_name,
      spine: "#9a4b0f",
      preheader: `The invitation to ${guest.name} could not be delivered.`,
      paragraphs: [
        para(
          "<strong>We could not deliver the invitation to one of your guests.</strong> The mail server rejected the address, which usually means it is mistyped.",
        ),
      ],
      blocks: [
        panel(
          "The address that failed",
          [
            para(`<strong>${esc(guest.name)}</strong> \u00b7 ${esc(guest.guest_id)}`),
            para(esc(guest.email), true),
          ].join(""),
          "brass",
        ),
        panel(
          "What happens now",
          [
            para("This guest has not seen the invitation."),
            para(
              "We have stopped writing to that address so it is not rejected again. Unless it is corrected they will appear as <strong>NO_REPLY</strong> in the final headcount, and will not be counted.",
            ),
            para(
              `If you have the correct address, please upload a corrected guest list before ${deadlinePhrase(event)}.`,
            ),
          ].join(""),
        ),
      ],
    }),
  };
}

/**
 * 6. The final headcount. The body opens with the report exactly as specified
 * - no greeting and nothing wrapped around it - and, only when there is one,
 * ends with the unconfirmed VIPs the host has to decide about.
 */
export function finalReportEmail(
  event: EventContext,
  tally: FinalTally,
): EmailContent {
  return {
    subject: reportSubject(event.event_id),
    body: renderReportEmailBody(tally),
  };
}

/**
 * 7. The upload-error email.
 *
 * This is not a stack trace posted to the host. It is a request for a
 * correction: here is what we could not read, here is the row it is on, and
 * nothing will be sent to anybody until a corrected file arrives.
 */
export function uploadErrorEmail(
  eventId: string | null,
  errors: ValidationError[],
  fileName: string,
  options: { dashboardUrl?: string } = {},
): EmailContent {
  const prefix = eventId ? tag(eventId) : "[Basil & Brass]";
  const count = errors.length;

  const lines = errors.flatMap((e, index) => {
    const where = [
      e.sheet ? `${e.sheet} sheet` : null,
      e.row !== null && e.row !== undefined ? `row ${e.row}` : null,
      e.guest_id ? `guest ${e.guest_id}` : null,
    ]
      .filter(Boolean)
      .join(", ");
    return where
      ? [`  ${index + 1}. ${where}`, `     ${e.message}`]
      : [`  ${index + 1}. ${e.message}`];
  });

  return {
    subject: `${prefix} Upload error – guest list not processed`,
    body: [
      "Dear host,",
      "",
      `We have received your guest list (${fileName}), but we were not able`,
      "to read it, so we have held it rather than acting on it.",
      "",
      "No invitations have been sent. Not one guest has been contacted.",
      "",
      count === 1
        ? "There is one thing we need you to clarify:"
        : `There are ${count} things we need you to clarify:`,
      "",
      ...lines,
      "",
      "Could you correct these in the spreadsheet and upload it again?",
      "",
      "We will send the invitations only once a corrected file has been",
      "uploaded and has passed every check. We would rather wait than write",
      "to the wrong person, or miss somebody out.",
      "",
      ...(options.dashboardUrl
        ? ["You can upload the corrected file here:", options.dashboardUrl, ""]
        : []),
      "If any of the above is unclear, reply to this email and tell us what",
      "the row was meant to say, and we will take it from there.",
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
