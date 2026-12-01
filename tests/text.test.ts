import { describe, expect, it } from "vitest";
import {
  extractEventTags,
  isAutoReply,
  isBounce,
  stripQuotedText,
  subjectHasEventTag,
} from "@/lib/core/text";
import {
  clarifyEmail,
  escalationEmail,
  finalReportEmail,
  inviteEmail,
  reminderEmail,
  uploadErrorEmail,
  waitlistEmail,
  type EventContext,
} from "@/lib/mail/templates";
import { finalise } from "@/lib/core/seating";

describe("stripQuotedText", () => {
  it("cuts everything from the first quoted line", () => {
    expect(
      stripQuotedText("Yes please.\n\n> You're invited to the dinner\n> Please RSVP"),
    ).toBe("Yes please.");
  });

  it("cuts a Gmail attribution line", () => {
    expect(
      stripQuotedText(
        "Count me in.\nOn Mon, 1 Dec 2026 at 10:00, Basil & Brass <a@b.com> wrote:\nYou're invited",
      ),
    ).toBe("Count me in.");
  });

  it("cuts an Outlook original-message separator", () => {
    expect(
      stripQuotedText("No thanks.\n-----Original Message-----\nFrom: events@b.com"),
    ).toBe("No thanks.");
  });

  it("cuts a signature block", () => {
    expect(stripQuotedText("Yes!\n\n-- \nNeha Joshi\nPartner")).toBe("Yes!");
  });

  it("cuts a phone footer", () => {
    expect(stripQuotedText("Yes\n\nSent from my iPhone")).toBe("Yes");
  });

  it("falls back to the original when stripping would leave nothing", () => {
    expect(stripQuotedText("> Yes I am coming")).toBe("Yes I am coming");
  });

  it("returns an empty string for an empty body", () => {
    expect(stripQuotedText("")).toBe("");
  });
});

describe("event tags in subjects", () => {
  it("finds the tag through Re: and Fwd: prefixes", () => {
    expect(subjectHasEventTag("Re: [EV-01] You're invited", "EV-01")).toBe(true);
    expect(subjectHasEventTag("Fwd: Re: [EV-01] Reminder", "EV-01")).toBe(true);
    expect(subjectHasEventTag("RE: [ev-01] reminder", "EV-01")).toBe(true);
  });

  it("does not match a different event", () => {
    expect(subjectHasEventTag("Re: [EV-02] You're invited", "EV-01")).toBe(false);
  });

  it("does not match an untagged subject", () => {
    expect(subjectHasEventTag("Re: your dinner invitation", "EV-01")).toBe(false);
  });

  it("reads every tag in a forwarded thread", () => {
    expect(extractEventTags("Fwd: [EV-01] Re: [EV-02] dinner")).toEqual([
      "EV-01",
      "EV-02",
    ]);
  });
});

describe("auto-replies and bounces", () => {
  it("spots an Auto-Submitted header", () => {
    expect(isAutoReply({ "auto-submitted": "auto-replied" }, "Re: [EV-01]", "x")).toBe(
      true,
    );
  });

  it("spots an out-of-office subject", () => {
    expect(isAutoReply({}, "Out of Office: Re: [EV-01] invite", "")).toBe(true);
  });

  it("spots an out-of-office body", () => {
    expect(
      isAutoReply({}, "Re: [EV-01]", "I am currently away from my desk until Monday."),
    ).toBe(true);
  });

  it("leaves an ordinary reply alone", () => {
    expect(isAutoReply({}, "Re: [EV-01] invite", "Yes, see you there")).toBe(false);
  });

  it("spots a mailer-daemon bounce", () => {
    expect(
      isBounce("mailer-daemon@googlemail.com", {}, "Delivery Status Notification (Failure)"),
    ).toBe(true);
  });

  it("spots an undeliverable subject", () => {
    expect(isBounce("postmaster@example.com", {}, "Undeliverable: [EV-01]")).toBe(true);
  });

  it("leaves a guest reply alone", () => {
    expect(isBounce("neha@example.com", {}, "Re: [EV-01] invite")).toBe(false);
  });
});

const EVENT: EventContext = {
  event_id: "EV-01",
  event_name: "Annual Client Dinner",
  host_email: "host@example.com",
  venue_capacity: 60,
  agency_email: "events@basilbrass.test",
  invites_started_at: new Date("2026-12-01T04:45:00Z"), // 10:15 IST
  window_closes_at: new Date("2026-12-01T05:30:00Z"), // 11:00 IST
};

const GUEST = {
  guest_id: "G004",
  name: "Rohit Deshpande",
  email: "rohit@example.com",
  vip: true,
};

describe("email templates", () => {
  it("starts every subject with the event ID in square brackets", () => {
    const tally = finalise([], 60);
    const subjects = [
      inviteEmail(EVENT, GUEST).subject,
      reminderEmail(EVENT, GUEST, 1).subject,
      clarifyEmail(EVENT, GUEST).subject,
      waitlistEmail(EVENT, GUEST).subject,
      escalationEmail(EVENT, GUEST, 2).subject,
      finalReportEmail(EVENT, tally).subject,
      uploadErrorEmail("EV-01", [], "roster.xlsx").subject,
    ];
    for (const subject of subjects) {
      expect(subject.startsWith("[EV-01]")).toBe(true);
    }
  });

  it("uses the exact specified subjects", () => {
    expect(inviteEmail(EVENT, GUEST).subject).toBe(
      "[EV-01] You're invited: Annual Client Dinner – please RSVP",
    );
    expect(reminderEmail(EVENT, GUEST, 1).subject).toBe(
      "[EV-01] Reminder: please RSVP for Annual Client Dinner",
    );
    expect(clarifyEmail(EVENT, GUEST).subject).toBe(
      "[EV-01] Quick check: are you joining us?",
    );
    expect(waitlistEmail(EVENT, GUEST).subject).toBe(
      "[EV-01] You're on the waitlist for Annual Client Dinner",
    );
    expect(escalationEmail(EVENT, GUEST, 2).subject).toBe("[EV-01] ESCALATION [G004]");
    expect(finalReportEmail(EVENT, finalise([], 60)).subject).toBe(
      "[EV-01] Final headcount",
    );
  });

  it("asks the three questions in the invitation", () => {
    const body = inviteEmail(EVENT, GUEST).body.toLowerCase();
    expect(body).toMatch(/will you be joining us/);
    expect(body).toMatch(/accompanying you/);
    expect(body).toMatch(/dietary requirement/);
    expect(body).toMatch(/reply to this email/);
  });

  it("tells the guest the event is today", () => {
    // The agency'"'"'s events run on the day the invitations go out, and a guest
    // who does not realise that reads the invitation as something to come
    // back to. A reply tomorrow is worth nothing.
    const invite = inviteEmail(EVENT, GUEST);
    expect(invite.body).toContain("welcome you today");
    expect(invite.body).toMatch(/because it is today/i);
    expect(invite.html).toContain("The event is today");
    expect(invite.html).toContain("Today");

    expect(reminderEmail(EVENT, GUEST, 1).body).toContain("joining us today");
    expect(reminderEmail(EVENT, GUEST, 2).body).toContain("joining us today");
    expect(clarifyEmail(EVENT, GUEST).body).toContain("joining us today");
  });

  it("claims nothing about the day when the window runs overnight", () => {
    // Inferred from the timestamps, never assumed: a window deliberately set
    // to cross midnight must not say the event is today.
    const overnight = {
      ...EVENT,
      invites_started_at: new Date("2026-12-01T17:00:00Z"), // 22:30 IST
      window_closes_at: new Date("2026-12-01T20:00:00Z"), // 01:30 IST next day
    };
    for (const content of [
      inviteEmail(overnight, GUEST),
      reminderEmail(overnight, GUEST, 1),
      clarifyEmail(overnight, GUEST),
    ]) {
      expect(content.body.toLowerCase()).not.toContain("today");
      expect((content.html ?? "").toLowerCase()).not.toContain(">today<");
      expect((content.html ?? "").toLowerCase()).not.toContain("is today");
    }
  });

  it("says the deadline is today when the window closes the same day", () => {
    // The event is on the day the invitations go out and the host wants the
    // headcount within two hours, so "today at 11:00" is the honest phrasing.
    for (const content of [
      reminderEmail(EVENT, GUEST, 1),
      clarifyEmail(EVENT, GUEST),
    ]) {
      expect(content.body).toContain("today at 11:00 (IST)");
    }
    // The invitation puts the same fact in a sentence rather than a phrase,
    // so that "today" lands before the reader reaches the deadline.
    const invite = inviteEmail(EVENT, GUEST).body;
    expect(invite).toContain("Because it is today");
    expect(invite).toContain("11:00 (IST)");
  });

  it("falls back to a full date when the window crosses midnight", () => {
    const overnight = {
      ...EVENT,
      invites_started_at: new Date("2026-12-01T17:00:00Z"), // 22:30 IST
      window_closes_at: new Date("2026-12-01T20:00:00Z"), // 01:30 IST next day
    };
    expect(inviteEmail(overnight, GUEST).body).toContain("02 Dec 2026, 01:30 (IST)");
  });

  it("asserts nothing about the event that the spreadsheet did not say", () => {
    // The agent knows the event's name, the room's capacity and the deadline.
    // It does not know the date, the time of day, the venue or the menu, so it
    // must not imply any of them.
    const everything = [
      inviteEmail(EVENT, GUEST),
      reminderEmail(EVENT, GUEST, 1),
      reminderEmail(EVENT, GUEST, 2),
      clarifyEmail(EVENT, GUEST),
      waitlistEmail(EVENT, GUEST),
    ]
      .map((e) => `${e.subject} ${e.body}`)
      .join(" ")
      .toLowerCase();

    for (const invented of [
      "this evening",
      "the evening below",
      "tonight",
      "this afternoon",
      "monday",
      "tuesday",
      "wednesday",
      "thursday",
      "friday",
      "saturday",
      "sunday",
      "next one",
      "dress",
      "venue is",
      "the menu",
      "drinks",
      "parking",
    ]) {
      expect(everything).not.toContain(invented);
    }
  });

  it("names dietary requirements guests will recognise", () => {
    for (const content of [
      inviteEmail(EVENT, GUEST),
      reminderEmail(EVENT, GUEST, 1),
      clarifyEmail(EVENT, GUEST),
    ]) {
      const body = content.body.toLowerCase();
      for (const example of [
        "vegetarian",
        "vegan",
        "jain",
        "gluten-free",
        "lactose intolerant",
        "nut allergy",
        "halal",
      ]) {
        expect(body).toContain(example);
      }
    }
  });

  it("puts the required sentence in the escalation, with the guest's details", () => {
    const body = escalationEmail(EVENT, GUEST, 2).body;
    expect(body).toContain(
      "This VIP has not replied. They are NOT counted in the headcount. This is your call.",
    );
    expect(body).toContain("Guest ID: G004");
    expect(body).toContain("Name: Rohit Deshpande");
    expect(body).toContain("Email: rohit@example.com");
    expect(body).toContain("Reminders sent: 2");
  });

  it("says plainly that a waitlisted guest has no confirmed seat", () => {
    const body = waitlistEmail(EVENT, GUEST).body;
    expect(body).toMatch(/do not have a confirmed seat/i);
    expect(body).toMatch(/waitlist/i);
  });

  it("uses the Basil & Brass fallback subject when there is no event ID", () => {
    expect(uploadErrorEmail(null, [], "roster.xlsx").subject).toBe(
      "[Basil & Brass] Upload error – guest list not processed",
    );
  });

  it("lists every validation problem in the upload-error email", () => {
    const body = uploadErrorEmail(
      "EV-01",
      [
        {
          sheet: "Guests",
          row: 4,
          guest_id: "G003",
          field: "email",
          message: "email is missing.",
        },
      ],
      "roster.xlsx",
    ).body;
    expect(body).toContain("Guests sheet, row 4, guest G003");
    expect(body).toContain("email is missing.");
    expect(body).toMatch(/no invitations have been sent/i);
    expect(body).toMatch(/not one guest has been contacted/i);
    // The point of the email: say plainly that nothing happens until a
    // corrected file arrives.
    expect(body).toMatch(/only once a corrected file has been/i);
    expect(body).toMatch(/clarify/i);
  });

  it("mentions no caterer anywhere", () => {
    const tally = finalise([], 60);
    const everything = [
      inviteEmail(EVENT, GUEST),
      reminderEmail(EVENT, GUEST, 1),
      clarifyEmail(EVENT, GUEST),
      waitlistEmail(EVENT, GUEST),
      escalationEmail(EVENT, GUEST, 0),
      finalReportEmail(EVENT, tally),
      uploadErrorEmail("EV-01", [], "x.xlsx"),
    ]
      .map((e) => `${e.subject}\n${e.body}`)
      .join("\n")
      .toLowerCase();
    expect(everything).not.toMatch(/cater/);
  });

  it("sends the final report body with nothing wrapped around it", () => {
    const tally = finalise([], 60);
    expect(finalReportEmail(EVENT, tally).body).toBe(
      "\nTotal headcount: 0\n\nDietary requirements:\nNone",
    );
  });
});
